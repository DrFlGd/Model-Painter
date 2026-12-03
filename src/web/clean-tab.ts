// The surface repairs on Repair (Dark STL's Clean tab, core/clean): parts switched off
// (Elements, on Model),
// parts hidden inside others, faces hidden deep inside, thin sheets (listed
// biggest first, shown when hovered, removed when ticked), faces picked by
// clicking and removed, and repairs: small holes filled, duplicate faces
// dropped, vertices welded, flipped faces turned. Each is a step in a list
// done in order on the model as imported and posed, so any step can be taken
// away; its row says what it did (the list is under Model steps on History).
// The paint stays on the faces that remain.

import { h } from './prepare-image.ts';
import { FaceFinder, FaceOverlay } from './face-overlay.ts';
import type { SourceControl } from './source.ts';
import { checkOp, encodeIds, stepLabel, type CleanOp, type CleanState } from '../core/clean/steps.ts';
import { FaceGraph, findSheets, type Region } from '../core/clean/finders.ts';
import { attachPart, slotOfPart } from '../core/pose/attach.ts';
import type { SourceState } from '../core/working.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const KIND: Record<Region['kind'], string> = { open: 'Open sheet', 'two-sided': 'Two-sided sheet', thin: 'Thin layer' };

export class CleanTab {
  private control: SourceControl;
  private active = false;
  private overlay: FaceOverlay;
  private hoverOverlay: FaceOverlay;
  private finder = new FaceFinder();
  private regions: { list: Region[]; more: number; ticked: Set<number>; key: string } | null = null;
  private picked = new Set<number>();
  private picking = false;
  private down: { x: number; y: number } | null = null;

  constructor(control: SourceControl) {
    this.control = control;
    const host = control.host;
    this.overlay = new FaceOverlay(host.stage, 0xff5a36);
    this.hoverOverlay = new FaceOverlay(host.stage, 0x2f8cff);
    control.onChange(() => { this.regions = null; this.picked.clear(); this.render(); });
    this.wire();
  }

  private num(id: string, fallback: number): number {
    const v = Number($<HTMLInputElement>(id).value);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  }

  private state(): SourceState | null { return this.control.host.session()?.state ?? null; }

  /** Adds a step (made as the print is sized now) and makes the model again. */
  private async add(op: CleanOp, what: string) {
    const s = this.state(), m = this.control.host.model();
    if (!s || !m) return;
    const step = checkOp({ ...op, scale: m.scale });
    const clean: CleanState = { partsOff: s.clean.partsOff.slice(), steps: [...s.clean.steps, step] };
    if (await this.control.commit({ ...s, clean }, what)) {
      const row = this.control.rows?.at(-1);
      this.control.host.status(row ? `${stepLabel(step)}: ${row.text}.` : `${stepLabel(step)}.`);
    }
  }

  /** The usual clean-up as four steps at once: hidden parts and faces removed, small holes filled, duplicates dropped. */
  private async quick() {
    const s = this.state(), m = this.control.host.model();
    if (!s || !m) return;
    const ops: CleanOp[] = [
      { op: 'remove', kind: 'hidden_parts' },
      { op: 'remove', kind: 'hidden_faces', depth_mm: this.num('clean-depth', 3) },
      { op: 'fill_holes', size_mm: this.num('clean-hole', 5) },
      { op: 'dedupe' },
    ];
    const steps = ops.map((op) => checkOp({ ...op, scale: m.scale }));
    const clean: CleanState = { partsOff: s.clean.partsOff.slice(), steps: [...s.clean.steps, ...steps] };
    if (await this.control.commit({ ...s, clean }, 'Quick repair')) {
      const rows = this.control.rows?.slice(-steps.length) ?? [];
      this.control.host.status(`Quick repair: ${rows.map((r, i) => `${stepLabel(steps[i])}: ${r.text}`).join('; ')}.`);
    }
  }

  private async setClean(clean: CleanState, what: string) {
    const s = this.state();
    if (s) await this.control.commit({ ...s, clean }, what);
  }

