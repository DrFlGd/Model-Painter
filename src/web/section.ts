// Section, a display aid under the view beside Wireframe and Overhangs: the
// model cut by a plane square to X, Y or Z, to look inside it, in every way
// of showing it, with the other aids, in every workspace. While it is on a
// strip over the bars holds where it cuts: the axis, the place (a slider
// across the model on that axis and the same in mm), Flip (which side is
// kept: at first the side away from you) and Show the cut face. The plane
// can be dragged in the view by its round handle too.
//
// The cut face: the model's back faces drawn over in a flat hatched tint. Where
// the model is a closed solid only the inside of its wall shows through the
// cut as a back face, so that reads exactly as a cap over the cut would; on an
// open game mesh (no inside to fill) the backs of its surfaces seen through
// the cut take the tint too, so the inside still reads, and nothing is
// filled that isn't there (as a stencil cap would on an open mesh). The tint
// shows only while the camera is on the cut-away side: from the kept side the
// cut faces away.
//
// It is a view aid only: the model, its paint and what is saved are as they
// were. section-clip.ts clips what the view draws and makes the tools pick
// what shows.

import { lengthWords } from './units.ts';
import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import { extentAlong, type Axis } from '../core/section.ts';
import { setSectionPlane } from './section-clip.ts';

export interface SectionHost {
  stage: Stage;
  /** the model shown, to cut and to fill the cut of (null: none, or not shown as itself now) */
  mesh(): IndexedMesh | null;
  status(text: string): void;
}

