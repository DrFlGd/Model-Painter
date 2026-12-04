// Select on the Model tab: faces of the original model selected by clicking
// it (core/clean/select.ts: the face clicked, or dragged over; the surface
// round it; the piece it is in; its material; its part), Shift adding and
// Alt taking away, grown, shrunk, inverted; what a click would select shown
// as the pointer moves over the model. The selection is then removed, made a
// part of its own (listed in Scene, on the right), or kept with everything else
// removed: each a step of the clean-up (core/clean/steps.ts), so it can be
// taken away on History, and the model's UVs, materials, maps and paint stay
// with the faces that remain.

import { dialog, h } from './prepare-image.ts';
import { openSection } from './shell.ts';
import { FaceFinder, FaceOverlay } from './face-overlay.ts';
import { addStep } from './clean-tab.ts';
import type { SourceControl } from './source.ts';
import { encodeIds, nextPartGroup, PART_NAME_MAX } from '../core/clean/steps.ts';
import { PIECE_JOIN_MM, Selector, SURFACE_DEFAULTS, type SelectMode, type SurfaceOptions } from '../core/clean/select.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const MODES: SelectMode[] = ['face', 'surface', 'piece', 'material', 'part'];
const MODE_INFO: Record<SelectMode, string> = {
  face: 'Click a face, or drag over the model to select every face the pointer passes. Right drag turns the view, middle drag moves it, and the wheel zooms.',
  surface: 'Click a face: the faces joined to it across edges bending less than the angle. Compared with the face clicked, it keeps to that face\'s direction and cannot creep round a curve; compared with the neighbour, it follows a curve as far as it goes.',
  piece: 'Click a face: everything joined to it. Vertices this close count as joined, since game models split them at UV seams and hard edges.',
  material: 'Click a face: every face of its material.',
  part: 'Click a face: the whole part it is in, as listed in Scene, on the right.',
};
/** faces on a model beyond which what a click would select is not shown as the pointer moves */
const HOVER_MAX_FACES = 1_500_000;
/** ms a hover may take before it is turned off for the model */
const HOVER_SLOW_MS = 60;

export interface SelectHost {
  /** whether a left drag moves the view now (Space held, Move on) */
  moving(): boolean;
  /** what the mouse buttons do on the view changed (a drag selects faces, or not) */
  mouseChanged(): void;
  /** in Part, a part was clicked: its row in Scene is marked as the click was (Shift adds, Alt takes away) */
  partPicked?(group: number, how: 'set' | 'add' | 'remove'): void;
}

export class SelectTool {
  private control: SourceControl;
  private host: SelectHost;
  private active = false;
  private picking = false;
  private overlay: FaceOverlay;
  private hoverOverlay: FaceOverlay;
  private finder = new FaceFinder();
  /** the selector of the model shown, and what it was made from */
  private sel: { selector: Selector; positions: ArrayLike<number>; triangles: ArrayLike<number>; stamp: number } | null = null;
  /** one byte a face of the model shown, and that model's triangles */
  private mask: Uint8Array = new Uint8Array(0);
  private maskOf: ArrayLike<number> | null = null;
  private down: { x: number; y: number; last: { x: number; y: number } } | null = null;
  private hoverTimer = 0;
  private hoverAt: { x: number; y: number } | null = null;
  private hoverKey = '';
  /** the model hovering was too slow on (its triangles) */
  private hoverOff: ArrayLike<number> | null = null;
  private frame = 0;

  constructor(control: SourceControl, host: SelectHost) {
    this.control = control;
    this.host = host;
    this.overlay = new FaceOverlay(control.host.stage, 0xff5a36);
    this.hoverOverlay = new FaceOverlay(control.host.stage, 0x2f8cff);
    // a model made again: its faces are other faces now
    control.onChange(() => { this.maskOf = null; this.sel = null; this.hoverKey = ''; this.render(); });
    this.wire();
  }

  /** Whether a click on the model selects (on the Model tab, with Select on the model on). */
  selecting(): boolean { return this.active && this.picking && !!this.model(); }
  /** A left drag selects faces (Face, while selecting) rather than turning the view. */
  dragSelects(): boolean { return this.selecting() && this.mode() === 'face'; }

  private model() { return this.control.host.blocked() ? null : this.control.host.model(); }

  private mode(): SelectMode {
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
    const P = this.control.host.model()?.model.mesh.positions;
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
    this.ownMask(mesh.triangles);
    return this.sel.selector;
  }

  /** The selection is of the model with `triangles` (another model: nothing selected). */
  private ownMask(triangles: ArrayLike<number>) {
    if (this.maskOf === triangles && this.mask.length === triangles.length / 3) return;
    this.mask = new Uint8Array(triangles.length / 3);
    this.maskOf = triangles;
  }

