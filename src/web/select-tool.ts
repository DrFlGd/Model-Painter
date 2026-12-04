// Select, in every workspace that has the bar over the view: one selection of
// faces of the model shown, made the same way everywhere (core/clean/select.ts:
// the face clicked, or dragged over; the surface round it; the piece it is in;
// its material; its part), with a click or inside a Box or a Lasso dragged on
// the view, Shift adding and Alt taking away, grown, shrunk, inverted. It is
// tinted on the model, kept as the workspace changes (and for each model: the
// original and the edited one each keep their own), and its size shows in the
// status bar. Paint, Texture and Remesh keep to it (main.ts asks `selection`).
//
// On the original model the selection can be removed, made a part of its own
// (listed in Scene, on the right) or kept with everything else removed: each a
// step of the clean-up (core/clean/steps.ts), so it can be taken away on
// History, and the model's UVs, materials, maps and paint stay with the faces
// that remain.
//
// Faces can be hidden in the view (Hide, Show only this, Show all; the eye on
// a Scene row): a view state, not a change to the model. Hidden faces are not
// drawn, picked or selected, and are exported as ever.

import { areaWords } from './units.ts';
import { dialog, h } from './prepare-image.ts';
import { openSection } from './shell.ts';
import { FaceFinder, FaceIdMap, FaceOverlay } from './face-overlay.ts';
import { addStep } from './clean-tab.ts';
import type { SourceControl } from './source.ts';
import type { ImportedModel } from '../core/model.ts';
import { encodeIds, nextPartGroup, PART_NAME_MAX } from '../core/clean/steps.ts';
import { PIECE_JOIN_MM, Selector, SURFACE_DEFAULTS, type SelectMode, type SurfaceOptions } from '../core/clean/select.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const MODES: SelectMode[] = ['face', 'surface', 'piece', 'material', 'part'];
const MODE_NAMES: Record<SelectMode, string> = { face: 'Face', surface: 'Surface', piece: 'Piece', material: 'Material', part: 'Part' };
/** faces on a model beyond which what a click would select is not shown as the pointer moves */
const HOVER_MAX_FACES = 1_500_000;
/** ms a hover may take before it is turned off for the model */
const HOVER_SLOW_MS = 60;

/** How a press on the view selects: a click (or, in Face, a drag over faces), a box dragged, a loop drawn. */
export type SelectHow = 'click' | 'box' | 'lasso';

export interface SelectHost {
  /** whether a left drag moves the view now (Space held, Move on) */
  moving(): boolean;
  /** what the mouse buttons do on the view changed (a drag selects faces, or not) */
  mouseChanged(): void;
  /** in Part, a part was clicked: its row in Scene is marked as the click was (Shift adds, Alt takes away) */
  partPicked?(group: number, how: 'set' | 'add' | 'remove'): void;
  /** the model shown now, in whichever workspace (null: none open, or the view is busy with something else) */
  shown(): { model: ImportedModel } | null;
  /** the selection changed: how many faces, what Paint, Texture and Remesh keep to */
  changed?(): void;
  /** the faces hidden changed (null: none): the views leave them out */
  hiddenChanged?(hidden: Uint8Array | null): void;
  /** selecting is turned on: the other tools that take a left click are put down */
  takeOver?(): void;
}

interface Hidden { mask: Uint8Array; count: number; key: number }

export class SelectTool {
  private control: SourceControl;
  private host: SelectHost;
  private active = false;
  private picking = false;
  private howNow: SelectHow = 'click';
  private overlay: FaceOverlay;
  private hoverOverlay: FaceOverlay;
  private finder = new FaceFinder();
  private ids = new FaceIdMap();
  /** the selector of the model shown, and what it was made from */
  private sel: { selector: Selector; positions: ArrayLike<number>; triangles: ArrayLike<number>; stamp: number } | null = null;
  /** each model's selection (by its triangles): one byte a face, 1 selected */
  private masks = new WeakMap<object, Uint8Array>();
  /** each model's hidden faces */
  private hiddenOf = new WeakMap<object, Hidden>();
  private hiddenKey = 0;
  /** the model whose selection and hidden faces were last shown (its triangles) */
  private seen: ArrayLike<number> | null = null;
  private down: { x: number; y: number; last: { x: number; y: number }; path: [number, number][]; add: boolean; away: boolean } | null = null;
  private hoverTimer = 0;
  private hoverAt: { x: number; y: number } | null = null;
  private hoverKey = '';
  /** the model hovering was too slow on (its triangles) */
  private hoverOff: ArrayLike<number> | null = null;
  private frame = 0;
  private marquee: SVGSVGElement;

