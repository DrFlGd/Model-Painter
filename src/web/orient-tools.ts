// The model's orientation and the printer's tools: a rotation of any angle
// round X, Y or Z, rings in the view to rotate it by hand (three.js
// TransformControls), mirrors, the way up that needs least support where it
// shows (orient.ts), and the printer: its bed drawn round the model with
// whether it fits, and its nozzle (Print Review's checks use it). The
// Rotate and Mirror menus on the bar over the view hold these buttons, and
// Least support and Lay flat sit on the bar itself.

import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { Stage } from './stage.ts';
import { h } from './prepare-image.ts';
import { decorateIcons } from './icons.ts';
import { lengthBox } from './length-boxes.ts';
import { sizeLengths } from './units.ts';
import { autoOrient, turnAbout, type Axis, type M3 } from '../core/orient.ts';
import { BEDS, checkFit } from '../core/beds.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import { bed, onPrinter, printer, setPrinter } from './printer.ts';

export interface OrientHost {
  stage: Stage;
  /** the model shown, at print size, standing on the plate (null: none open) */
  mesh(): IndexedMesh | null;
  /** how much each face counts when it needs support (painted faces more), or null */
  weights(): ArrayLike<number> | null;
  /** turns the model by R (3 × 3, row-major) after its own turn */
  turnBy(R: M3, what: string): void;
  mirror(axis: Axis): void;
  status(text: string): void;
  /** the pieces' sizes laid flat, when the model is cut */
  pieceSizes(): { name: string; size: number[] }[] | null;
}

const cm2 = (mm2: number) => `${(mm2 / 100).toFixed(mm2 < 1000 ? 1 : 0)} cm²`;

export class OrientTools {
  private controls: TransformControls;
  private pivot = new THREE.Object3D();
  private centre = new THREE.Vector3();
  private freeOn = false;
  private outline = new THREE.Group();
  private active = true;
  /** Rotate's menu over the view: the angle round X, Y or Z, Rotate in the view, and what Least support did */
  readonly element: HTMLElement;
  /** Mirror's menu over the view */
  readonly mirrorElement: HTMLElement;
  /** Least support and Lay flat, buttons of their own on the bar over the view */
  readonly whichWayUp: HTMLButtonElement[];
  readonly printerElement: HTMLElement;
  private fit: HTMLElement;
  private info: HTMLElement;
  /** after the rings of Rotate in the view go up or down */
  onFree: ((on: boolean) => void) | null = null;