const AXES = ['x', 'y', 'z'] as const;
const HANDLE = 0x5aa9ff;
/** how near the pointer must come to the handle, CSS pixels */
const GRAB = 14;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * The cut face: the model's back faces in a flat colour with fine diagonal
 * lines, drawn after everything else that is drawn over the model (the
 * wireframe, the overhangs, a selection) and pulled a hair nearer than those,
 * so on the cut it covers them as a cap over the cut would, while whatever is
 * in front of it (the model's own near side) still hides it. One pass over
 * the triangles, so a big model still turns smoothly.
 */
const capMaterial = () => new THREE.ShaderMaterial({
  uniforms: { base: { value: new THREE.Color() }, line: { value: new THREE.Color() }, shown: { value: 1 } },
  vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 base; uniform vec3 line; uniform float shown;
void main() {
  if (shown < 0.5) discard;
  float d = mod(gl_FragCoord.x + gl_FragCoord.y, 7.0);
  float a = 1.0 - smoothstep(0.6, 1.6, abs(d - 1.5));
  gl_FragColor = vec4(mix(base, line, a), 1.0);
  #include <colorspace_fragment>
}`,
  side: THREE.BackSide,
  // in the see-through queue, last, though it is opaque: the overlays drawn over the model come before it
  transparent: true, depthWrite: true,
  polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
});

export class Section {
  private on = false;
  private axis: Axis = 1;
  /** where it cuts, as a share of the model's extent on the axis (so it stays put as the model is resized) */
  private at = 0.5;
  /** the side kept: 1 above the plane, −1 below */
  private keep: 1 | -1 = 1;
  private capOn = true;
  private extent: [number, number] = [0, 0];
  /** the model last shown as itself (the plane stays on it while cut pieces show instead), and the one last seen */
  private last: IndexedMesh | null = null;
  private seen: IndexedMesh | null = null;
  private readonly helper = new THREE.Group();
  private readonly frame: THREE.LineLoop;
  private readonly knob: THREE.Mesh;
  private readonly arrow: THREE.LineSegments;
  private cap: THREE.Group | null = null;
  private plane = new THREE.Plane();
  private drag: { from: THREE.Vector3; start: number; at: number; id: number } | null = null;
  private ray = new THREE.Raycaster();
  /** after it is turned on or off, or changed */
  onChange: (() => void) | null = null;

  constructor(private host: SectionHost) {
    const st = host.stage;
    this.helper.name = 'section';
    this.helper.userData.noSection = true;
    this.helper.visible = false;
    this.frame = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: HANDLE, transparent: true, opacity: 0.85 }));
    this.arrow = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: HANDLE, depthTest: false, transparent: true }));
    this.knob = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshBasicMaterial({ color: HANDLE, depthTest: false, transparent: true }));
    this.frame.renderOrder = 9;
    this.arrow.renderOrder = this.knob.renderOrder = 11;
    for (const o of [this.frame, this.arrow, this.knob]) o.frustumCulled = false;
    this.helper.add(this.frame, this.arrow, this.knob);
    st.extras.add(this.helper);
    this.wire();
    // the handle, caught before the tools and the view's own controls see the pointer
    window.addEventListener('pointerdown', (e) => this.down(e), { capture: true });
    window.addEventListener('pointermove', (e) => this.move(e), { capture: true });
    window.addEventListener('pointerup', (e) => this.up(e), { capture: true });
    window.addEventListener('pointercancel', (e) => this.up(e), { capture: true });
    this.render();
  }

  get active(): boolean { return this.on; }
  /** what it is now, for the tests and the menus */
  get state(): { on: boolean; axis: 'x' | 'y' | 'z'; at: number; keep: 1 | -1; cap: boolean; extent: [number, number] } {
    return { on: this.on, axis: AXES[this.axis], at: this.mm(), keep: this.keep, cap: this.capOn, extent: [...this.extent] };
  }

  /** Where it cuts, mm along its axis. */
  private mm(): number { return this.extent[0] + this.at * (this.extent[1] - this.extent[0]); }

  setOn(on: boolean): void {
    if (on && !this.host.mesh()) on = false;
    if (on === this.on) return;
    this.on = on;
    this.seen = this.host.mesh();
    if (on) {
      this.measure();
      this.keep = this.awayFromCamera(this.axis);
      this.host.status(`Section: the model cut across ${AXES[this.axis].toUpperCase()} to show inside it. Drag the round handle, or set where it cuts under the view; nothing on the model changes.`);
    }
    this.update();
  }

  setAxis(a: Axis): void {
    if (a === this.axis) return;
    this.axis = a;
    this.measure();
    this.at = 0.5;
    this.keep = this.awayFromCamera(a);
    this.update();
    this.host.status(`Section: now across ${AXES[a].toUpperCase()}, in the middle of the model.`);
  }

  /** Where it cuts, mm along its axis (held to the model). */
  setAt(mm: number): void {
    const [lo, hi] = this.extent;
    this.at = hi > lo ? Math.max(0, Math.min(1, (mm - lo) / (hi - lo))) : 0.5;
    this.update();
  }

  flip(): void { this.keep = this.keep === 1 ? -1 : 1; this.update(); }

  setCap(on: boolean): void { this.capOn = on; this.update(); }

  /** Off, and as it starts, for another model. */
  reset(): void {
    this.on = false;
    this.axis = 1;
    this.at = 0.5;
    this.keep = 1;
    this.capOn = true;
    this.drag = null;
    this.last = this.seen = null;
    this.update();
  }

  /**
   * After the model shown changed or moved (`moved`: its vertices moved in
   * place): the plane follows it and the cut face is drawn again. Cheap to
   * call often (after every frame): without `moved` it does something only
   * when another model is shown.
   */
  refresh(moved = false): void {
    if (!this.on) return;
    const shown = this.host.mesh();
    if (!moved && shown === this.seen) return;
    this.seen = shown;
    this.measure();
    this.update(moved);
  }

  // ---------- drawing ----------

  /** The model's extent on the axis. */
  private measure() {
    const mesh = this.host.mesh() ?? this.last;
    if (mesh) this.extent = extentAlong(mesh.positions, this.axis);
  }

  /** The side away from the camera along `a`, so turning it on shows the inside facing you. */
  private awayFromCamera(a: Axis): 1 | -1 {
    const st = this.host.stage;
    const look = st.camera.position.clone().sub(st.controls.target);
    return look.getComponent(a) > 0 ? -1 : 1;
  }

  private update(moved = false) {
    const st = this.host.stage;
    const shown = this.host.mesh();
    if (shown) this.last = shown;
    const mesh = this.on ? shown ?? this.last : null;
    if (mesh) {
      const n = new THREE.Vector3().setComponent(this.axis, this.keep);
      this.plane.set(n, -this.keep * this.mm());
      setSectionPlane(this.plane);
      this.drawHelper(mesh);
    } else setSectionPlane(null);
    this.helper.visible = !!mesh;
    // the cut face, over the model shown as itself
    const want = this.on && this.capOn ? shown : null;
    if (!want) this.dropCap();
    else if (!this.cap || this.cap.userData.positions !== want.positions || this.cap.userData.triangles !== want.triangles) {
      this.dropCap();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(want.positions, 3));
      g.setIndex(new THREE.BufferAttribute(want.triangles, 1));
      this.cap = new THREE.Group();
      this.cap.name = 'section-cap';
      this.cap.userData = { positions: want.positions, triangles: want.triangles, geometry: g };
      const m = capMaterial();
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 50;
      mesh.onBeforeRender = (_r, _s, camera) => this.capFrame(m, camera);
      this.cap.add(mesh);
      st.extras.add(this.cap);
    } else if (moved) ((this.cap.userData.geometry as THREE.BufferGeometry).getAttribute('position') as THREE.BufferAttribute).needsUpdate = true; // the same arrays, moved in place
    this.render();
    st.render();
    this.onChange?.();
  }

  /** Before the cut face is drawn: its colours for the theme, and shown only from the cut-away side. */
  private capFrame(m: THREE.ShaderMaterial, camera: THREE.Camera) {
    const u = m.uniforms;
    u.shown.value = this.plane.distanceToPoint(camera.position) < 0 ? 1 : 0;
    const dark = document.documentElement.dataset.theme === 'dark';
    (u.base.value as THREE.Color).set(dark ? 0x353b44 : 0x8d96a3);
    (u.line.value as THREE.Color).set(dark ? 0x58616e : 0x6f7884);
  }

  private dropCap() {
    if (!this.cap) return;
    this.host.stage.extras.remove(this.cap);
    (this.cap.userData.geometry as THREE.BufferGeometry).dispose();
    for (const c of this.cap.children) ((c as THREE.Mesh).material as THREE.Material).dispose();
    this.cap = null;
  }

  /** The plane's outline round the model, and the handle at its corner nearest the usual view, with arrows along the axis. */
  private drawHelper(mesh: IndexedMesh) {
    const P = mesh.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { const v = P[i + d]; if (v < lo[d]) lo[d] = v; if (v > hi[d]) hi[d] = v; }
    const size = Math.max(1, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const pad = size * 0.04;
    const a = this.axis, u = ((a + 1) % 3) as Axis, v = ((a + 2) % 3) as Axis;
    const at = this.mm();
    const point = (pu: number, pv: number) => { const p = new THREE.Vector3(); p.setComponent(a, at); p.setComponent(u, pu); p.setComponent(v, pv); return p; };
    const u0 = lo[u] - pad, u1 = hi[u] + pad, v0 = lo[v] - pad, v1 = hi[v] + pad;
    this.frame.geometry.dispose();
    this.frame.geometry = new THREE.BufferGeometry().setFromPoints([point(u0, v0), point(u1, v0), point(u1, v1), point(u0, v1)]);
    // the corner towards the front right, above (where the usual view looks from): x high, y low, z high
    const pick = (axis: Axis, low: number, high: number) => (axis === 1 ? low : high);
    const knob = point(pick(u, u0, u1), pick(v, v0, v1));
    const r = size * 0.022;
    this.knob.scale.setScalar(r);
    this.knob.position.copy(knob);
    const reach = size * 0.09;
    const dir = new THREE.Vector3().setComponent(a, 1);
    const tip1 = knob.clone().addScaledVector(dir, reach), tip2 = knob.clone().addScaledVector(dir, -reach);
    // a little arrowhead at each end, in the plane's u direction
    const side = new THREE.Vector3().setComponent(u, 1).multiplyScalar(r * 0.9);
    const back = dir.clone().multiplyScalar(r * 1.4);
    const pts = [tip1, tip2,
      tip1, tip1.clone().sub(back).add(side), tip1, tip1.clone().sub(back).sub(side),
      tip2, tip2.clone().add(back).add(side), tip2, tip2.clone().add(back).sub(side)];
    this.arrow.geometry.dispose();
    this.arrow.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  // ---------- the strip under the view ----------

  private wire() {
    $('aid-section').addEventListener('click', () => this.setOn(!this.on));
    for (const b of $('section-axis').querySelectorAll<HTMLButtonElement>('button[data-axis]')) {
      b.addEventListener('click', () => this.setAxis(AXES.indexOf(b.dataset.axis as 'x') as Axis));
    }
    const range = $<HTMLInputElement>('section-pos'), num = $<HTMLInputElement>('section-pos-num');
    range.addEventListener('input', () => this.setAt(Number(range.value)));
    const typed = () => { const v = Number(num.value); if (num.value !== '' && Number.isFinite(v)) this.setAt(v); };
    num.addEventListener('change', typed);
    num.addEventListener('input', typed);
    $('section-flip').addEventListener('click', () => this.flip());
    $<HTMLInputElement>('section-cap').addEventListener('change', (e) => this.setCap((e.target as HTMLInputElement).checked));
  }

  private render() {
    const b = $('aid-section');
    b.classList.toggle('active', this.on);
    b.setAttribute('aria-pressed', String(this.on));
    const bar = $('section-bar');
    bar.classList.toggle('hidden', !this.on);
    if (!this.on) return;
    for (const x of $('section-axis').querySelectorAll<HTMLButtonElement>('button[data-axis]')) {
      const is = x.dataset.axis === AXES[this.axis];
      x.classList.toggle('active', is);
      x.setAttribute('aria-pressed', String(is));
    }
    const [lo, hi] = this.extent;
    const step = String(Math.max(0.01, Math.round(((hi - lo) / 500) * 100) / 100));
    const range = $<HTMLInputElement>('section-pos'), num = $<HTMLInputElement>('section-pos-num');
    for (const el of [range, num]) { el.min = lo.toFixed(2); el.max = hi.toFixed(2); el.step = step; }
    const mm = this.mm();
    range.value = String(mm);
    range.style.setProperty('--fill', `${this.at * 100}%`);
    if (document.activeElement !== num) num.value = mm.toFixed(1);
    $<HTMLInputElement>('section-cap').checked = this.capOn;
    const axis = AXES[this.axis].toUpperCase();
    $('section-flip').title = `Flip: keep the ${this.keep === 1 ? 'lower' : 'higher'} ${axis} side instead`;
  }

  // ---------- dragging the handle ----------

  private canvasXY(e: PointerEvent): [number, number] {
    const r = this.host.stage.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** Whether the pointer is on the handle (its ball or its arrows, as seen on the screen). */
  private onHandle(e: PointerEvent): boolean {
    if (!this.on || !this.helper.visible) return false;
    const st = this.host.stage;
    const [x, y] = this.canvasXY(e);
    const scr = (p: THREE.Vector3) => { const q = p.clone().project(st.camera); return [((q.x + 1) / 2) * st.width, ((1 - q.y) / 2) * st.height]; };
    const k = scr(this.knob.position);
    if (Math.hypot(x - k[0], y - k[1]) <= GRAB) return true;
    const pos = this.arrow.geometry.getAttribute('position');
    if (!pos) return false;
    const a = scr(new THREE.Vector3().fromBufferAttribute(pos, 0)), b = scr(new THREE.Vector3().fromBufferAttribute(pos, 1));
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
    return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) <= GRAB * 0.6;
  }

  /** How far along the axis line through `point` the pointer's ray passes closest. */
  private along(e: PointerEvent, point: THREE.Vector3): number {
    const st = this.host.stage;
    const r = st.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), st.camera);
    const ray = this.ray.ray, normal = new THREE.Vector3().setComponent(this.axis, 1);
    const w0 = ray.origin.clone().sub(point);
    const b = ray.direction.dot(normal), d = ray.direction.dot(w0), c = normal.dot(w0);
    const den = 1 - b * b;
    return den < 1e-6 ? 0 : (c - b * d) / den;
  }

  private down(e: PointerEvent) {
    const canvas = this.host.stage.renderer.domElement;
    if (e.button !== 0 || e.target !== canvas || !this.onHandle(e)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    const from = this.knob.position.clone();
    this.drag = { from, start: this.along(e, from), at: this.mm(), id: e.pointerId };
  }

  private move(e: PointerEvent) {
    const canvas = this.host.stage.renderer.domElement;
    if (!this.drag) {
      if (!this.on || e.buttons || e.target !== canvas) return;
      const over = this.onHandle(e);
      if (over) canvas.style.cursor = 'grab';
      else if (canvas.style.cursor === 'grab') canvas.style.cursor = '';
      return;
    }
    e.stopImmediatePropagation();
    canvas.style.cursor = 'grabbing';
    this.setAt(this.drag.at + this.along(e, this.drag.from) - this.drag.start);
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    e.stopImmediatePropagation();
    const canvas = this.host.stage.renderer.domElement;
    canvas.releasePointerCapture?.(d.id);
    canvas.style.cursor = '';
    this.host.status(`Section at ${lengthWords(this.mm(), this.mm().toFixed(1))} on ${AXES[this.axis].toUpperCase()}.`);
  }
}
