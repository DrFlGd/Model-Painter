// Handles on the parts selected in Scene (scene-parts.ts): Move (arrows
// along X, Y and Z, squares for two at once), Turn (rings, 5° steps) and Size
// (one axis, or every way from the middle), three.js's TransformControls as
// the Model tab's rings are (orient-tools.ts), round the middle of the parts'
// box. While a handle is dragged a copy of the parts (in the selection's
// blue) follows it, nothing else is made again; let go, the change is one
// `move` step on the original (clean/steps.ts), kept in the model's own frame
// (core/part-move.ts), listed under History and recorded by a recipe. A strip
// under the view takes exact numbers (Move in mm, Turn in degrees, Size in
// percent, applied with Enter) and drops the parts to the bed. The pointer
// on a handle is caught before the workspace's tools and the view's own
// controls see it; Escape, or the parts no longer selected, put the handles
// down.

import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { Stage } from './stage.ts';
import { icon } from './icons.ts';
import type { PartsList } from './scene-parts.ts';
import type { ImportedModel } from '../core/model.ts';
import type { MoveHow } from '../core/clean/steps.ts';
import { fromUnit, lengthUnit, sizeLengths } from './units.ts';
import {
  about, dragWords, IDENTITY, middleOf, moveWords, partsBox, shiftOf, translation, turnXYZ, viewToModel, type Affine, type Vec3,
} from '../core/part-move.ts';

export type HandleMode = 'move' | 'turn' | 'size';
const CONTROL_MODE: Record<HandleMode, 'translate' | 'rotate' | 'scale'> = { move: 'translate', turn: 'rotate', size: 'scale' };
const KEYS: Record<string, HandleMode> = { w: 'move', r: 'turn', s: 'size' };
const NAME: Record<HandleMode, string> = { move: 'Move by', turn: 'Turn by', size: 'Size to' };
const UNIT: Record<HandleMode, string> = { move: 'mm', turn: '°', size: '%' };
const WHAT: Record<HandleMode, string> = { move: 'Moving', turn: 'Turning', size: 'Sizing' };
/** what a handle does, for the status bar */
export const HANDLE_HINTS: Record<HandleMode, string> = {
  move: 'Drag an arrow: move the parts along it · Drag a square: in its plane',
  turn: 'Drag a ring: turn the parts round it (5° steps)',
  size: 'Drag a handle: size the parts along it · The middle one: every way',
};

export interface HandlesHost {
  stage: Stage;
  parts: PartsList;
  /** the original shown: its model placed in the view (mm), its vertices in its own units, its turn and size; null when none, or the edited model is shown */
  model(): { model: ImportedModel; original: Float32Array; turn: number[]; scale: number } | null;
  status(text: string): void;
  /** the handles went up, down or to another mode (the hint, the mouse) */
  changed(): void;
  /** another tool that takes the view's pointer is put down (Measure, the Model tab's rings) */
  takeOver(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return !['radio', 'checkbox', 'range', 'button', 'color', 'file'].includes((el as HTMLInputElement).type);
  return el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** A three.js matrix (a change made in the view) as 3 × 4 row-major. */
const affineOf = (m: THREE.Matrix4): Affine => { const e = m.elements; return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]; };

export class PartHandles {
  private controls: TransformControls;
  private pivot = new THREE.Object3D();
  private start = new THREE.Matrix4();
  private ghost: THREE.Mesh;
  private on: HandleMode | null = null;
  /** the parts the handles are on, and the middle of their box (view, mm) */
  private groups: number[] = [];
  private names: string[] = [];
  private centre = new THREE.Vector3();
  private busy = false;
  private same = true;