  constructor(private host: OrientHost) {
    const st = host.stage;
    this.controls = new TransformControls(st.camera, st.renderer.domElement);
    st.onCamera((c) => { this.controls.camera = c; }); // the flat view or perspective (Preferences)
    this.controls.setMode('rotate');
    this.controls.setSpace('world');
    this.controls.setRotationSnap(THREE.MathUtils.degToRad(5));
    this.controls.size = 0.9;
    this.controls.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      st.controls.enabled = !dragging;
      if (!dragging) this.bake();
    });
    this.controls.addEventListener('objectChange', () => this.preview());
    this.controls.addEventListener('change', () => st.render());
    st.extras.add(this.pivot, this.outline);
    // the rings stay whole under the section view, to be dragged
    this.pivot.userData.noSection = this.outline.userData.noSection = this.controls.getHelper().userData.noSection = true;

    // ---------- turning ----------
    const angle = h('input', { type: 'number', id: 'turn-angle', min: '-360', max: '360', step: '1', value: '15', 'aria-label': 'Angle' });
    const by = (axis: Axis) => () => {
      const a = Number(angle.value);
      if (!Number.isFinite(a) || !a) return;
      host.turnBy(turnAbout(axis, a), `Rotated ${a}° round ${axis.toUpperCase()}.`);
    };
    // Rotate in the view: a rings icon, lit while the rings show
    const free = h('button', { type: 'button', id: 'turn-free', class: 'orient-icon', 'data-icon': 'rings', 'aria-pressed': 'false', 'aria-label': 'Rotate in the view', title: 'Rotate in the view: drag a ring round the model to rotate it round that axis (5° steps)' });
    free.onclick = () => this.setFree(!this.freeOn);
    this.info = h('p', { class: 'small muted', id: 'orient-info' });
    // Least support and Lay flat: icon buttons on the bar over the view, beside Resize, Rotate, Flip and Mirror
    const auto = h('button', { type: 'button', id: 'turn-auto', class: 'tool-button icon', 'data-icon': 'autoOrient', 'aria-label': 'Least support', title: 'Least support: stand it the way up that needs the least support, painted faces counting most, as supports leave marks', disabled: true });
    auto.onclick = () => this.autoOrient();
    // Lay flat: main.ts takes the tool up and puts it down (lay-flat-tool.ts)
    const flat = h('button', { type: 'button', id: 'turn-lay-flat', class: 'tool-button icon', 'data-icon': 'layFlat', 'aria-pressed': 'false', 'aria-label': 'Lay flat', title: 'Lay flat: click a face of the model and it turns so that face lies on the bed (Esc puts it down)', disabled: true });
    // Rotate's buttons: a curved arrow round each axis, in the axis's colour (X red, Y green, Z blue, as on the corner axes)
    const AXIS_WORDS: Record<Axis, string> = { x: 'X (left to right)', y: 'Y (front to back)', z: 'Z (up)' };
    const turnBtn = (axis: Axis) => h('button', {
      type: 'button', id: `turn-any-${axis}`, class: `orient-icon axis-${axis}`, 'data-icon': `turn${axis.toUpperCase()}`, 'data-axis': axis,
      'aria-label': `Rotate round ${axis.toUpperCase()}`, title: `Rotate round ${AXIS_WORDS[axis]} by the angle`, onclick: by(axis),
    }, h('span', { class: 'axis-tag', 'aria-hidden': 'true' }, axis.toUpperCase()));
    // Mirror's buttons: a shape and its mirror image across a line
    const mirrorBtn = (axis: Axis, icon: string, label: string, title: string) => h('button', {
      type: 'button', id: `mirror-${axis}`, class: 'orient-tile', 'data-icon': icon, 'data-icon-size': '28', 'data-axis': axis, title, onclick: () => host.mirror(axis),
    }, h('span', null, label));
    // Rotate's menu: the angle, a button round X, Y and Z, and the rings in the view
    this.element = h('div', { class: 'orient-tools', id: 'orient-tools' },
      h('div', { class: 'row turn-any' },
        h('span', { class: 'val' }, angle, h('span', { class: 'unit' }, '°')),
        turnBtn('x'), turnBtn('y'), turnBtn('z'),
        h('span', { class: 'sep', 'aria-hidden': 'true' }),
        free),
      this.info);
    // Mirror's menu
    this.mirrorElement = h('div', { class: 'row orient-tiles', id: 'mirror-tiles' },
      mirrorBtn('x', 'mirror', 'Side to side', 'Mirror side to side (across X): left becomes right'),
      mirrorBtn('y', 'mirrorY', 'Front to back', 'Mirror front to back (across Y): the front becomes the back'),
      mirrorBtn('z', 'mirrorZ', 'Top to bottom', 'Mirror top to bottom (across Z): the top becomes the bottom'));
    decorateIcons(this.element);
    decorateIcons(this.mirrorElement);
    this.whichWayUp = [auto, flat];

    // ---------- the printer ----------
    const p = printer();
    const select = h('select', { id: 'bed', 'aria-label': 'Printer' },
      ...BEDS.map((b) => h('option', { value: b.id }, b.name)), h('option', { value: 'custom' }, 'My printer (set its size)'));
    select.value = p.bed;
    const size = (i: 0 | 1 | 2, label: string) => h('input', {
      type: 'number', min: '20', max: '2000', step: '1', value: String(p.custom[i]), 'aria-label': label, id: `bed-custom-${i}`,
      onchange: (e: Event) => { const c = printer().custom.slice() as [number, number, number]; c[i] = Math.max(20, Number((e.target as HTMLInputElement).value) || c[i]); setPrinter({ custom: c }); },
    });
    const sizes = [size(0, 'Width'), size(1, 'Depth'), size(2, 'Height')], sizeUnit = h('span', { class: 'unit' }, 'mm');
    const customRow = h('div', { class: 'field sub', id: 'bed-custom-row' }, h('span', null, 'Width × depth × height'), h('span', { class: 'val bed-dims' }, sizes[0], '×', sizes[1], '×', sizes[2], sizeUnit));
    // shown and typed in the unit chosen in Preferences (length-boxes.ts)
    for (const box of sizes) lengthBox(box as HTMLInputElement, sizeUnit);
    const nozzle = h('input', { type: 'number', id: 'nozzle', min: '0.1', max: '2', step: '0.05', value: String(p.nozzle) });
    nozzle.onchange = () => setPrinter({ nozzle: Math.max(0.1, Math.min(2, Number(nozzle.value) || 0.4)) });
    const show = h('input', { type: 'checkbox', id: 'bed-show', checked: p.showBed });
    show.onchange = () => setPrinter({ showBed: show.checked });
    select.onchange = () => setPrinter({ bed: select.value });
    this.fit = h('p', { class: 'small', id: 'bed-fit' });
    this.printerElement = h('div', { class: 'step', id: 'printer-step' },
      h('h2', { 'data-icon': 'printer' }, 'Printer'),
      h('div', { class: 'field' }, h('span', null, 'Printer'), select),
      customRow,
      h('div', { class: 'field' }, h('span', null, 'Nozzle'), h('span', { class: 'val' }, nozzle, h('span', { class: 'unit' }, 'mm'))),
      h('label', { class: 'check' }, show, h('span', null, 'Show its bed in the view')),
      this.fit);
    onPrinter(() => {
      // set here or in Preferences: both show the same
      const now = printer();
      if (select.value !== now.bed) select.value = now.bed;
      if (document.activeElement !== nozzle) nozzle.value = String(now.nozzle);
      for (const i of [0, 1, 2] as const) { const box = customRow.querySelector<HTMLInputElement>(`#bed-custom-${i}`); if (box && document.activeElement !== box) box.value = String(now.custom[i]); }
      show.checked = now.showBed;
      customRow.classList.toggle('hidden', now.bed !== 'custom');
      this.moved();
    });
    customRow.classList.toggle('hidden', p.bed !== 'custom');
  }

  /** A workspace is shown: the bed shows where `on` (Model, Print Review); the rings stay up only where `turning` (the bar over the view is there). */
  setActive(on: boolean, turning = on): void {
    this.active = on;
    if (!turning) this.setFree(false);
    this.moved();
  }

  /** Whether the rings of Rotate in the view are up. */
  get free(): boolean { return this.freeOn; }

  /** Puts the rings of Rotate in the view up or down. */
  setFree(on: boolean) {
    const mesh = this.host.mesh();
    const was = this.freeOn;
    this.freeOn = on && !!mesh;
    const b = document.getElementById('turn-free');
    b?.setAttribute('aria-pressed', String(this.freeOn));
    b?.classList.toggle('active', this.freeOn);
    if (this.freeOn) {
      this.placePivot();
      this.controls.attach(this.pivot);
      this.host.stage.extras.add(this.controls.getHelper());
      this.host.status('Drag a ring round the model to rotate it round that axis; it settles on the plate when you let go.');
    } else {
      this.controls.detach();
      this.host.stage.extras.remove(this.controls.getHelper());
    }
    this.host.stage.render();
    if (this.freeOn !== was) this.onFree?.(this.freeOn);
  }

  private placePivot() {
    const mesh = this.host.mesh();
    if (!mesh) return;
    const P = mesh.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    this.centre.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
    this.pivot.position.copy(this.centre);
    this.pivot.quaternion.identity();
    this.pivot.updateMatrixWorld();
  }

  /** While a ring is dragged the model is shown turned round its middle. */
  private preview() {
    const content = this.host.stage.content;
    content.quaternion.copy(this.pivot.quaternion);
    content.position.copy(this.centre).sub(this.centre.clone().applyQuaternion(this.pivot.quaternion));
    content.updateMatrixWorld();
  }

  /** Let go: the turn becomes the model's. */
  private bake() {
    const q = this.pivot.quaternion.clone();
    const content = this.host.stage.content;
    content.quaternion.identity();
    content.position.set(0, 0, 0);
    content.updateMatrixWorld();
    if (Math.abs(q.w) > 1 - 1e-9) { this.placePivot(); return; }
    const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
    const R = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]].map((v) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v));
    const deg = (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
    this.host.turnBy(R, `Rotated ${deg.toFixed(0)}° in the view.`);
    this.placePivot();
  }

  private autoOrient() {
    const mesh = this.host.mesh();
    if (!mesh) return;
    const r = autoOrient(mesh, { threshold: printer().overhang, weight: this.host.weights() });
    const better = r.before.supported - r.supported > Math.max(1, r.before.supported * 0.02) || r.before.paintedSupported - r.paintedSupported > 1;
    if (!better) {
      this.info.textContent = `It stands the best way already: ${cm2(r.before.supported)} needs support (overhangs past ${printer().overhang}°).`;
      this.host.status(this.info.textContent);
      return;
    }
    this.host.turnBy(r.turn, '');
    this.info.textContent = `Rotated to need support under ${cm2(r.supported)} instead of ${cm2(r.before.supported)}${r.before.paintedSupported ? `, painted faces ${cm2(r.paintedSupported / 4)} instead of ${cm2(r.before.paintedSupported / 4)}` : ''}. Undo with “As it came”, or rotate it again.`;
    this.host.status(this.info.textContent);
  }

  /** After the model moved, turned or changed: the bed round it and whether it fits. */
  moved(): void {
    if (this.freeOn) this.placePivot();
    const mesh = this.host.mesh();
    const b = bed(), p = printer();
    for (const c of [...this.outline.children]) { this.outline.remove(c); (c as THREE.Line).geometry?.dispose(); }
    if (!mesh) { this.fit.textContent = ''; this.host.stage.render(); return; }
    const P = mesh.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const f = checkFit(size, b);
    const pieces = this.host.pieceSizes();
    const tooBig = pieces?.filter((x) => !checkFit(x.size, b).fits) ?? [];
    this.fit.className = `small ${f.fits ? 'ok' : 'warn'}`;
    this.fit.textContent = (f.fits
      ? `It fits on the ${b.name} (${sizeLengths([b.size[0], b.size[1], b.height], 0)})${f.turned ? ', turned a quarter round' : ''}.`
      : `Too big for the ${b.name}: ${f.why}. Make it smaller, or cut it into pieces on Cut.`)
      + (pieces ? (tooBig.length ? ` Cut pieces too big for it: ${tooBig.map((x) => x.name).join(', ')}.` : ' Every cut piece fits laid flat.') : '');
    if (p.showBed && this.active) {
      const [W, D] = b.size;
      const pts = [[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2], [-W / 2, -D / 2]].map(([x, y]) => new THREE.Vector3(x, y, 0.02));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: f.fits ? 0x2f9e5f : 0xd9822b }));
      line.name = 'bed-outline';
      this.outline.add(line);
      if (b.height > 0) {
        const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(W, D, b.height)), new THREE.LineBasicMaterial({ color: f.fits ? 0x2f9e5f : 0xd9822b, transparent: true, opacity: 0.18 }));
        box.position.z = b.height / 2;
        this.outline.add(box);
      }
    }
    this.host.stage.render();
  }
}