  constructor(control: SourceControl, host: SelectHost) {
    this.control = control;
    this.host = host;
    this.overlay = new FaceOverlay(control.host.stage, 0xff5a36);
    this.hoverOverlay = new FaceOverlay(control.host.stage, 0x2f8cff);
    // the Box or the Lasso as it is dragged
    this.marquee = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.marquee.classList.add('select-marquee', 'hidden');
    this.marquee.setAttribute('aria-hidden', 'true');
    this.marquee.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
    control.host.view.parentElement?.append(this.marquee);
    // a model made again: its faces are other faces now
    control.onChange(() => { this.sel = null; this.hoverKey = ''; this.render(); });
    this.wire();
  }

  // ---------- what there is ----------

  /** Whether a press on the model selects (a way to select is lit on the bar over the view). */
  selecting(): boolean { return this.active && this.picking && !!this.model(); }
  /** A left drag selects (Face's drag over faces, a Box or a Lasso) rather than turning the view. */
  dragSelects(): boolean { return this.selecting() && (this.howNow !== 'click' || this.mode() === 'face'); }
  /** How a press selects now. */
  get how(): SelectHow { return this.howNow; }

  private model(): { model: ImportedModel } | null { return this.host.shown(); }

  mode(): SelectMode {
    const v = document.querySelector<HTMLInputElement>('input[name="select-mode"]:checked')?.value as SelectMode | undefined;
    return v && MODES.includes(v) ? v : 'surface';
  }

  private num(id: string, fallback: number, lo: number, hi: number): number {
    const v = Number($<HTMLInputElement>(id).value);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
  }

  private surfaceOptions(): SurfaceOptions {
    return {
      angle: this.num('clean-angle', SURFACE_DEFAULTS.angle, 0, 180),
      stopMaterial: $<HTMLInputElement>('select-stop-material').checked,
      stopSeams: $<HTMLInputElement>('select-stop-seams').checked,
      compare: $<HTMLInputElement>('select-compare-neighbour').checked ? 'neighbour' : 'clicked',
    };
  }

  private join(): number { return this.num('select-join', PIECE_JOIN_MM, 0, 10); }

  private stamp(): number {
    const P = this.model()?.model.mesh.positions;
    if (!P || !P.length) return 0;
    return P[0] + P[P.length - 1] * 3 + P[(P.length >> 1)] * 7;
  }

  /** The selector of the model shown (made again when it moved: its sizes are in millimetres). */
  private selector(): Selector | null {
    const m = this.model();
    if (!m) return null;
    const mesh = m.model.mesh, stamp = this.stamp();
    if (!this.sel || this.sel.positions !== mesh.positions || this.sel.triangles !== mesh.triangles || this.sel.stamp !== stamp) {
      const selector = new Selector({ ...mesh, faceMaterial: m.model.faceMaterial, faceGroup: m.model.faceGroup, uvs: m.model.uvs });
      this.sel = { selector, positions: mesh.positions, triangles: mesh.triangles, stamp };
    }
    return this.sel.selector;
  }

  /** The selection of the model shown: one byte a face, 1 selected (empty with no model). */
  get mask(): Uint8Array {
    const m = this.model();
    if (!m) return new Uint8Array(0);
    const T = m.model.mesh.triangles, n = T.length / 3;
    let x = this.masks.get(T);
    if (!x || x.length !== n) { x = new Uint8Array(n); this.masks.set(T, x); }
    return x;
  }
  private setMask(next: Uint8Array) {
    const m = this.model();
    if (m && next.length === m.model.mesh.triangles.length / 3) this.masks.set(m.model.mesh.triangles, next);
  }

  /** How many faces are selected. */
  count(): number { let c = 0; for (const x of this.mask) c += x; return c; }

  /** The faces selected on the model shown (one byte a face, 1: selected), or null when none are: what every tool keeps to. */
  selection(): Uint8Array | null {
    const m = this.mask;
    return m.includes(1) ? m : null;
  }
  /** The same, for Zoom to selected. */
  selectedFaces(): Uint8Array | null { return this.selection(); }

  private faces(): number[] { const out: number[] = [], m = this.mask; for (let f = 0; f < m.length; f++) if (m[f]) out.push(f); return out; }

  /** The hidden faces of the model shown, or null when none are. */
  hiddenFaces(): Uint8Array | null {
    const m = this.model();
    const x = m ? this.hiddenOf.get(m.model.mesh.triangles) : undefined;
    return x && x.count && x.mask.length === m!.model.mesh.triangles.length / 3 ? x.mask : null;
  }
  /** How many faces are hidden. */
  hiddenCount(): number { return this.hiddenFaces() ? this.hiddenOf.get(this.model()!.model.mesh.triangles)!.count : 0; }

  // ---------- the controls ----------

