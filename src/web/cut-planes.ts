// The cut planes in the 3D view: a translucent square for each cut, the
// chosen one brighter with its handles.
// - A cut across X, Y or Z has an arrow along its axis: dragging the arrow or
//   the plane slides it along that axis and nowhere else.
// - A free cut has three rings round X (red), Y (green) and Z (blue), the
//   part handles' rings (three.js's TransformControls, without the ring and
//   ball that turn it towards the camera), each turning it round that one
//   axis in 5° steps, and a yellow ball in its middle: dragging the ball (or
//   the plane) slides the cut along the way it faces.
// While a point is being picked, a click on the model moves the plane through
// it. A click on empty space puts the chosen cut down. The pointer is caught
// before the view's own controls, so a drag that starts on a plane or a
// handle doesn't also turn the view.

import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { Stage } from './stage.ts';
import { keeps } from './section-clip.ts';
import { snapAngle, type CutDir } from '../core/cut-parts.ts';

export type V3 = [number, number, number];
export interface PlaneAt { normal: V3; point: V3 }
/** A plane as the view draws it: where it is, which way it may move, a free cut's angles, and whether it is hidden. */
export interface PlaneShown extends PlaneAt { dir: CutDir; turn: V3; hidden?: boolean }

const ON = 0xf2a43a;
const IDLE = 0x8a94a3;
const CENTRE = 0xffd23c;
const Z = new THREE.Vector3(0, 0, 1);

/** The turn of a free cut as a three.js rotation. */
export function quaternionOf(turn: ArrayLike<number>): THREE.Quaternion {
  const d = THREE.MathUtils.degToRad;
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(d(turn[0]), d(turn[1]), d(turn[2]), 'XYZ'));
}

export class CutPlanes {
  readonly group = new THREE.Group();
  private planes: PlaneShown[] = [];
  private selected = -1;
  private size = 100;
  private ray = new THREE.Raycaster();
  private drag: { i: number; normal: THREE.Vector3; point: THREE.Vector3; start: number; now: PlaneAt; id: number } | null = null;
  /** a press on nothing of the cuts: a click there (not a drag) puts the chosen cut down */
  private press: { x: number; y: number } | null = null;
  /** the rings of a free cut, round its middle */
  private rings: TransformControls;
  private pivot = new THREE.Object3D();
  /** the model shown: a plane behind it isn't caught, and Pick a point hits it */
  targets: () => THREE.Object3D[] = () => [];
  /** while a point is being picked: called with the point clicked on the model */
  picking: ((point: THREE.Vector3) => void) | null = null;
  onSelect: ((i: number) => void) | null = null;
  /** a plane slid by dragging; `done` when the drag ends */
  onMove: ((i: number, at: PlaneAt, done: boolean) => void) | null = null;
  /** a free cut turned by a ring: its angles round X, Y and Z (degrees); `done` when the drag ends */
  onTurn: ((i: number, turn: V3, done: boolean) => void) | null = null;
  /** a click on empty space */
  onEmpty: (() => void) | null = null;

