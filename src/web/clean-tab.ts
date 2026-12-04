// The surface repairs on Repair (Dark STL's Clean tab, core/clean): parts left out,
// renamed and merged (the Scene list on the right, scene-parts.ts),
// parts hidden inside others, faces hidden deep inside, thin sheets (listed
// biggest first, shown when hovered, removed when ticked), and repairs: small
// holes filled, duplicate faces dropped, vertices welded, flipped faces
// turned. Faces selected on the model are removed or made a part under Select
// on Model (select-tool.ts). Each is a step in a list done in order on the
// model as imported and posed, so any step can be taken away; its row says
// what it did (the list is under Model steps on History). The paint stays on
// the faces that remain.

import { h } from './prepare-image.ts';
import { icon, type IconName } from './icons.ts';
import { FaceOverlay } from './face-overlay.ts';
import type { SourceControl } from './source.ts';
import { checkOp, encodeIds, stepLabel, type CleanOp, type CleanState } from '../core/clean/steps.ts';
import { findSheets, type Region } from '../core/clean/finders.ts';
import { PartsList } from './scene-parts.ts';
import type { SourceState } from '../core/working.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const KIND: Record<Region['kind'], string> = { open: 'Open sheet', 'two-sided': 'Two-sided sheet', thin: 'Thin layer' };

/** Adds a step to the original's list (made as the print is sized now), makes the model again and says what it did: true when it was. */
export async function addStep(control: SourceControl, op: CleanOp, what: string): Promise<boolean> {
  const s = control.host.session()?.state, m = control.host.model();
  if (!s || !m) return false;
  const step = checkOp({ ...op, scale: m.scale });
  const clean: CleanState = { partsOff: s.clean.partsOff.slice(), steps: [...s.clean.steps, step] };
  if (!(await control.commit({ ...s, clean }, what))) return false;
  const row = control.rows?.at(-1);
  control.host.status(row ? `${stepLabel(step)}: ${row.text}.` : `${stepLabel(step)}.`);
  return true;
}

/** The icon of a repair step in History's timeline. */
export function stepIcon(op: CleanOp): IconName {
  if (op.op === 'remove') return op.kind === 'hidden_parts' || op.kind === 'hidden_faces' ? 'hidden' : op.kind === 'sheets' ? 'sheet' : 'remove';
  if (op.op === 'move') return ({ move: 'move', turn: 'rotate', size: 'resize', drop: 'dropToBed' } as const)[op.how ?? 'move'];
  return ({ fill_holes: 'holes', dedupe: 'duplicates', weld: 'weld', fix_normals: 'normals', part: 'part', keep: 'keepOnly', rename: 'rename', merge: 'merge' } as Record<string, IconName>)[op.op] ?? 'repair';
}

export class CleanTab {
  private control: SourceControl;
  private active = false;
  private overlay: FaceOverlay;
  private hoverOverlay: FaceOverlay;
  private regions: { list: Region[]; more: number; ticked: Set<number>; key: string } | null = null;
  /** after the parts are listed again: how many (the Scene panel's count) */
  onParts: ((count: number) => void) | null = null;
  /** the parts in Scene: selected, renamed, merged, left out (scene-parts.ts) */
  readonly parts: PartsList;

  constructor(control: SourceControl) {
    this.control = control;
    const host = control.host;
    this.overlay = new FaceOverlay(host.stage, 0xff5a36);
    this.hoverOverlay = new FaceOverlay(host.stage, 0x2f8cff);
    this.parts = new PartsList(control, {
      hover: (faces) => this.hover(faces),
      add: (op, what) => addStep(control, op, what),
      setClean: (clean, what) => this.setClean(clean, what),
      listed: (n) => this.onParts?.(n),
    });
    control.onChange(() => { this.regions = null; this.render(); });
    this.wire();
  }

  private num(id: string, fallback: number): number {
    const v = Number($<HTMLInputElement>(id).value);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  }

  private state(): SourceState | null { return this.control.host.session()?.state ?? null; }

  /** Adds a step (made as the print is sized now) and makes the model again. */
  private async add(op: CleanOp, what: string) { await addStep(this.control, op, what); }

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
    $('clean-fill').onclick = () => void this.add({ op: 'fill_holes', size_mm: this.num('clean-hole', 5) }, 'Filling holes');
    $('clean-dedupe').onclick = () => void this.add({ op: 'dedupe' }, 'Dropping duplicate faces');
    $('clean-fix').onclick = () => void this.add({ op: 'fix_normals' }, 'Turning flipped faces');
    $('clean-weld-run').onclick = () => void this.add({ op: 'weld', distance_mm: this.num('clean-weld', 0.01) }, 'Welding vertices');
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) { this.overlay.show(null, null); this.hoverOverlay.show(null, null); }
    else this.render();
  }

  /** Something else changed the model's vertices (its size or turn): what is shown over it follows. */
  moved(): void { if (this.active) this.showFaces(); this.parts.moved(); }

  private stamp(): number {
    const P = this.control.host.model()?.model.mesh.positions;
    if (!P || !P.length) return 0;
    return P[0] + P[P.length - 1] * 3 + P[(P.length >> 1)] * 7;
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
    const faces: number[] = [];
    if (this.regions) for (const i of this.regions.ticked) for (const f of this.regions.list[i].faces) faces.push(f);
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
    this.renderLists();
    this.renderSheets();
    $<HTMLButtonElement>('clean-remove-sheets').disabled = !s || !this.regions?.ticked.size;
    this.showFaces();
  }

  /** The parts (Scene, on the right) and the steps (Model steps, under History there), which show elsewhere than this tab. */
  renderLists(): void {
    this.parts.render();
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
      const x = h('button', { type: 'button', title: blocked ?? 'Take this step away', 'aria-label': 'Take this step away', disabled: blocked ? true : undefined }, icon('close', 14));
      x.onclick = () => {
        const kept = steps.filter((_, k) => k !== i);
        // a part made by the step goes with it, left out or not
        const gone = op.op === 'part' && !kept.some((k) => k.op === 'part' && k.group === op.group);
        void this.setClean({ partsOff: gone ? s!.clean.partsOff.filter((g) => g !== op.group) : s!.clean.partsOff, steps: kept }, 'Taking a step away');
      };
      const what = rows?.[i]?.text;
      return h('li', { 'data-op': op.op },
        h('span', { class: 'step-label' }, `${i + 1}. ${stepLabel(op)}`, h('small', null, what ?? 'done when the model was made')),
        x, h('span', { class: 'step-icon', 'aria-hidden': 'true' }, icon(stepIcon(op), 16)));
    }));
    $('clean-none').classList.toggle('hidden', steps.length > 0);
  }

  dispose(): void { this.overlay.dispose(); this.hoverOverlay.dispose(); this.parts.dispose(); }
}