  private wire() {
    $('clean-quick').onclick = () => void this.quick();
    $('clean-hidden-parts').onclick = () => void this.add({ op: 'remove', kind: 'hidden_parts' }, 'Finding parts hidden inside others');
    $('clean-hidden-faces').onclick = () => void this.add({ op: 'remove', kind: 'hidden_faces', depth_mm: this.num('clean-depth', 3) }, 'Finding hidden faces');
    $('clean-find-sheets').onclick = () => void this.findSheets();
    $('clean-remove-sheets').onclick = () => void this.removeSheets();
    $('clean-open-sheets').onclick = () => void this.add({ op: 'remove', kind: 'sheets', thickness_mm: this.num('clean-thickness', 0.5), sheet_kinds: ['open'] }, 'Removing open sheets');
    $('clean-pick').onclick = () => { this.picking = !this.picking; this.render(); };
    $('clean-pick-clear').onclick = () => { this.picked.clear(); this.render(); };
    $('clean-remove-picked').onclick = () => void this.removePicked();
    $('clean-fill').onclick = () => void this.add({ op: 'fill_holes', size_mm: this.num('clean-hole', 5) }, 'Filling holes');
    $('clean-dedupe').onclick = () => void this.add({ op: 'dedupe' }, 'Dropping duplicate faces');
    $('clean-fix').onclick = () => void this.add({ op: 'fix_normals' }, 'Turning flipped faces');
    $('clean-weld-run').onclick = () => void this.add({ op: 'weld', distance_mm: this.num('clean-weld', 0.01) }, 'Welding vertices');
    // a click on the model picks (a drag still turns the view)
    const view = this.control.host.view;
    view.addEventListener('pointerdown', (e) => { if (this.active && this.picking && e.button === 0) this.down = { x: e.clientX, y: e.clientY }; }, { capture: true });
    view.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || !this.active || !this.picking || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
      const r = view.getBoundingClientRect();
      this.pick(e.clientX - r.left, e.clientY - r.top, e.shiftKey, e.altKey);
    }, { capture: true });
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) { this.overlay.show(null, null); this.hoverOverlay.show(null, null); this.picking = false; }
    else this.render();
  }

  /** Something else changed the model's vertices (its size or turn): what is shown over it follows. */
  moved(): void { if (this.active) this.showFaces(); }

  private stamp(): number {
    const P = this.control.host.model()?.model.mesh.positions;
    if (!P || !P.length) return 0;
    return P[0] + P[P.length - 1] * 3 + P[(P.length >> 1)] * 7;
  }

  private pick(x: number, y: number, add: boolean, takeAway: boolean) {
    const m = this.control.host.model();
    if (!m) return;
    const hit = this.finder.at(this.control.host.stage, m.model.mesh, this.stamp(), x, y);
    if (!hit) return;
    const angle = Math.min(180, Math.max(0, this.num('clean-angle', 30)));
    const faces = new FaceGraph(m.model.mesh).flood(hit.face, angle);
    if (!add && !takeAway) this.picked.clear();
    for (const f of faces) { if (takeAway) this.picked.delete(f); else this.picked.add(f); }
    this.render();
  }

  private async removePicked() {
    const s = this.control.host.session();
    if (!s || !this.picked.size) return;
    const ids = [...this.picked].map((f) => s.faces.ids[f]);
    this.picking = false;
    await this.add({ op: 'remove', kind: 'selection', faces: encodeIds(ids) }, 'Removing the picked faces');
  }

  private async findSheets() {
    const m = this.control.host.model();
    if (!m) return;
    const t = this.num('clean-thickness', 0.5);
    this.control.host.progress('Finding thin sheets…', 0.3);
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    try {
      // the model as shown is in millimetres
      const { regions, more } = findSheets(m.model.mesh, t);
      this.regions = { list: regions, more, ticked: new Set(), key: `${this.stamp()}` };
      this.control.host.status(regions.length ? `${plural(regions.length, 'sheet')} thinner than ${t} mm${more ? `, and ${plural(more, 'smaller one')}` : ''}: tick those to remove.` : `No sheets thinner than ${t} mm.`);
    } finally { this.control.host.progress(null); }
    this.render();
  }

  private async removeSheets() {
    const s = this.control.host.session();
    if (!s || !this.regions?.ticked.size) return;
    const ids: number[] = [];
    for (const i of this.regions.ticked) for (const f of this.regions.list[i].faces) ids.push(s.faces.ids[f]);
    await this.add({ op: 'remove', kind: 'sheets', thickness_mm: this.num('clean-thickness', 0.5), faces: encodeIds(ids), regions: this.regions.ticked.size }, 'Removing the ticked sheets');
  }

  private showFaces() {
    const m = this.control.host.model();
    if (!m || !this.active) { this.overlay.show(null, null); return; }
    const faces: number[] = [...this.picked];
    if (this.regions) for (const i of this.regions.ticked) faces.push(...this.regions.list[i].faces);
    this.overlay.show(m.model.mesh, faces);
  }

  private hover(faces: ArrayLike<number> | null) {
    const m = this.control.host.model();
    this.hoverOverlay.show(m ? m.model.mesh : null, faces);
  }

  render(): void {
    const host = this.control.host;
    const blocked = host.blocked();
    const s = blocked ? null : host.session();
    $('clean-what').textContent = blocked ?? (s ? this.summary() : 'Open a model first.');
    for (const b of $('tab-clean').querySelectorAll<HTMLButtonElement>('button')) b.disabled = !s;
    $('clean-pick').classList.toggle('active', this.picking);
    $('clean-pick').textContent = this.picking ? 'Picking: click the model' : 'Pick faces';
    host.view.classList.toggle('picking-faces', this.active && this.picking);
    this.renderLists();
    this.renderSheets();
    $('clean-picked').textContent = this.picked.size ? `${plural(this.picked.size, 'face')} picked.` : '';
    $<HTMLButtonElement>('clean-remove-picked').disabled = !s || !this.picked.size;
    $<HTMLButtonElement>('clean-remove-sheets').disabled = !s || !this.regions?.ticked.size;
    this.showFaces();
  }

  /** The parts (Elements on Model) and the steps (Model steps on History), which show on other tabs than this. */
  renderLists(): void {
    this.renderParts();
    this.renderSteps();
  }

  private summary(): string {
    const m = this.control.host.model();
    if (!m) return '';
    const s = this.state();
    const n = m.model.mesh.triangles.length / 3;
    const steps = s?.clean.steps.length ?? 0;
    return `${plural(n, 'face')} now${steps ? `, after ${plural(steps, 'step')}` : ''}.`;
  }

  private partLabel(g: number): string {
    const s = this.control.host.session();
    const slot = slotOfPart(g);
    if (slot >= 0) {
      const a = s?.state.attachments.find((x) => x.slot === slot);
      const named = a?.model.groupNames?.[g & 1023];
      return `${a?.label ?? 'Attached'}${named ? ` / ${named}` : (g & 1023) ? ` / part ${(g & 1023) + 1}` : ''}`;
    }
    // the name the file gives it (docs/INTERCHANGE.md §3.1), else its number
    return s?.base.groupNames?.[g] || `Part ${g + 1}`;
  }

  private renderParts() {
    const list = $('clean-parts');
    const s = this.control.host.session();
    const blocked = this.control.host.blocked();
    $('elements-note').textContent = blocked ?? 'Each part of the model: untick one to leave it out. Hover over one to see it.';
    if (!s || blocked) { list.replaceChildren(); $('clean-parts-none').classList.add('hidden'); return; }
    // every part of the model and those attached, with how many faces each has as imported
    const counts = new Map<number, number>();
    const add = (groups: ArrayLike<number>, map = (g: number) => g) => { for (let f = 0; f < groups.length; f++) { const g = map(groups[f]); counts.set(g, (counts.get(g) ?? 0) + 1); } };
    add(s.base.faceGroup);
    for (const a of s.state.attachments) add(a.model.faceGroup, (g) => attachPart(a.slot, g));
    const off = new Set(s.state.clean.partsOff);
    const working = this.control.host.model()!.model;
    const rows = [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([g, n]) => {
      const box = h('input', { type: 'checkbox', checked: !off.has(g) });
      box.onchange = () => {
        const parts = new Set(s.state.clean.partsOff);
        if (box.checked) parts.delete(g); else parts.add(g);
        void this.setClean({ partsOff: [...parts].sort((a, b) => a - b), steps: s.state.clean.steps }, box.checked ? 'Putting a part back' : 'Leaving a part out');
      };
      const li = h('li', null, h('label', { class: 'check' }, box, h('span', null, this.partLabel(g), h('small', { class: 'block muted' }, plural(n, 'face')))));
      li.onmouseenter = () => {
        const faces: number[] = [];
        for (let f = 0; f < working.faceGroup.length; f++) if (working.faceGroup[f] === g) faces.push(f);
        this.hover(faces);
      };
      li.onmouseleave = () => this.hover(null);
      return li;
    });
    list.replaceChildren(...(rows.length > 1 ? rows : []));
    $('clean-parts-none').classList.toggle('hidden', rows.length > 1);
  }

  private renderSheets() {
    const list = $('clean-sheets');
    const r = this.regions;
    if (!r) { list.replaceChildren(); return; }
    list.replaceChildren(...r.list.map((region, i) => {
      const box = h('input', { type: 'checkbox', checked: r.ticked.has(i) });
      box.onchange = () => { if (box.checked) r.ticked.add(i); else r.ticked.delete(i); this.render(); };
      const area = region.area;
      const li = h('li', null, h('label', { class: 'check' }, box, h('span', null, `${KIND[region.kind]}`,
        h('small', { class: 'block muted' }, `${plural(region.faces.length, 'face')}, ${area >= 100 ? area.toFixed(0) : area.toFixed(1)} mm²${region.thickness ? `, ${region.thickness.toFixed(2)} mm thick` : ''}`))));
      li.onmouseenter = () => this.hover(region.faces);
      li.onmouseleave = () => this.hover(null);
      return li;
    }), ...(r.more ? [h('li', { class: 'muted small' }, `and ${plural(r.more, 'smaller one')}`)] : []));
  }

  private renderSteps() {
    const list = $('clean-steps');
    // while the edited model is shown, the original's steps are listed, not to be taken away
    const blocked = this.control.host.blocked();
    const s = blocked ? this.control.host.original?.()?.state ?? null : this.state();
    const steps = s?.clean.steps ?? [];
    const rows = this.control.rows;
    list.replaceChildren(...steps.map((op, i) => {
      const x = h('button', { type: 'button', title: blocked ?? 'Take this step away', 'aria-label': 'Take this step away', disabled: blocked ? true : undefined }, '×');
      x.onclick = () => {
        const kept = steps.filter((_, k) => k !== i);
        void this.setClean({ partsOff: s!.clean.partsOff, steps: kept }, 'Taking a step away');
      };
      const what = rows?.[i]?.text;
      return h('li', null, h('span', null, `${i + 1}. ${stepLabel(op)}`, h('small', null, what ?? 'done when the model was made')), x);
    }));
    $('clean-none').classList.toggle('hidden', steps.length > 0);
  }

  dispose(): void { this.overlay.dispose(); this.hoverOverlay.dispose(); this.finder.dispose(); }
}