  constructor(private host: HandlesHost) {
    const st = host.stage;
    const canvas = st.renderer.domElement;
    this.controls = new TransformControls(st.camera, canvas);
    st.onCamera((c) => { this.controls.camera = c; }); // the flat view or perspective (Preferences)
    this.controls.setSpace('world');
    this.controls.setRotationSnap(THREE.MathUtils.degToRad(5));
    this.controls.size = 0.9;
    this.controls.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      st.controls.enabled = !dragging;
      if (dragging) this.startDrag(); else void this.endDrag();
    });
    this.controls.addEventListener('objectChange', () => this.preview());
    this.controls.addEventListener('change', () => st.render());
    // the parts as they will be, while a handle is dragged
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.6, roughness: 0.7, depthWrite: false, side: THREE.DoubleSide }));
    this.ghost.matrixAutoUpdate = false;
    this.ghost.visible = false;
    this.ghost.renderOrder = 6;
    st.extras.add(this.pivot, this.ghost);
    // the handles stay whole under the section view, to be dragged
    this.pivot.userData.noSection = this.controls.getHelper().userData.noSection = true;

    // a press on a handle is the handles', before the workspace's tools (paint, pick, select) and the view's controls see it
    window.addEventListener('pointerdown', (e) => {
      if (!this.on || e.button !== 0 || e.target !== canvas || !this.controls.object || this.busy) return;
      const r = canvas.getBoundingClientRect();
      (this.controls as unknown as { pointerHover(p: { x: number; y: number; button: number }): void }).pointerHover({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, button: e.button });
      if (this.controls.axis === null) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      (this.controls as unknown as { _onPointerDown(e: PointerEvent): void })._onPointerDown(e);
    }, { capture: true });
    this.wire();
  }

  /** The handles' mode, or null when they are down. */
  get mode(): HandleMode | null { return this.on; }
  /** Whether a handle is being dragged (or its step made). */
  get dragging(): boolean { return this.controls.dragging || this.busy; }

  private wire() {
    for (const m of ['move', 'turn', 'size'] as HandleMode[]) {
      $(`scene-part-${m}`).onclick = () => this.toggle(m);
      document.querySelector<HTMLButtonElement>(`#handles-modes [data-handles="${m}"]`)!.onclick = () => this.setMode(m);
    }
    $('scene-part-drop').onclick = () => void this.drop();
    $('handles-drop').onclick = () => void this.drop();
    $('handles-done').onclick = () => this.setMode(null);
    $('handles-apply').onclick = () => void this.applyNumbers();
    $('handles-same').onclick = () => { this.same = !this.same; this.renderBar(); };
    for (const a of ['x', 'y', 'z']) {
      const box = $<HTMLInputElement>(`handles-${a}`);
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void this.applyNumbers(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.resetNumbers(); box.blur(); }
      });
      // Size with Same on every axis: one number for all three
      box.addEventListener('input', () => {
        if (this.on !== 'size' || !this.same) return;
        for (const b of ['x', 'y', 'z']) if (b !== a) $<HTMLInputElement>(`handles-${b}`).value = box.value;
      });
    }
    this.host.parts.onSelection = () => this.refresh();
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && this.on) { this.setMode(null); return; }
      const m = KEYS[e.key.toLowerCase()];
      if (!m || e.repeat) return;
      e.preventDefault();
      this.toggle(m);
    });
  }

  /** A button or key for `m`: the handles in that mode, or down when they are in it already. */
  toggle(m: HandleMode): void { this.setMode(this.on === m ? null : m); }

  /** Puts the handles up in mode `m` on the parts selected (null: down). */
  setMode(m: HandleMode | null): void {
    if (m && !this.host.parts.movable()) {
      this.host.status(this.host.parts.selected.length ? 'The handles move parts of the model that are in it: put the parts selected back first, or select others in Scene.' : 'Select a part in Scene first (on the right), then Move, Turn or Size it.');
      m = null;
    }
    if (m && this.host.parts.refused()) m = null;
    const was = this.on;
    this.on = m;
    if (m) {
      this.host.takeOver();
      this.controls.setMode(CONTROL_MODE[m]);
      if (m !== was) this.resetNumbers();
    }
    this.refresh();
    if (m && m !== was) {
      const them = this.names.length === 1 ? this.names[0] : `${plural(this.names.length, 'part')}`;
      this.host.status(m === 'move' ? `Drag an arrow to move ${them}, or type how far under the view; one step is added when you let go.`
        : m === 'turn' ? `Drag a ring to turn ${them} round its middle (5° steps), or type the angle under the view.`
          : `Drag a handle to size ${them} along it, the middle one every way, or type the size under the view.`);
    }
    if (m !== was) this.host.changed();
  }

  /** After the selection, the model or its place changed: the handles round the parts selected now, or down. */
  refresh(): void {
    if (this.controls.dragging || this.busy) return;
    const st = this.host.stage;
    const sel = this.on ? this.host.parts.movable() : null;
    const m = sel ? this.host.model() : null;
    if (this.on && (!sel || !m)) {
      // nothing left to move (the selection cleared, the edited model shown, no model): the handles go down
      this.on = null;
      this.host.changed();
    }
    const box = m && sel ? partsBox(m.model.mesh.positions, m.model.mesh.triangles, m.model.faceGroup, sel.groups) : null;
    this.groups = sel?.groups ?? [];
    this.names = sel?.names ?? [];
    if (this.on && box) {
      this.centre.fromArray(middleOf(box));
      this.pivot.position.copy(this.centre);
      this.pivot.quaternion.identity();
      this.pivot.scale.set(1, 1, 1);
      this.pivot.updateMatrixWorld();
      if (this.controls.object !== this.pivot) this.controls.attach(this.pivot);
      st.extras.add(this.controls.getHelper());
    } else {
      this.controls.detach();
      st.extras.remove(this.controls.getHelper());
    }
    this.renderButtons();
    this.renderBar(box ? box.max.map((v, d) => v - box.min[d]) as Vec3 : null);
    st.render();
  }

  private renderButtons() {
    for (const m of ['move', 'turn', 'size'] as HandleMode[]) {
      for (const b of [$(`scene-part-${m}`), document.querySelector<HTMLElement>(`#handles-modes [data-handles="${m}"]`)!]) {
        b.setAttribute('aria-pressed', String(this.on === m));
        b.classList.toggle('active', this.on === m);
      }
    }
  }

  private size: Vec3 | null = null;
  private renderBar(size: Vec3 | null = this.size) {
    this.size = size;
    const bar = $('handles-bar');
    bar.classList.toggle('hidden', !this.on);
    if (!this.on) return;
    const m = this.on;
    $('handles-name').textContent = NAME[m];
    $('handles-unit').textContent = m === 'move' ? lengthUnit() : UNIT[m];
    const words = { move: 'Move along', turn: 'Turn round', size: 'Size along' }[m];
    for (const a of ['x', 'y', 'z']) {
      const box = $<HTMLInputElement>(`handles-${a}`);
      box.setAttribute('aria-label', `${words} ${a.toUpperCase()}, in ${m === 'move' ? (lengthUnit() === 'in' ? 'inches' : 'mm') : m === 'turn' ? 'degrees' : 'percent'}`);
      box.step = m === 'size' ? '5' : m === 'turn' ? '15' : lengthUnit() === 'in' ? '0.05' : '1';
      box.min = m === 'size' ? '1' : '';
    }
    const same = $('handles-same');
    same.classList.toggle('hidden', m !== 'size');
    same.setAttribute('aria-pressed', String(this.same));
    same.classList.toggle('active', this.same);
    same.replaceChildren();
    same.prepend(icon(this.same ? 'lock' : 'unlock', 16));
    same.title = this.same ? 'Same on every axis: one number sizes it every way (click to size each axis on its own)' : 'Each axis on its own (click to size it the same every way)';
    const where = size ? `The parts selected are ${sizeLengths(size)}` : '';
    bar.title = where;
    for (const id of ['handles-apply', 'handles-drop']) $<HTMLButtonElement>(id).disabled = !size;
  }

  private resetNumbers() {
    const v = this.on === 'size' ? '100' : '0';
    for (const a of ['x', 'y', 'z']) $<HTMLInputElement>(`handles-${a}`).value = v;
  }

  // ---------- dragging ----------

  /** A handle taken: the copy of the parts that follows it. */
  private startDrag() {
    this.start.copy(this.pivot.matrixWorld);
    const m = this.host.model();
    if (!m) return;
    const want = new Set(this.groups), G = m.model.faceGroup, P = m.model.mesh.positions, T = m.model.mesh.triangles;
    let n = 0;
    for (let f = 0; f < G.length; f++) if (want.has(G[f])) n++;
    const out = new Float32Array(n * 9);
    let i = 0;
    for (let f = 0; f < G.length; f++) {
      if (!want.has(G[f])) continue;
      for (let k = 0; k < 3; k++) { const v = T[f * 3 + k] * 3; out[i++] = P[v]; out[i++] = P[v + 1]; out[i++] = P[v + 2]; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    g.computeVertexNormals();
    this.ghost.geometry.dispose();
    this.ghost.geometry = g;
    const css = getComputedStyle(document.documentElement).getPropertyValue('--select').trim();
    if (css) (this.ghost.material as THREE.MeshStandardMaterial).color.setStyle(css);
    this.ghost.matrix.identity();
    this.ghost.visible = true;
  }

  /** The change the drag makes, in the view: p ↦ pivot now × pivot at the start⁻¹ p. */
  private dragChange(): THREE.Matrix4 {
    // a size never through nothing nor mirrored by hand
    const s = this.pivot.scale;
    s.set(Math.max(0.01, s.x), Math.max(0.01, s.y), Math.max(0.01, s.z));
    this.pivot.updateMatrixWorld();
    return this.pivot.matrixWorld.clone().multiply(this.start.clone().invert());
  }

  private preview() {
    if (!this.controls.dragging) return;
    this.ghost.matrix.copy(this.dragChange());
    this.ghost.matrixWorldNeedsUpdate = true;
    this.host.stage.render();
  }

  /** Let go: the change is a step (none when it came back to where it was). */
  private async endDrag() {
    const A = this.dragChange();
    const mode = this.on ?? 'move';
    const a = affineOf(A);
    const still = a.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-6);
    if (still) { this.ghost.visible = false; this.refresh(); return; }
    const moved: Vec3 = [this.pivot.position.x - this.centre.x, this.pivot.position.y - this.centre.y, this.pivot.position.z - this.centre.z];
    const q = this.pivot.quaternion;
    const angle = (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
    await this.commit(a, mode, dragWords(mode, moved, angle, this.pivot.scale.toArray()));
  }

  /** A change made in the view (3 × 4) made a step on the parts: true when it was. */
  private async commit(view: Affine, how: MoveHow, by: string): Promise<boolean> {
    const m = this.host.model();
    if (!m || !this.groups.length) { this.ghost.visible = false; this.refresh(); return false; }
    this.busy = true;
    try {
      const shift = shiftOf(m.original.subarray(0, 3), m.model.mesh.positions.subarray(0, 3), m.turn, m.scale);
      const matrix = viewToModel(view, m.turn, m.scale, shift);
      const what = how === 'drop' ? 'Dropping parts to the bed' : `${WHAT[how as HandleMode]} ${this.groups.length === 1 ? 'a part' : 'parts'}`;
      return await this.host.parts.move(this.groups.slice(), this.names.slice(), matrix, how, by, what);
    } finally {
      this.busy = false;
      this.ghost.visible = false;
      this.refresh();
    }
  }

  // ---------- numbers ----------

  /** The numbers under the view, as one step: Move by mm, Turn by degrees (X, then Y, then Z), Size to percent; round the parts' middle. */
  async applyNumbers(): Promise<boolean> {
    if (!this.on || this.busy) return false;
    // Move by: typed in the unit chosen in Preferences, made mm
    const typed = ['x', 'y', 'z'].map((a) => Number($<HTMLInputElement>(`handles-${a}`).value));
    const v = this.on === 'move' ? typed.map((x) => fromUnit(x)) : typed;
    if (!v.every(Number.isFinite)) { this.host.status('Type a number in each box.'); return false; }
    const c = this.centre.toArray() as Vec3;
    let view: Affine;
    if (this.on === 'move') view = translation(v);
    else if (this.on === 'turn') view = about(c, turnXYZ(v));
    else {
      if (v.some((x) => x < 1)) { this.host.status('A size is 1% or more.'); return false; }
      view = about(c, [v[0] / 100, 0, 0, 0, v[1] / 100, 0, 0, 0, v[2] / 100]);
    }
    if (view.every((x, i) => Math.abs(x - IDENTITY[i]) < 1e-9)) { this.host.status(this.on === 'size' ? 'At 100% it stays the size it is.' : 'Nothing to do: every number is 0.'); return false; }
    const ok = await this.commit(view, this.on, moveWords(this.on, this.on === 'move' ? typed : v, this.on === 'move' ? lengthUnit() : 'mm'));
    if (ok) this.resetNumbers();
    return ok;
  }

  /** Drop to the bed: the parts selected moved down until their lowest point is on the bed (Z = 0), or up when they are under it. */
  async drop(): Promise<boolean> {
    if (this.busy) return false;
    const sel = this.host.parts.movable();
    if (!sel) { this.setMode(null); return false; }
    if (this.host.parts.refused()) return false;
    const m = this.host.model();
    const box = m ? partsBox(m.model.mesh.positions, m.model.mesh.triangles, m.model.faceGroup, sel.groups) : null;
    if (!m || !box) return false;
    if (Math.abs(box.min[2]) < 1e-4) { this.host.status(`${sel.names.length === 1 ? `${sel.names[0]} is` : 'They are'} on the bed already.`); return false; }
    this.groups = sel.groups;
    this.names = sel.names;
    return this.commit(translation([0, 0, -box.min[2]]), 'drop', '');
  }

  dispose(): void {
    this.controls.detach();
    this.controls.dispose();
    this.ghost.geometry.dispose();
    (this.ghost.material as THREE.Material).dispose();
  }
}