  constructor(private stage: Stage) {
    stage.extras.add(this.group, this.pivot);
    this.group.visible = false;
    this.group.userData.noSection = true; // the planes stay whole under the section view, to be dragged
    const canvas = stage.renderer.domElement;
    this.rings = new TransformControls(stage.camera, canvas);
    this.rings.setMode('rotate');
    this.rings.setSpace('world');
    this.rings.setRotationSnap(THREE.MathUtils.degToRad(5));
    this.rings.size = 1.25;
    // only the three rings: not the one facing the camera, nor the ball that turns it every way
    const gizmo = (this.rings as unknown as { _gizmo: { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> } })._gizmo;
    for (const set of [gizmo.gizmo.rotate, gizmo.picker.rotate]) for (const c of [...set.children]) if (c.name === 'E' || c.name === 'XYZE') set.remove(c);
    this.pivot.userData.noSection = this.rings.getHelper().userData.noSection = true;
    this.rings.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      stage.controls.enabled = !dragging;
      if (!dragging) this.turned(true);
    });
    this.rings.addEventListener('objectChange', () => { if (this.rings.dragging) this.turned(false); });
    this.rings.addEventListener('change', () => stage.render());
    // a press on a ring is the rings', before the planes, the workspace's tools and the view's controls see it
    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target !== canvas || !this.group.visible || !this.rings.object || this.picking) return;
      const r = canvas.getBoundingClientRect();
      (this.rings as unknown as { pointerHover(p: { x: number; y: number; button: number }): void }).pointerHover({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, button: e.button });
      if (this.rings.axis === null) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      (this.rings as unknown as { _onPointerDown(e: PointerEvent): void })._onPointerDown(e);
    }, { capture: true });
    // caught on the way down to the view, before the orbit controls see it
    const host = canvas.parentElement ?? canvas;
    host.addEventListener('pointerdown', (e) => this.down(e), { capture: true });
    host.addEventListener('pointermove', (e) => this.move(e), { capture: true });
    host.addEventListener('pointerup', (e) => this.up(e), { capture: true });
    host.addEventListener('pointercancel', (e) => this.up(e), { capture: true });
  }

  get visible(): boolean { return this.group.visible; }
  set visible(on: boolean) {
    this.group.visible = on;
    if (!on) this.stage.renderer.domElement.style.cursor = '';
    this.placeRings();
    this.stage.render();
  }

  /** Whether a plane or a ring is being dragged. */
  get dragging(): boolean { return !!this.drag || this.rings.dragging; }

  /** The planes to show, the chosen one, and how big a square is (mm). */
  set(planes: PlaneShown[], selected: number, size: number): void {
    this.planes = planes.map((p) => ({ normal: [...p.normal] as V3, point: [...p.point] as V3, dir: p.dir, turn: [...p.turn] as V3, hidden: p.hidden }));
    this.selected = selected;
    this.size = Math.max(20, size);
    this.draw();
  }

  private clear() {
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
    }
  }

  /** Which way plane p's square is turned: a free cut by its angles, one across an axis square to it. */
  private orientation(p: PlaneShown): THREE.Quaternion {
    return p.dir === 'free' ? quaternionOf(p.turn) : new THREE.Quaternion().setFromUnitVectors(Z, new THREE.Vector3(...p.normal).normalize());
  }

  private draw() {
    this.clear();
    const size = this.size, h = size / 2;
    this.planes.forEach((p, i) => {
      if (p.hidden) return;
      const on = i === this.selected;
      const colour = on ? ON : IDLE;
      const g = new THREE.Group();
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: on ? 0.3 : 0.16, side: THREE.DoubleSide, depthWrite: false }));
      sheet.userData = { cut: i, part: 'sheet' };
      const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-h, -h, 0), new THREE.Vector3(h, -h, 0), new THREE.Vector3(h, h, 0), new THREE.Vector3(-h, h, 0)]),
        new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: on ? 0.95 : 0.6 }));
      g.add(sheet, rim);
      if (on) {
        // the arrow: the way the cut slides (and the side the pegs or the tongue go on)
        const reach = size * (p.dir === 'free' ? 0.22 : 0.3);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.006, size * 0.006, reach, 8), new THREE.MeshBasicMaterial({ color: colour, depthTest: false, transparent: true }));
        stem.rotation.x = Math.PI / 2;
        stem.position.z = reach / 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(size * 0.028, size * 0.07, 20), new THREE.MeshBasicMaterial({ color: colour, depthTest: false, transparent: true }));
        tip.rotation.x = Math.PI / 2;
        tip.position.z = reach;
        // and a grip on the other side, so it can be taken from either
        const back = new THREE.Mesh(tip.geometry.clone(), (tip.material as THREE.MeshBasicMaterial).clone());
        back.rotation.x = -Math.PI / 2;
        back.position.z = -reach * 0.55;
        const backStem = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.006, size * 0.006, reach * 0.55, 8), new THREE.MeshBasicMaterial({ color: colour, depthTest: false, transparent: true }));
        backStem.rotation.x = Math.PI / 2;
        backStem.position.z = -reach * 0.275;
        for (const o of [stem, tip, back, backStem]) { o.userData = { cut: i, part: 'arrow' }; o.renderOrder = 10; }
        g.add(stem, tip, backStem, back);
        if (p.dir === 'free') {
          // the yellow middle: slides it the way it faces
          const ball = new THREE.Mesh(new THREE.SphereGeometry(size * 0.035, 24, 14), new THREE.MeshBasicMaterial({ color: CENTRE, depthTest: false, transparent: true }));
          ball.userData = { cut: i, part: 'centre' };
          ball.renderOrder = 11;
          g.add(ball);
        }
      }
      g.quaternion.copy(this.orientation(p));
      g.position.set(...p.point);
      this.group.add(g);
    });
    this.placeRings();
    this.stage.render();
  }

  /** The rings round the chosen cut when it is free, and shown; else put away. */
  private placeRings() {
    if (this.rings.dragging) return;
    const p = this.planes[this.selected];
    const want = this.group.visible && !!p && p.dir === 'free' && !p.hidden && !this.picking;
    if (want) {
      this.pivot.position.set(...p.point);
      this.pivot.quaternion.copy(quaternionOf(p.turn));
      this.pivot.updateMatrixWorld();
      if (this.rings.object !== this.pivot) this.rings.attach(this.pivot);
      this.rings.size = 1.25;
      this.stage.extras.add(this.rings.getHelper());
    } else if (this.rings.object) {
      this.rings.detach();
      this.stage.extras.remove(this.rings.getHelper());
    }
  }

  /** A ring turned the chosen cut: its angles now, 5° steps. */
  private turned(done: boolean) {
    const i = this.selected;
    const p = this.planes[i];
    if (!p) return;
    const e = new THREE.Euler().setFromQuaternion(this.pivot.quaternion, 'XYZ');
    const turn = [e.x, e.y, e.z].map((r) => snapAngle(THREE.MathUtils.radToDeg(r), 1)) as V3;
    this.onTurn?.(i, turn, done);
  }

  /** Whether the rings are up (a free cut chosen), for the tests. */
  get ringsUp(): boolean { return !!this.rings.object; }

  private rayAt(e: PointerEvent): THREE.Ray {
    const r = this.stage.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.stage.camera);
    return this.ray.ray;
  }

  /** The nearest hit on the model shown. */
  private modelHit(): THREE.Intersection | null {
    let best: THREE.Intersection | null = null;
    for (const o of this.targets()) {
      // the first hit that shows (the section view cuts some of the model away)
      const hit = this.ray.intersectObject(o, true).find((x) => keeps(x.point));
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    return best;
  }

  /** What of the planes is under the pointer: a handle wins over a sheet, and a sheet only when no part of the model is in front of it. */
  private under(withModel: boolean): THREE.Intersection | null {
    const hits = this.ray.intersectObjects(this.group.children, true).filter((x) => x.object.userData.part);
    const grip = hits.find((x) => x.object.userData.part === 'centre') ?? hits.find((x) => x.object.userData.part === 'arrow');
    if (grip) return grip;
    const sheet = hits.find((x) => x.object.userData.part === 'sheet');
    if (!sheet || !withModel) return sheet ?? null;
    const model = this.modelHit();
    return !model || sheet.distance <= model.distance + 1e-3 ? sheet : null;
  }

  private down(e: PointerEvent) {
    this.press = null;
    if (e.button !== 0 || !this.group.visible || e.target !== this.stage.renderer.domElement || this.rings.dragging) return;
    this.rayAt(e);
    if (this.picking) {
      const hit = this.modelHit();
      if (hit) {
        e.stopPropagation();
        e.preventDefault();
        const done = this.picking;
        this.picking = null;
        done(hit.point.clone());
      }
      return;
    }
    const hit = this.planes.length ? this.under(true) : null;
    if (!hit) { this.press = { x: e.clientX, y: e.clientY }; return; }
    const i = hit.object.userData.cut as number;
    e.stopPropagation();
    e.preventDefault();
    this.stage.renderer.domElement.setPointerCapture?.(e.pointerId);
    if (i !== this.selected) this.onSelect?.(i);
    const p = this.planes[i];
    const normal = new THREE.Vector3(...p.normal).normalize();
    const point = new THREE.Vector3(...p.point);
    this.drag = { i, normal, point, start: this.along(this.ray.ray, point, normal), now: { normal: [...p.normal], point: [...p.point] }, id: e.pointerId };
  }

  /** How far along the line through `point` in `normal`'s direction the ray passes closest. */
  private along(ray: THREE.Ray, point: THREE.Vector3, normal: THREE.Vector3): number {
    const w0 = ray.origin.clone().sub(point);
    const b = ray.direction.dot(normal), d = ray.direction.dot(w0), e = normal.dot(w0);
    const den = 1 - b * b;
    return den < 1e-6 ? 0 : (e - b * d) / den;
  }

  private move(e: PointerEvent) {
    if (!this.group.visible || this.rings.dragging) return;
    const d = this.drag;
    const ray = this.rayAt(e);
    if (!d) {
      // the handles and the planes show they can be dragged
      if (e.buttons || e.target !== this.stage.renderer.domElement) return;
      const hit = this.picking ? null : this.under(false);
      const part = hit?.object.userData.part;
      this.stage.renderer.domElement.style.cursor = this.picking ? 'crosshair' : part === 'centre' || part === 'arrow' ? 'grab' : hit ? 'move' : '';
      return;
    }
    e.stopPropagation();
    // only ever along the way it faces: an axis cut along its axis, a free cut along its normal
    const point = d.point.clone().addScaledVector(d.normal, this.along(ray, d.point, d.normal) - d.start);
    d.now = { normal: [...d.now.normal], point: point.toArray() as V3 };
    this.planes[d.i] = { ...this.planes[d.i], point: [...d.now.point] };
    this.draw();
    this.onMove?.(d.i, d.now, false);
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    const press = this.press;
    this.press = null;
    if (!d) {
      // a click (not a drag) on nothing of the cuts
      if (press && !this.picking && e.type === 'pointerup' && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) this.onEmpty?.();
      return;
    }
    this.drag = null;
    e.stopPropagation();
    this.stage.renderer.domElement.releasePointerCapture?.(d.id);
    this.onMove?.(d.i, d.now, true);
  }

  dispose(): void {
    this.clear();
    this.rings.detach();
    this.rings.dispose();
    this.group.removeFromParent();
  }
}