  private count(): number { let c = 0; for (const x of this.mask) c += x; return c; }
  /** The faces selected and shown on Model (one byte a face of the model shown, 1: selected), or null when none are (Zoom to selected). */
  selectedFaces(): Uint8Array | null {
    const m = this.control.host.model();
    if (!this.active || !m || this.maskOf !== m.model.mesh.triangles || !this.mask.includes(1)) return null;
    return this.mask;
  }
  private faces(): number[] { const out: number[] = []; for (let f = 0; f < this.mask.length; f++) if (this.mask[f]) out.push(f); return out; }

  private wire() {
    $('clean-pick').onclick = () => void this.setPicking(!this.picking);
    $('clean-pick-clear').onclick = () => { this.mask.fill(0); this.render(); };
    $('select-grow').onclick = () => { const s = this.selector(); if (s) { this.mask = s.grow(this.mask); this.render(); } };
    $('select-shrink').onclick = () => { const s = this.selector(); if (s) { this.mask = s.shrink(this.mask); this.render(); } };
    $('select-invert').onclick = () => { if (this.selector()) { for (let f = 0; f < this.mask.length; f++) this.mask[f] ^= 1; this.render(); } };
    $('clean-remove-picked').onclick = () => void this.act('remove');
    $('select-make-part').onclick = () => void this.makePart();
    $('select-keep').onclick = () => void this.act('keep');
    for (const r of document.querySelectorAll<HTMLInputElement>('input[name="select-mode"]')) r.onchange = () => { this.hoverKey = ''; this.render(); this.host.mouseChanged(); };
    for (const id of ['clean-angle', 'select-stop-material', 'select-stop-seams', 'select-compare-clicked', 'select-compare-neighbour', 'select-join']) $(id).addEventListener('change', () => { this.hoverKey = ''; });
    const view = this.control.host.view;
    const at = (e: PointerEvent) => { const r = view.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    view.addEventListener('pointerdown', (e) => {
      if (!this.active || !this.picking || e.button !== 0 || this.host.moving() || !this.model()) return;
      const p = at(e);
      this.down = { x: p.x, y: p.y, last: p };
      if (this.mode() === 'face') {
        // a drag selects every face it passes: a fresh selection unless Shift or Alt
        if (!e.shiftKey && !e.altKey) this.mask.fill(0);
        this.brush(p.x, p.y, e.altKey);
        this.showSoon();
      }
    }, { capture: true });
    view.addEventListener('pointermove', (e) => {
      if (!this.active || !this.picking) return;
      const p = at(e);
      if (this.down && this.mode() === 'face' && e.buttons & 1) {
        // every face under the way the pointer went, a few pixels apart
        const from = this.down.last, steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 4));
        for (let i = 1; i <= steps; i++) this.brush(from.x + ((p.x - from.x) * i) / steps, from.y + ((p.y - from.y) * i) / steps, e.altKey);
        this.down.last = p;
        this.showSoon();
        return;
      }
      if (!e.buttons) this.hoverSoon(p);
    }, { capture: true });
    view.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || !this.active || !this.picking) return;
      const p = at(e);
      if (this.mode() === 'face') { this.render(); return; }
      if (Math.hypot(p.x - d.x, p.y - d.y) > 4) return; // a drag turned the view
      this.pick(p.x, p.y, e.shiftKey, e.altKey);
    }, { capture: true });
    view.addEventListener('pointerleave', () => { clearTimeout(this.hoverTimer); this.hoverTimer = 0; this.hoverAt = null; this.showHover(null, ''); });
  }

  private async setPicking(on: boolean) {
    if (on && !this.model()) return;
    this.picking = on;
    this.render();
    if (on && !this.sel) {
      // the model's surfaces worked out once, before the first click
      this.control.host.progress('Getting the model ready to select…', 0.3);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      try { this.selector(); this.faceAt(-1, -1); } finally { this.control.host.progress(null); }
    }
    if (!on) this.showHover(null, '');
    this.render();
    this.host.mouseChanged();
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) {
      this.down = null;
      if (this.picking) { this.picking = false; this.host.mouseChanged(); }
      this.overlay.show(null, null);
      this.showHover(null, '');
      this.control.host.view.classList.remove('picking-faces');
    } else this.render();
  }

  /** Something else changed the model's vertices (its size or turn): what is shown over it follows. */
  moved(): void {
    this.hoverKey = '';
    if (this.active) this.showFaces();
  }

  private faceAt(x: number, y: number): number {
    const m = this.model();
    if (!m) return -1;
    return this.finder.at(this.control.host.stage, m.model.mesh, this.stamp(), x, y)?.face ?? -1;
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

  private pick(x: number, y: number, add: boolean, takeAway: boolean) {
    const f = this.faceAt(x, y);
    if (f < 0) return;
    const faces = this.what(f);
    if (!add && !takeAway) this.mask.fill(0);
    for (const g of faces) this.mask[g] = takeAway ? 0 : 1;
    if (this.mode() === 'piece') this.control.host.status(`The piece clicked has ${plural(faces.length, 'face')}${takeAway ? ', taken away' : ''}.`);
    const group = this.model()?.model.faceGroup[f];
    if (this.mode() === 'part' && group !== undefined) this.host.partPicked?.(group, takeAway ? 'remove' : add ? 'add' : 'set');
    this.render();
  }

  /** Turns Select on with `faces` of the model shown as the selection (Scene's Select its faces; the Model tab is shown first). */
  async selectFaces(faces: ArrayLike<number>, what: string): Promise<void> {
    if (!this.active || !this.model()) return;
    if (!this.picking) await this.setPicking(true);
    if (!this.selector()) return;
    this.mask.fill(0);
    for (let i = 0; i < faces.length; i++) if (faces[i] < this.mask.length) this.mask[faces[i]] = 1;
    this.render();
    const step = $('select-step');
    openSection(step.querySelector('summary'));
    step.scrollIntoView({ block: 'nearest' });
    this.control.host.status(`The faces of ${what} selected (${plural(this.count(), 'face')}): remove them, keep only them, grow them or make them a part under Select.`);
  }

  // ---------- hovering: what a click would select ----------
  private hoverSoon(p: { x: number; y: number }) {
    this.hoverAt = p;
    if (this.hoverTimer) return;
    this.hoverTimer = window.setTimeout(() => { this.hoverTimer = 0; if (this.hoverAt) this.hover(this.hoverAt); }, 50);
  }

  private hoverable(): boolean {
    const m = this.model();
    return !!m && this.picking && this.active && m.model.mesh.triangles.length / 3 <= HOVER_MAX_FACES && this.hoverOff !== m.model.mesh.triangles;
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
    // the faces selected already show as selected
    const fresh = faces ? Array.from(faces).filter((f) => !this.mask[f]) : null;
    this.hoverOverlay.show(m && fresh ? m.model.mesh : null, fresh);
  }

  // ---------- doing something with it ----------
  private ids(): number[] | null {
    const s = this.control.host.session();
    if (!s || !this.count()) return null;
    return this.faces().map((f) => s.faces.ids[f]);
  }

  private async act(what: 'remove' | 'keep') {
    const ids = this.ids();
    if (!ids) return;
    if (what === 'remove') await addStep(this.control, { op: 'remove', kind: 'selection', faces: encodeIds(ids) }, 'Removing the selected faces');
    else await addStep(this.control, { op: 'keep', faces: encodeIds(ids) }, 'Keeping only the selected faces');
  }

  /** Asks for the part's name (Part N, as its number), then makes the selection a part. */
  private async makePart() {
    const s = this.control.host.session();
    const ids = this.ids();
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
    if (m) this.ownMask(m.model.mesh.triangles);
    if (!m || !this.active) { this.overlay.show(null, null); return; }
    this.overlay.show(m.model.mesh, this.faces());
  }

  private renderCount() {
    const n = this.count();
    const area = n && this.sel ? this.sel.selector.area(this.faces()) : 0;
    $('clean-picked').textContent = n ? `${plural(n, 'face')} selected, ${area >= 100 ? Math.round(area).toLocaleString() : area.toFixed(1)} mm².` : '';
    for (const id of ['clean-remove-picked', 'select-make-part', 'select-keep', 'select-grow', 'select-shrink', 'clean-pick-clear']) $<HTMLButtonElement>(id).disabled = !n;
  }

  render(): void {
    const host = this.control.host;
    const blocked = host.blocked();
    const m = blocked ? null : host.model();
    if (!m && this.picking) { this.picking = false; this.host.mouseChanged(); }
    const mode = this.mode();
    const slow = !!m && this.picking && !this.hoverable();
    $('select-note').textContent = blocked ?? (m ? `Press Select on the model, then click the model. Shift adds, Alt takes away.${slow ? ' What a click would select is not shown as you move over a model this big.' : ' Moving over the model shows what a click would select.'}` : 'Open a model first.');
    $('select-mode-info').textContent = MODE_INFO[mode];
    $('select-surface-rows').classList.toggle('hidden', mode !== 'surface');
    $('select-piece-rows').classList.toggle('hidden', mode !== 'piece');
    for (const el of $('select-step').querySelectorAll<HTMLInputElement | HTMLButtonElement>('button, input')) el.disabled = !m;
    const pick = $('clean-pick');
    pick.classList.toggle('active', this.picking);
    pick.setAttribute('aria-pressed', String(this.picking));
    pick.textContent = this.picking ? 'Selecting: click the model' : 'Select on the model';
    host.view.classList.toggle('picking-faces', this.active && this.picking);
    // what a click would select now, the selection having changed
    this.hoverKey = '';
    if (this.hoverAt && this.hoverable()) this.hoverSoon(this.hoverAt);
    if (m) {
      this.ownMask(m.model.mesh.triangles);
      this.renderCount();
      $<HTMLButtonElement>('select-invert').disabled = false;
    }
    this.showFaces();
  }

  dispose(): void { this.overlay.dispose(); this.hoverOverlay.dispose(); this.finder.dispose(); }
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
      h('p', null, `The ${plural(faces, 'face')} selected become a part of their own, listed in Scene, on the right, where its eye leaves it out. Take it away under History there and they are back in the parts they came from.`),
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