  private wire() {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#view-select-tools [data-select-mode]')) b.addEventListener('click', () => this.pressMode(b.dataset.selectMode as SelectMode));
    for (const b of document.querySelectorAll<HTMLButtonElement>('#view-select-tools [data-select-how]')) b.addEventListener('click', () => this.pressHow(b.dataset.selectHow as SelectHow));
    $('clean-pick-clear').onclick = () => this.clear();
    $('select-grow').onclick = () => this.grow();
    $('select-shrink').onclick = () => this.shrink();
    $('select-invert').onclick = () => this.invert();
    $('select-hide').onclick = () => this.hide();
    $('select-show-only').onclick = () => this.showOnly();
    $('clean-remove-picked').onclick = () => void this.act('remove');
    $('select-make-part').onclick = () => void this.makePart();
    $('select-keep').onclick = () => void this.act('keep');
    for (const r of document.querySelectorAll<HTMLInputElement>('input[name="select-mode"]')) r.onchange = () => { this.hoverKey = ''; this.render(); this.host.mouseChanged(); };
    for (const id of ['clean-angle', 'select-stop-material', 'select-stop-seams', 'select-compare-clicked', 'select-compare-neighbour', 'select-join']) $(id).addEventListener('change', () => { this.hoverKey = ''; });
    // the angle: its slider, its box, and its picture
    const slider = $<HTMLInputElement>('select-angle'), box = $<HTMLInputElement>('clean-angle');
    const angle = (v: number) => { this.drawAngle(v); slider.style.setProperty('--fill', `${(v / 180) * 100}%`); };
    slider.addEventListener('input', () => { box.value = slider.value; this.hoverKey = ''; angle(Number(slider.value)); });
    const typed = () => { const v = this.num('clean-angle', SURFACE_DEFAULTS.angle, 0, 180); slider.value = String(v); angle(v); };
    box.addEventListener('input', typed);
    box.addEventListener('change', typed);
    typed();

    const view = this.control.host.view;
    const at = (e: PointerEvent) => { const r = view.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    view.addEventListener('pointerdown', (e) => {
      if (!this.active || !this.picking || e.button !== 0 || this.host.moving() || !this.model()) return;
      const p = at(e);
      this.down = { x: p.x, y: p.y, last: p, path: [[p.x, p.y]], add: e.shiftKey, away: e.altKey };
      view.setPointerCapture?.(e.pointerId);
      if (this.howNow === 'click' && this.mode() === 'face') {
        // a drag selects every face it passes: a fresh selection unless Shift or Alt
        if (!e.shiftKey && !e.altKey) this.mask.fill(0);
        this.brush(p.x, p.y, e.altKey);
        this.showSoon();
      }
    }, { capture: true });
    view.addEventListener('pointermove', (e) => {
      if (!this.active || !this.picking) return;
      const p = at(e);
      const d = this.down;
      if (d && e.buttons & 1) {
        if (this.howNow === 'click' && this.mode() === 'face') {
          // every face under the way the pointer went, a few pixels apart
          const from = d.last, steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 4));
          for (let i = 1; i <= steps; i++) this.brush(from.x + ((p.x - from.x) * i) / steps, from.y + ((p.y - from.y) * i) / steps, e.altKey);
          d.last = p;
          this.showSoon();
          return;
        }
        if (this.howNow !== 'click') {
          const last = d.path[d.path.length - 1];
          if (Math.hypot(p.x - last[0], p.y - last[1]) >= 3) d.path.push([p.x, p.y]);
          d.last = p;
          this.drawMarquee();
        }
        return;
      }
      if (!e.buttons) this.hoverSoon(p);
    }, { capture: true });
    const up = (e: PointerEvent) => {
      const d = this.down;
      this.down = null;
      this.marquee.classList.add('hidden');
      if (!d || !this.active || !this.picking) return;
      const p = at(e);
      const dragged = Math.hypot(p.x - d.x, p.y - d.y) > 4;
      if (this.howNow !== 'click' && dragged && e.type === 'pointerup') { this.within(d, p); return; }
      if (this.howNow === 'click' && this.mode() === 'face') { this.render(); return; }
      if (dragged || e.type !== 'pointerup') return; // a drag turned the view
      this.pick(p.x, p.y, e.shiftKey, e.altKey);
    };
    view.addEventListener('pointerup', up, { capture: true });
    view.addEventListener('pointercancel', up, { capture: true });
    view.addEventListener('pointerleave', () => { clearTimeout(this.hoverTimer); this.hoverTimer = 0; this.hoverAt = null; this.showHover(null, ''); });
  }

  /** The angle's small picture: two edges meeting at the angle set (0: flat on, 180: folded right back). */
  private drawAngle(deg: number) {
    const a = (Math.max(0, Math.min(180, deg)) * Math.PI) / 180;
    // the second edge turns up from the first by the angle the surface may bend
    const ex = 20 + 14 * Math.cos(a), ey = 22 - 14 * Math.sin(a);
    $('select-angle-arm').setAttribute('d', `M20 22L${ex.toFixed(1)} ${ey.toFixed(1)}`);
    const r = 7, ax = 20 + r * Math.cos(a), ay = 22 - r * Math.sin(a);
    $('select-angle-arc').setAttribute('d', deg > 0 ? `M27 22A${r} ${r} 0 0 0 ${ax.toFixed(1)} ${ay.toFixed(1)}` : '');
  }

  /** A way to select on the bar pressed: it is taken up (the lit one again: selecting stops). */
  pressMode(m: SelectMode): void {
    if (!this.model()) return;
    if (this.picking && this.mode() === m) { void this.setPicking(false); return; }
    const radio = $<HTMLInputElement>(`select-mode-${m}`);
    if (!radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (!this.picking) void this.setPicking(true); else this.render();
  }

  /** Box or Lasso pressed: taken up with the way chosen (pressed again: back to clicking). */
  pressHow(how: SelectHow): void {
    if (!this.model()) return;
    this.howNow = this.howNow === how && this.picking ? 'click' : how;
    if (!this.picking) void this.setPicking(true);
    else { this.render(); this.host.mouseChanged(); }
  }

  /** Turns selecting on (in the way chosen) or off. */
  async setPicking(on: boolean): Promise<void> {
    if (on && !this.model()) return;
    if (on === this.picking) { this.render(); return; }
    this.picking = on;
    if (on) this.host.takeOver?.();
    this.render();
    if (on && !this.sel) {
      // the model's surfaces worked out once, before the first click
      this.control.host.progress('Getting the model ready to select…', 0.3);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      try { this.selector(); this.faceAt(-1, -1); } finally { this.control.host.progress(null); }
    }
    if (!on) { this.showHover(null, ''); this.down = null; this.marquee.classList.add('hidden'); }
    this.render();
    this.host.mouseChanged();
  }

  /** The workspace shown has Select (the bar over the view): the selection shows, and can be changed. */
  setActive(on: boolean): void {
    this.active = on;
    if (!on) {
      this.down = null;
      this.marquee.classList.add('hidden');
      if (this.picking) { this.picking = false; this.host.mouseChanged(); }
      this.showHover(null, '');
    }
    this.render();
  }

  /** Something else changed the model's vertices (its size or turn): what is shown over it follows. */
  moved(): void {
    this.hoverKey = '';
    this.showFaces();
  }

  /** The face under (x, y) of the view, or −1 (hidden faces passed through). */
  faceAt(x: number, y: number): number { return this.hitAt(x, y)?.face ?? -1; }

  /** The visible face and its point, also used by the model's context menu. */
  hitAt(x: number, y: number) {
    const m = this.model();
    if (!m) return null;
    this.finder.skip = this.hiddenFaces();
    return this.finder.at(this.control.host.stage, m.model.mesh, this.stamp(), x, y);
  }

  /** Select what was clicked without changing the current selection mode. */
  selectAtFace(f: number, mode: 'surface' | 'piece'): void {
    const s = this.selector();
    if (s && f >= 0) this.setSelection(s.select(mode, f, { surface: this.surfaceOptions(), join: this.join() }));
  }

  /** Show only these Scene parts, including faces that were previously hidden. */
  showOnlyGroups(groups: readonly number[]): void {
    const m = this.model();
    if (!m) return;
    const on = new Set(groups), G = m.model.faceGroup;
    if (!G.some((g) => on.has(g))) { this.control.host.status('That part has no faces on the model shown.'); return; }
    const hidden = new Uint8Array(G.length);
    for (let f = 0; f < G.length; f++) hidden[f] = on.has(G[f]) ? 0 : 1;
    this.setHidden(hidden);
    this.control.host.status('Only this part shows. Show all (Alt+V) brings the rest back.');
  }

  /** Face mode: the face under (x, y) added, or taken away. */
  private brush(x: number, y: number, takeAway: boolean) {
    if (!this.selector()) return;
    const f = this.faceAt(x, y);
    if (f >= 0) this.mask[f] = takeAway ? 0 : 1;
  }

  /** What a click on face `f` selects now. */
  private what(f: number): Int32Array {
    const s = this.selector();
    if (!s || f < 0) return new Int32Array(0);
    return s.select(this.mode(), f, { surface: this.surfaceOptions(), join: this.join() });
  }

  /** The hidden faces taken out of `mask` (they are not selected). */
  private unhidden(mask: Uint8Array): Uint8Array {
    const hid = this.hiddenFaces();
    if (hid) for (let f = 0; f < mask.length; f++) if (hid[f]) mask[f] = 0;
    return mask;
  }

  private pick(x: number, y: number, add: boolean, takeAway: boolean) {
    const f = this.faceAt(x, y);
    if (f < 0) return;
    const faces = this.what(f);
    const mask = this.mask, hid = this.hiddenFaces();
    if (!add && !takeAway) mask.fill(0);
    for (const g of faces) if (!hid || !hid[g]) mask[g] = takeAway ? 0 : 1;
    if (this.mode() === 'piece') this.control.host.status(`The piece clicked has ${plural(faces.length, 'face')}${takeAway ? ', taken away' : ''}.`);
    const group = this.model()?.model.faceGroup[f];
    if (this.mode() === 'part' && group !== undefined) this.host.partPicked?.(group, takeAway ? 'remove' : add ? 'add' : 'set');
    this.render();
  }

  // ---------- Box and Lasso ----------

  private drawMarquee() {
    const d = this.down;
    if (!d) return;
    const path = this.marquee.firstElementChild as SVGPathElement;
    const view = this.control.host.view, r = view.getBoundingClientRect(), host = this.marquee.parentElement!.getBoundingClientRect();
    this.marquee.style.left = `${r.left - host.left}px`;
    this.marquee.style.top = `${r.top - host.top}px`;
    this.marquee.setAttribute('width', String(r.width));
    this.marquee.setAttribute('height', String(r.height));
    if (this.howNow === 'box') {
      const x0 = Math.min(d.x, d.last.x), y0 = Math.min(d.y, d.last.y), x1 = Math.max(d.x, d.last.x), y1 = Math.max(d.y, d.last.y);
      path.setAttribute('d', `M${x0} ${y0}H${x1}V${y1}H${x0}Z`);
    } else path.setAttribute('d', `M${d.path.map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')}Z`);
    this.marquee.classList.remove('hidden');
  }

  /** The faces showing inside the box or the loop dragged, selected with the way chosen (each face's surface, piece…). */
  private within(d: NonNullable<SelectTool['down']>, end: { x: number; y: number }) {
    const m = this.model();
    if (!m || !this.selector()) return;
    const t0 = performance.now();
    let box: { x: number; y: number; w: number; h: number };
    let inside: ((x: number, y: number) => boolean) | undefined;
    if (this.howNow === 'box') {
      const x0 = Math.min(d.x, end.x), y0 = Math.min(d.y, end.y);
      box = { x: x0, y: y0, w: Math.abs(end.x - d.x) + 1, h: Math.abs(end.y - d.y) + 1 };
    } else {
      const pts = [...d.path, [end.x, end.y] as [number, number]];
      if (pts.length < 3) return;
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const x0 = Math.floor(Math.min(...xs)), y0 = Math.floor(Math.min(...ys));
      box = { x: x0, y: y0, w: Math.ceil(Math.max(...xs)) - x0 + 1, h: Math.ceil(Math.max(...ys)) - y0 + 1 };
      // the loop drawn once into a small picture of its box: a pixel inside it is one the loop covers
      const c = document.createElement('canvas');
      c.width = Math.max(1, box.w); c.height = Math.max(1, box.h);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x - x0, y - y0) : g.moveTo(x - x0, y - y0)));
      g.closePath();
      g.fill();
      const px = g.getImageData(0, 0, c.width, c.height).data;
      inside = (x, y) => { const i = ((y - y0) * c.width + (x - x0)) * 4 + 3; return px[i] > 127; };
    }
    const shown = this.ids.faces(this.control.host.stage, m.model.mesh, this.stamp(), this.hiddenFaces(), this.hiddenKey, box, inside);
    const mask = this.mask, hid = this.hiddenFaces();
    if (!d.add && !d.away) mask.fill(0);
    const mode = this.mode();
    if (mode === 'face') for (const f of shown) mask[f] = d.away ? 0 : 1;
    else {
      // each face's surface, piece, material or part, once: a face already taken in by another is not asked again
      const done = new Uint8Array(mask.length);
      for (const f of shown) {
        if (done[f]) continue;
        for (const g of this.what(f)) { done[g] = 1; if (!hid || !hid[g]) mask[g] = d.away ? 0 : 1; }
      }
    }
    const n = this.count();
    this.control.host.status(shown.length
      ? `${d.away ? 'Taken away' : 'Selected'} with ${this.howNow === 'box' ? 'the box' : 'the lasso'} (${MODE_NAMES[mode]}): ${plural(n, 'face')} selected now (${Math.round(performance.now() - t0)} ms).`
      : `Nothing of the model showed inside the ${this.howNow === 'box' ? 'box' : 'loop'}.`);
    this.render();
  }

  // ---------- changing the selection ----------

  /** Selects `faces` of the model shown (null or none: clears it), and says `text`. */
  setSelection(faces: ArrayLike<number> | Uint8Array | null, text?: string): void {
    const m = this.model();
    if (!m) return;
    const mask = this.mask;
    mask.fill(0);
    if (faces instanceof Uint8Array && faces.length === mask.length) mask.set(faces);
    else if (faces) for (let i = 0; i < faces.length; i++) if (faces[i] < mask.length) mask[faces[i]] = 1;
    this.unhidden(mask);
    if (text) this.control.host.status(text);
    this.render();
  }

  clear(): void { if (this.model()) { this.mask.fill(0); this.render(); } }
  grow(): void { const s = this.selector(); if (s) { this.setMask(this.unhidden(s.grow(this.mask))); this.render(); } }
  shrink(): void { const s = this.selector(); if (s) { this.setMask(s.shrink(this.mask)); this.render(); } }
  invert(): void {
    if (!this.selector()) return;
    const mask = this.mask;
    for (let f = 0; f < mask.length; f++) mask[f] ^= 1;
    this.unhidden(mask);
    this.render();
  }

  // ---------- hiding ----------

  private setHidden(next: Uint8Array | null) {
    const m = this.model();
    if (!m) return;
    const T = m.model.mesh.triangles;
    let count = 0;
    if (next) for (const x of next) count += x ? 1 : 0;
    if (next && count) this.hiddenOf.set(T, { mask: next, count, key: ++this.hiddenKey });
    else this.hiddenOf.delete(T);
    this.hiddenKey++;
    // what is hidden is not selected
    this.unhidden(this.mask);
    this.hoverKey = '';
    this.host.hiddenChanged?.(this.hiddenFaces());
    this.render();
  }

  /** Hide (V): the faces selected leave the view (the model keeps them). */
  hide(): void {
    const m = this.model();
    if (!m) return;
    const sel = this.selection();
    if (!sel) { this.control.host.status('Select something to hide first: a way to select is on the bar over the view.'); return; }
    const next = (this.hiddenFaces() ?? new Uint8Array(sel.length)).slice();
    const n = this.count();
    for (let f = 0; f < sel.length; f++) if (sel[f]) next[f] = 1;
    this.setHidden(next);
    this.control.host.status(`${plural(n, 'face')} hidden. Show all (Alt+V) brings them back; the model keeps them.`);
  }

  /** Show only this (Shift+V): every face but those selected leaves the view. */
  showOnly(): void {
    const sel = this.selection();
    if (!sel) { this.control.host.status('Select what to show first: a way to select is on the bar over the view.'); return; }
    const next = new Uint8Array(sel.length);
    for (let f = 0; f < sel.length; f++) next[f] = sel[f] ? 0 : 1;
    this.setHidden(next);
    this.control.host.status('Only the selection shows. Show all (Alt+V) brings the rest back.');
  }

  /** Show all (Alt+V). */
  showAll(): void {
    const n = this.hiddenCount();
    this.setHidden(null);
    if (this.model()) this.control.host.status(n ? `${plural(n, 'face')} shown again.` : 'Nothing was hidden.');
  }

  /** Whether every face of parts `groups` is hidden (none of their faces on the model shown: false). */
  groupHidden(groups: readonly number[]): boolean {
    const m = this.model(), hid = this.hiddenFaces();
    if (!m || !hid) return false;
    const on = new Set(groups), G = m.model.faceGroup;
    let any = false;
    for (let f = 0; f < G.length; f++) if (on.has(G[f])) { any = true; if (!hid[f]) return false; }
    return any;
  }

  /** The eye on a Scene row: the parts' faces hidden, or shown again. */
  setGroupHidden(groups: readonly number[], hide: boolean, name: string): void {
    const m = this.model();
    if (!m) return;
    const on = new Set(groups), G = m.model.faceGroup;
    const next = (this.hiddenFaces() ?? new Uint8Array(G.length)).slice();
    let n = 0;
    for (let f = 0; f < G.length; f++) if (on.has(G[f])) { next[f] = hide ? 1 : 0; n++; }
    this.setHidden(next);
    this.control.host.status(hide ? `${name} hidden in the view. Its eye, or Show all (Alt+V), brings it back.` : `${name} shown again.`);
    if (!n) this.control.host.status(`${name} has no faces on the model shown.`);
  }

  /**
   * The model was made again with its faces renumbered (`faceMap`: each old
   * face's new number, −1 where it went): the selection and the hidden faces
   * follow them onto the new model.
   */
  carry(from: ArrayLike<number>, to: ArrayLike<number>, faceMap: Int32Array | undefined): void {
    if (!faceMap) return;
    const n = to.length / 3;
    const move = (old: Uint8Array | undefined): Uint8Array | null => {
      if (!old || old.length !== faceMap.length) return null;
      const out = new Uint8Array(n);
      let any = false;
      for (let f = 0; f < old.length; f++) if (old[f]) { const g = faceMap[f]; if (g >= 0 && g < n) { out[g] = 1; any = true; } }
      return any ? out : null;
    };
    const sel = move(this.masks.get(from));
    if (sel) this.masks.set(to, sel);
    const hid = move(this.hiddenOf.get(from)?.mask);
    if (hid) this.hiddenOf.set(to, { mask: hid, count: hid.reduce((a, b) => a + b, 0), key: ++this.hiddenKey });
  }

  // ---------- Scene's Select its faces ----------

  /** Selects `faces` of the model shown, selecting turned on (Scene's Select its faces; the Model tab is shown first). */
  async selectFaces(faces: ArrayLike<number>, what: string): Promise<void> {
    if (!this.active || !this.model()) return;
    if (!this.picking) await this.setPicking(true);
    this.setSelection(faces);
    const step = $('select-step');
    openSection(step.querySelector('summary'));
    this.control.host.status(`The faces of ${what} selected (${plural(this.count(), 'face')}): remove them, keep only them, grow them or make them a part on the bar at the top left of the view.`);
  }

  // ---------- hovering: what a click would select ----------
  private hoverSoon(p: { x: number; y: number }) {
    this.hoverAt = p;
    if (this.hoverTimer) return;
    this.hoverTimer = window.setTimeout(() => { this.hoverTimer = 0; if (this.hoverAt) this.hover(this.hoverAt); }, 50);
  }

  private hoverable(): boolean {
    const m = this.model();
    return !!m && this.picking && this.active && this.howNow === 'click' && m.model.mesh.triangles.length / 3 <= HOVER_MAX_FACES && this.hoverOff !== m.model.mesh.triangles;
  }

  private hover(p: { x: number; y: number }) {
    if (!this.hoverable() || this.down) { this.showHover(null, ''); return; }
    const t0 = performance.now();
    const f = this.faceAt(p.x, p.y);
    if (f < 0) { this.showHover(null, ''); return; }
    // the same selection as shown already (the pointer still on it, the settings as they were) is not worked out again
    const mode = this.mode();
    if (mode !== 'face' && mode !== 'surface' && this.hoverKey && this.hoverFaces?.[f]) return;
    const faces = this.what(f);
    this.hoverFaces = new Uint8Array(this.mask.length);
    for (const g of faces) this.hoverFaces[g] = 1;
    this.showHover(faces, `${mode}:${f}`);
    // too slow to follow the pointer on this model, three times running (a piece is slow only the first time)
    this.slow = performance.now() - t0 > HOVER_SLOW_MS && mode !== 'piece' ? this.slow + 1 : 0;
    if (this.slow >= 3) {
      this.hoverOff = this.model()?.model.mesh.triangles ?? null;
      this.slow = 0;
      this.showHover(null, '');
      this.render();
    }
  }
  private hoverFaces: Uint8Array | null = null;
  private slow = 0;

  private showHover(faces: ArrayLike<number> | null, key: string) {
    this.hoverKey = key;
    if (!faces) this.hoverFaces = null;
    const m = this.model();
    // the faces selected already show as selected, and hidden ones not at all
    const mask = this.mask, hid = this.hiddenFaces();
    const fresh = faces ? Array.from(faces).filter((f) => !mask[f] && (!hid || !hid[f])) : null;
    this.hoverOverlay.show(m && fresh ? m.model.mesh : null, fresh);
  }

  // ---------- doing something with it ----------
  private faceIds(): number[] | null {
    const s = this.control.host.session();
    if (!s || !this.count()) return null;
    return this.faces().map((f) => s.faces.ids[f]);
  }

  /** Why the selection can't be removed, made a part or kept now (the edited model shown), else null. */
  private refused(): string | null {
    const why = this.control.host.blocked();
    if (why) this.control.host.status(this.control.host.model() || !this.model() ? why : 'Remove, Make it a part and Keep only this change the original model: use Start from original under History, on the right, first.');
    return why;
  }

  private async act(what: 'remove' | 'keep') {
    if (this.refused()) return;
    const ids = this.faceIds();
    if (!ids) return;
    if (what === 'remove') await addStep(this.control, { op: 'remove', kind: 'selection', faces: encodeIds(ids) }, 'Removing the selected faces');
    else {
      await addStep(this.control, { op: 'keep', faces: encodeIds(ids) }, 'Keeping only the selected faces');
      // everything left was the selection: nothing is selected now
      this.clear();
    }
  }

  /** Asks for the part's name (Part N, as its number), then makes the selection a part. */
  private async makePart() {
    if (this.refused()) return;
    const s = this.control.host.session();
    const ids = this.faceIds();
    if (!s || !ids) return;
    const group = nextPartGroup(s.base.faceGroup, s.state.clean.steps);
    const name = await askName(`Part ${group + 1}`, this.count());
    if (name === null) return;
    await addStep(this.control, { op: 'part', faces: encodeIds(ids), group, name }, 'Making a part');
  }

  // ---------- what is shown ----------
  private showSoon() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.showFaces(); this.renderCount(); this.showHover(null, ''); });
  }

  private showFaces() {
    const m = this.model();
    if (!m || !this.active) { this.overlay.show(null, null); return; }
    this.overlay.show(m.model.mesh, this.faces());
  }

  /** How much is selected, in a few words ('' for nothing): "1,204 faces". */
  countText(): string {
    const n = this.count();
    return n ? plural(n, 'face') : '';
  }

  private renderCount() {
    const n = this.count();
    const area = n && this.sel ? this.sel.selector.area(this.faces()) : 0;
    const mm = area >= 100 ? Math.round(area).toLocaleString('en-GB') : area.toFixed(1);
    $('clean-picked').textContent = n ? `${plural(n, 'face')} selected, ${areaWords(area, mm)}.` : this.model() ? 'Nothing selected.' : '';
    const bar = $('select-bar');
    bar.classList.toggle('hidden', !n || !this.active);
    $('select-bar-count').textContent = n ? plural(n, 'face') : '';
    $('select-bar-count').title = n ? `${plural(n, 'face')} selected, ${areaWords(area, mm)}` : '';
    const blocked = !!this.control.host.blocked();
    for (const id of ['select-grow', 'select-shrink', 'clean-pick-clear', 'select-hide', 'select-show-only']) $<HTMLButtonElement>(id).disabled = !n;
    for (const id of ['clean-remove-picked', 'select-make-part', 'select-keep']) {
      const b = $<HTMLButtonElement>(id);
      b.disabled = !n;
      // with the edited model shown, they say why they don't apply
      if (n && blocked) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    }
    this.host.changed?.();
  }

  render(): void {
    const m = this.model();
    if (!m && this.picking) { this.picking = false; this.host.mouseChanged(); }
    // another model shown: its own hidden faces in the views
    const T = m?.model.mesh.triangles ?? null;
    if (T !== this.seen) {
      this.seen = T;
      this.sel = null;
      this.hoverKey = '';
      this.host.hiddenChanged?.(this.hiddenFaces());
    }
    const mode = this.mode();
    const slow = !!m && this.picking && this.howNow === 'click' && !this.hoverable();
    const note = !m ? 'Open a model first.' : slow ? 'What a click would select is not shown as you move over a model this big.' : '';
    $('select-note').textContent = note;
    $('select-note').classList.toggle('hidden', !note);
    $('select-surface-rows').classList.toggle('hidden', mode !== 'surface');
    $('select-piece-rows').classList.toggle('hidden', mode !== 'piece');
    $('select-settings-wrap').classList.toggle('hidden', mode !== 'surface' && mode !== 'piece');
    for (const el of $('select-settings').querySelectorAll<HTMLInputElement>('input')) el.disabled = !m;
    // the bar over the view: the way chosen lit while selecting
    for (const b of document.querySelectorAll<HTMLButtonElement>('#view-select-tools [data-select-mode]')) {
      const lit = this.picking && b.dataset.selectMode === mode;
      b.classList.toggle('active', lit);
      b.classList.toggle('current', !this.picking && b.dataset.selectMode === mode);
      b.setAttribute('aria-pressed', String(lit));
      b.disabled = !m;
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('#view-select-tools [data-select-how]')) {
      const lit = this.picking && b.dataset.selectHow === this.howNow;
      b.classList.toggle('active', lit);
      b.setAttribute('aria-pressed', String(lit));
      b.disabled = !m;
    }
    $<HTMLButtonElement>('tool-select-settings').disabled = !m;
    const rail = document.getElementById('rail-model-select') as HTMLButtonElement | null;
    if (rail) rail.disabled = !m;
    const host = this.control.host;
    host.view.classList.toggle('picking-faces', this.active && this.picking);
    host.view.classList.toggle('picking-box', this.active && this.picking && this.howNow !== 'click');
    // what a click would select now, the selection having changed
    this.hoverKey = '';
    if (this.hoverAt && this.hoverable()) this.hoverSoon(this.hoverAt);
    $<HTMLButtonElement>('select-invert').disabled = !m;
    this.renderCount();
    this.showFaces();
  }

  dispose(): void { this.overlay.dispose(); this.hoverOverlay.dispose(); this.finder.dispose(); this.ids.dispose(); }
}

/** The made part's name, asked for (`suggested` filled in); null when cancelled. */
function askName(suggested: string, faces: number): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const d = dialog('Make it a part', false, () => resolve(answer));
    d.element.id = 'select-part-dialog';
    const input = h('input', { type: 'text', id: 'select-part-name', value: suggested, maxlength: String(PART_NAME_MAX), 'aria-label': 'Name of the part' });
    const yes = () => { answer = input.value.trim() || suggested; d.close(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); yes(); } });
    d.body.append(
      h('p', null, `The ${plural(faces, 'face')} selected become a part of their own, listed in Scene, on the right. Take it away under History there and they are back in the parts they came from.`),
      h('label', { class: 'field-label', for: 'select-part-name' }, 'Name'), input,
    );
    d.footer.append(
      h('button', { type: 'button', id: 'select-part-no', onclick: () => d.close() }, 'Cancel'),
      h('button', { type: 'button', id: 'select-part-yes', class: 'primary', onclick: yes }, 'Make the part'),
    );
    input.focus();
    input.select();
  });
}
