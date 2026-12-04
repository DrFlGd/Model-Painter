// Variants, in the Scene panel: named states of the work kept with the
// project (core/variants.ts), to switch between and compare before choosing
// which to print. "Keep as a variant" keeps the work as it is now under a
// name; each row shows a small picture, its triangles and size and when it
// was kept, and opens that state in place of the work when clicked (after
// keeping, or offering to keep, the changes made since the variant open was
// kept). Rename, Replace with the work now and Delete are on each row.
//
// Compare draws two of them (or one and the work now) either side of the
// view's divider (side-by-side.ts), from the one camera, with their numbers
// in a table under the list, the better one marked where that means
// something. A variant is kept as its files, never as a model: the one
// compared is built from them when compare starts and let go when it ends.
//
// Opening a variant is opening a project, as a step of History: Undo puts
// the work left back (kept as a variant too, or let go when asked), and
// History lists the variant opened after the steps before it.

import { sizeLengths } from './units.ts';
import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { SideBySide, SplitPair } from './side-by-side.ts';
import type { SceneFacts } from './scene-badges.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import { dialog, h } from './prepare-image.ts';
import { decorateIcons, icon } from './icons.ts';
import { overhangAngles } from '../core/orient.ts';
import { printer } from './printer.ts';
import { heat } from './print-tab.ts';
import { edgeIndex } from './display-math.ts';
import { WIRE_MATERIAL, WIREFRAME_LIMIT } from './display-aids.ts';
import { BlobPool, cleanName, compareRows, defaultName, meshNumbers, uniqueName, variantBytes, type ProjectVariant, type ProjectVariants, type VariantNumbers } from '../core/variants.ts';
import './variants.css';

/** A variant's model, built to draw beside the work: what shows of it, its mesh at print size, and how to let it go. */
export interface VariantModel { object: THREE.Object3D; mesh: IndexedMesh; dispose(): void }

export interface VariantsHost {
  stage: Stage;
  sideBySide(): SideBySide | null;
  /** the Model section's facts of the work shown (null: no model open) */
  facts(): SceneFacts | null;
  /** the mesh of the model shown, at print size */
  mesh(): IndexedMesh | null;
  /** the pieces it was cut into (0: not cut) */
  pieces(): number;
  /** a key that changes whenever the work's numbers may have */
  key(): string;
  /** why nothing can be kept or opened just now ('' when it can): a job running, a stroke */
  busy(): string;
  /** the work as it is now, as a project's files (with a small picture) */
  files(): Promise<Map<string, Uint8Array>>;
  /** puts a variant's files (`id`) in place of the work, as opening a project does (the view kept), as a step of History; whether it did */
  open(files: Map<string, Uint8Array>, name: string, id: string): Promise<boolean>;
  /** builds the model a variant shows, to draw beside the work */
  build(files: Map<string, Uint8Array>): Promise<VariantModel | null>;
  /** how many changes the work has had */
  edits(): number;
  /** the project changed (a variant kept, renamed, taken away): saved with it */
  edited(): void;
  /** the last step made on the work, in words ('' when none) */
  lastStep(): string;
  /** Wireframe and Overhangs under the view */
  aids(): { wireframe: boolean; overhangs: boolean };
  /** comparing began: what else holds the view (handles, Lay flat) is put down first */
  comparing?(): void;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const NOW = 'now';
const when = (at: number) => {
  const d = new Date(at), today = new Date();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === today.toDateString() ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
};
const mb = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
const newId = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The numbers of a mesh shown, as a variant keeps them. */
export function numbersOf(f: SceneFacts, mesh: IndexedMesh, pieces: number): VariantNumbers {
  const closed = !!f.closed && !f.closed.open && !f.closed.overused;
  const limit = printer().overhang;
  const m = meshNumbers(mesh, overhangAngles(mesh), limit, closed);
  return { triangles: f.triangles, size: [...f.size], parts: f.parts, pieces, closed: f.closed, walls: f.walls, overhang: m.overhang, volume: m.volume, edited: f.edited };
}

/** A variant drawn beside the work: its model, and the wireframe and overhangs drawn over it. */
interface Drawn { model: VariantModel; aids: THREE.Object3D[]; aidsFor: string }

export class VariantsPanel {
  private list: ProjectVariant[] = [];
  private current: string | null = null;
  /** the work's changes when the variant open was kept or opened (−1: changed since, as saved) */
  private keptAt = 0;
  private pool = new BlobPool();
  private thumbs = new Map<Uint8Array, string>();
  private working = false;
  /** the numbers of the work now, by its key */
  private nowNumbers: { key: string; numbers: VariantNumbers | null } | null = null;
  /** compare: the two sides ('now' or a variant's id) and the variants built for it */
  private cmp: { a: string; b: string; drawn: Map<string, Drawn>; key: string } | null = null;
  private building = 0;
  /** whether a model was open and the variant open changed, as the list last showed */
  private shownState = '';

  constructor(private host: VariantsHost) {
    $('variant-keep').addEventListener('click', () => void this.keep());
    $('variant-compare').addEventListener('click', () => void (this.cmp ? this.endCompare() : this.compare()));
    $('variant-compare-end').addEventListener('click', () => this.endCompare());
    for (const id of ['variant-left', 'variant-right']) $(id).addEventListener('change', () => void this.pick());
    this.render();
  }

  /** Comparing now. */
  get comparing(): boolean { return !!this.cmp; }
  /** The variants' names, oldest first (for tests and the smoke). */
  get names(): string[] { return this.list.map((v) => v.name); }
  /** The id of the variant open, or null. */
  get open(): string | null { return this.current; }
  /** The work changed since the variant open was kept or opened. */
  get changed(): boolean { return !!this.current && this.host.edits() !== this.keptAt; }

  // ---------- with the project ----------

  /** The variants a project opened keeps (null: none, for a model opened from its file). */
  load(v: ProjectVariants | null): void {
    this.endCompare();
    for (const url of this.thumbs.values()) URL.revokeObjectURL(url);
    this.thumbs.clear();
    this.pool = new BlobPool();
    this.list = (v?.list ?? []).map((x) => ({ ...x, files: new Map([...x.files].map(([k, b]) => [k, this.pool.intern(b)])) }));
    this.current = v?.current && this.list.some((x) => x.id === v.current) ? v.current : null;
    this.keptAt = v?.changed ? -1 : this.host.edits();
    this.render();
  }

  /** What the project file keeps of them (undefined: none kept). */
  forProject(): ProjectVariants | undefined {
    if (!this.list.length) return undefined;
    return { current: this.current, ...(this.changed ? { changed: true } : {}), list: this.list.slice() };
  }

  // ---------- keeping ----------

  /** Keeps the work as it is now as a new variant, named in a dialog. */
  async keep(): Promise<void> {
    if (!this.ready()) return;
    const name = await this.askName('Keep as a variant', defaultName(this.list.map((v) => v.name), this.host.lastStep()), 'Keep', 'The work as it is now (the model, its steps, the paint and the settings) is kept under this name, to come back to or compare with.');
    if (!name) return;
    await this.keepAs(uniqueName(name, this.list.map((v) => v.name)));
  }

  /** Keeps the work now under `name` (no dialog); the new variant's id, or null. */
  async keepAs(name: string): Promise<string | null> {
    const taken = await this.take(`Keeping ${name}…`);
    if (!taken) return null;
    const v: ProjectVariant = { id: newId(), name, kept: Date.now(), ...taken };
    this.list.push(v);
    this.opened(v.id);
    this.host.status(`Kept as a variant: ${name} (${this.costText()}). Click it under Variants to come back to it.`);
    return v.id;
  }

  /** Replaces a variant with the work as it is now (asking first when it is not the one open). */
  async replace(id: string): Promise<void> {
    const v = this.find(id);
    if (!v || !this.ready()) return;
    if (id !== this.current && !(await this.confirm('variant-replace', `Replace ${v.name}?`, `${v.name} is kept as the work is now instead, and what it kept before is let go.`, 'Replace'))) return;
    const taken = await this.take(`Keeping ${v.name}…`);
    if (!taken) return;
    Object.assign(v, { kept: Date.now(), ...taken });
    this.retain();
    this.opened(id);
    this.host.status(`${v.name} is now the work as it is.`);
  }

  async rename(id: string): Promise<void> {
    const v = this.find(id);
    if (!v) return;
    const name = await this.askName('Rename the variant', v.name, 'Rename', '');
    if (!name || name === v.name) return;
    v.name = uniqueName(name, this.list.filter((x) => x !== v).map((x) => x.name));
    this.touch();
    this.render();
    this.refreshPair();
    this.host.status(`Renamed to ${v.name}.`);
  }

  async remove(id: string): Promise<void> {
    const v = this.find(id);
    if (!v) return;
    if (!(await this.confirm('variant-delete', `Delete ${v.name}?`, `The state kept as ${v.name} is taken out of the project. The work open is not changed${id === this.current ? ', and it stays as it is' : ''}.`, 'Delete', true))) return;
    if (this.cmp && (this.cmp.a === id || this.cmp.b === id)) this.endCompare();
    this.list = this.list.filter((x) => x !== v);
    const wasOpen = id === this.current;
    if (wasOpen) this.current = null;
    this.retain();
    this.touch();
    this.render();
    this.host.status(`Deleted the variant ${v.name}.`);
  }

  // ---------- switching ----------

  /** Opens a variant in place of the work, after keeping (or offering to keep) the changes made since the one open was kept. */
  async switchTo(id: string): Promise<boolean> {
    const v = this.find(id);
    if (!v || !this.ready()) return false;
    if (id === this.current && !this.changed) { this.host.status(`${v.name} is open.`); return false; }
    /** the work left is kept as a variant (not let go) */
    let kept = true;
    if (id === this.current) {
      if (!(await this.confirm('variant-revert', `Go back to ${v.name} as it was kept?`, `The changes made since ${v.name} was kept are let go. To keep them in it instead, use Replace on its row.`, 'Go back'))) return false;
      kept = false;
    } else if (this.changed || !this.current) {
      const was = this.find(this.current ?? '');
      const choice = await this.choose(v, was);
      if (!choice) { this.host.status(`${v.name} not opened: the work stays as it is.`); return false; }
      kept = choice !== 'leave';
      if (choice === 'update' && was) { await this.replace(was.id); if (this.changed) return false; }
      if (choice === 'new' && !(await this.keepAs(uniqueName(defaultName(this.list.map((x) => x.name), this.host.lastStep()), this.list.map((x) => x.name))))) return false;
    }
    this.endCompare();
    this.working = true;
    try {
      if (!(await this.host.open(v.files, v.name, v.id))) return false;
    } finally { this.working = false; }
    this.opened(id);
    this.host.status(`${v.name} is open. Undo goes back to the work you left${kept ? ', which is kept under Variants too' : ''}.`);
    return true;
  }

  // ---------- compare ----------

  /** Starts comparing: the work now (or the variant open) against the newest other variant, unless sides are given. */
  async compare(a?: string, b?: string): Promise<void> {
    if (!this.host.facts()) return;
    if (!this.list.length) { this.host.status('Keep a variant first: Keep as a variant keeps the work as it is, to compare with what you do next.'); return; }
    const others = this.list.filter((v) => v.id !== this.current || this.changed);
    a ??= NOW;
    b ??= (others.at(-1) ?? this.list.at(-1)!).id;
    this.host.comparing?.();
    this.cmp = { a, b, drawn: new Map(), key: '' };
    $('variant-compare-panel').classList.remove('hidden');
    this.renderPicks();
    await this.draw();
  }

  /** Compares other sides (the two lists under the table changed). */
  private async pick() {
    if (!this.cmp) return;
    this.cmp.a = $<HTMLSelectElement>('variant-left').value;
    this.cmp.b = $<HTMLSelectElement>('variant-right').value;
    await this.draw();
  }

  /** Ends comparing: the view whole again, the variants built for it let go. */
  endCompare(): void {
    const c = this.cmp;
    if (!c) return;
    this.cmp = null;
    this.building++;
    this.host.sideBySide()?.setPair(null);
    for (const d of c.drawn.values()) this.drop(d);
    $('variant-compare-panel').classList.add('hidden');
    this.renderButtons();
    this.host.stage.render();
  }

  /** The variants of the sides built (and those no longer compared let go), the split set, the table drawn. */
  private async draw() {
    const c = this.cmp;
    if (!c) return;
    const run = ++this.building;
    const want = new Set([c.a, c.b].filter((s) => s !== NOW));
    for (const [id, d] of [...c.drawn]) if (!want.has(id)) { this.drop(d); c.drawn.delete(id); }
    this.renderTable();
    this.renderButtons();
    for (const id of want) {
      if (c.drawn.has(id)) continue;
      const v = this.find(id);
      if (!v) continue;
      this.host.progress(`Building ${v.name} to compare…`, 0.2);
      let model: VariantModel | null = null;
      try { model = await this.host.build(v.files); } catch (e) { this.host.status(`${v.name} couldn't be built to compare: ${e instanceof Error ? e.message : String(e)}`); }
      this.host.progress(null);
      if (run !== this.building || this.cmp !== c) { model?.dispose(); return; }
      if (!model) { this.endCompare(); return; }
      model.object.visible = false;
      this.host.stage.content.add(model.object);
      c.drawn.set(id, { model, aids: [], aidsFor: '' });
    }
    this.refreshPair();
    this.refresh();
    const [l, r] = this.sideNames();
    this.host.status(`Comparing ${l} (left) with ${r} (right): drag the divider to wipe between them. Their numbers are under Variants.`);
  }

  private sideName(side: string): string {
    if (side === NOW) return this.current && !this.changed ? `${this.find(this.current)!.name} (open)` : 'The work now';
    return this.find(side)?.name ?? '';
  }
  private sideNames(): [string, string] { return this.cmp ? [this.sideName(this.cmp.a), this.sideName(this.cmp.b)] : ['', '']; }

  /** The split, set again (its names changed, or what it draws). */
  private refreshPair() {
    const c = this.cmp;
    if (!c) return;
    const stage = this.host.stage;
    const ours = new Set<THREE.Object3D>();
    for (const d of c.drawn.values()) { ours.add(d.model.object); for (const a of d.aids) ours.add(a); }
    let saved = new Map<THREE.Object3D, boolean>();
    const show = (side: string) => {
      const d = side === NOW ? null : c.drawn.get(side);
      for (const o of stage.content.children) o.visible = d ? o === d.model.object : (saved.get(o) ?? o.visible) && !ours.has(o);
      for (const o of stage.extras.children) o.visible = d ? d.aids.includes(o) : (saved.get(o) ?? o.visible) && !ours.has(o);
    };
    const pair: SplitPair = {
      names: this.sideNames(),
      draw: {
        left: () => {
          saved = new Map();
          for (const o of [...stage.content.children, ...stage.extras.children]) saved.set(o, o.visible);
          show(c.a);
        },
        right: () => show(c.b),
        restore: () => { for (const [o, v] of saved) o.visible = v; },
      },
    };
    this.host.sideBySide()?.setPair(pair);
    stage.render();
  }

  /** Each frame: the table again when the work changed, the wireframe and overhangs over the variants as they are under the view. Cheap. */
  refresh(): void {
    // the list again when a model opens or closes, or the work changes since the variant open was kept
    const state = `${!!this.host.facts()}:${this.changed}`;
    if (state !== this.shownState) this.render();
    const c = this.cmp;
    if (!c) return;
    const key = `${this.host.key()}:${printer().overhang}`;
    if (key !== c.key) { c.key = key; this.renderTable(); }
    const aids = this.host.aids();
    const limit = printer().overhang;
    const want = `${aids.wireframe}:${aids.overhangs}:${limit}`;
    for (const d of c.drawn.values()) {
      if (d.aidsFor === want) continue;
      for (const a of d.aids) { this.host.stage.extras.remove(a); disposeObject(a); }
      d.aids = [];
      d.aidsFor = want;
      const mesh = d.model.mesh;
      if (aids.wireframe && mesh.triangles.length / 3 <= WIREFRAME_LIMIT) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
        g.setIndex(new THREE.BufferAttribute(edgeIndex(mesh.triangles), 1));
        const wire = new THREE.LineSegments(g, WIRE_MATERIAL());
        wire.renderOrder = 2;
        wire.frustumCulled = false;
        d.aids.push(wire);
      }
      if (aids.overhangs) d.aids.push(overhangObject(mesh, limit));
      for (const a of d.aids) { a.visible = false; this.host.stage.extras.add(a); }
      this.refreshPair();
    }
  }

  private drop(d: Drawn) {
    this.host.stage.content.remove(d.model.object);
    for (const a of d.aids) { this.host.stage.extras.remove(a); disposeObject(a); }
    d.model.dispose();
  }

  // ---------- drawing the panel ----------

  /** The list, its buttons and (comparing) the table, as they are now. */
  render(): void {
    const ul = $('variants');
    const has = !!this.host.facts();
    this.shownState = `${has}:${this.changed}`;
    ul.replaceChildren(...this.list.map((v) => this.row(v)));
    $('variants-count').textContent = this.list.length ? String(this.list.length) : '';
    const none = $('variants-none');
    none.classList.toggle('hidden', this.list.length > 0);
    none.textContent = has ? 'Keep the work as it is now, then try another way (simplify it, hollow it, cut it): each kept state can be opened again or compared side by side.' : 'Open a model first.';
    $('variants-info').textContent = this.list.length ? `${this.list.length === 1 ? 'One variant' : `${this.list.length} variants`}, ${this.costText()} kept with the project.` : '';
    if (this.cmp) { this.renderPicks(); this.renderTable(); }
    this.renderButtons();
  }

  private row(v: ProjectVariant): HTMLLIElement {
    const open = v.id === this.current;
    const changed = open && this.changed;
    const n = v.numbers;
    const size = sizeLengths(n.size, 0);
    const thumb = this.thumb(v);
    const main = h('button', {
      type: 'button', class: 'variant-open', 'data-variant': v.id, 'aria-current': open ? 'true' : 'false',
      title: open ? (changed ? `${v.name} is open, with changes since it was kept` : `${v.name} is open`) : `Open ${v.name} in place of the work`,
      onclick: () => void this.switchTo(v.id),
    },
    thumb ? h('img', { class: 'variant-thumb', src: thumb, alt: '', width: '40', height: '40' }) : h('span', { class: 'variant-thumb blank' }),
    h('span', { class: 'variant-text' },
      h('span', { class: 'variant-name' }, h('span', { class: 'variant-label', title: v.name }, v.name), open ? h('span', { class: `variant-tag ${changed ? 'changed' : ''}` }, changed ? 'Open, changed' : 'Open') : null),
      h('span', { class: 'variant-meta' }, `${n.triangles.toLocaleString('en-GB')} triangles · ${size}`),
      h('span', { class: 'variant-meta' }, `${n.pieces ? `${n.pieces} pieces · ` : ''}${n.edited ? 'Watertight edit · ' : ''}Kept ${when(v.kept)}`)));
    const act = (name: Parameters<typeof icon>[0], label: string, title: string, run: () => void, cls = '') =>
      h('button', { type: 'button', class: `icon ${cls}`.trim(), 'aria-label': `${label} ${v.name}`, title, 'data-act': name, onclick: run }, icon(name, 16));
    const li = h('li', { class: `${open ? 'current' : ''}`, 'data-variant': v.id },
      main,
      h('span', { class: 'variant-acts' },
        act('rename', 'Rename', 'Rename (F2)', () => void this.rename(v.id)),
        act('save', 'Replace', open ? 'Keep the changes in this variant' : 'Replace with the work as it is now', () => void this.replace(v.id)),
        act('remove', 'Delete', 'Delete this variant (Delete)', () => void this.remove(v.id), 'danger')));
    li.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement) !== main) return;
      if (e.key === 'F2') { e.preventDefault(); void this.rename(v.id); }
      else if (e.key === 'Delete') { e.preventDefault(); void this.remove(v.id); }
    });
    return li;
  }

  private renderButtons() {
    const has = !!this.host.facts();
    const keep = $<HTMLButtonElement>('variant-keep');
    keep.disabled = !has || this.working;
    const cmp = $<HTMLButtonElement>('variant-compare');
    cmp.disabled = !has || !this.list.length;
    cmp.classList.toggle('active', !!this.cmp);
    cmp.setAttribute('aria-pressed', String(!!this.cmp));
    cmp.title = !has ? 'Open a model first' : !this.list.length ? 'Keep a variant first, to compare with' : this.cmp ? 'End the compare' : 'Compare two variants side by side, with their numbers';
    decorateIcons($('scene-variants'));
  }

  /** The two lists of what is compared: the work now and each variant. */
  private renderPicks() {
    const c = this.cmp;
    if (!c) return;
    const options = (sel: string) => [h('option', { value: NOW, selected: sel === NOW }, this.sideName(NOW)), ...this.list.map((v) => h('option', { value: v.id, selected: sel === v.id }, v.name))];
    $('variant-left').replaceChildren(...options(c.a));
    $('variant-right').replaceChildren(...options(c.b));
  }

  /** The numbers of both sides, a line each, the better one marked. */
  private renderTable() {
    const c = this.cmp;
    if (!c) return;
    const [a, b] = [this.numbers(c.a), this.numbers(c.b)];
    const table = $('variant-table');
    const [l, r] = this.sideNames();
    if (!a || !b) { table.replaceChildren(); return; }
    const rows = compareRows(a, b);
    const cell = (text: string, side: 'a' | 'b', row: (typeof rows)[number]) => h('td', {
      class: `${row.differs ? 'differs' : ''} ${row.better === side ? 'better' : ''}`.trim(),
      title: row.better === side ? `Better: ${row.why}` : null,
    }, row.better === side ? icon('check', 14) : null, text);
    table.replaceChildren(
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('span', { class: 'variant-sr' }, 'Number')), h('th', { scope: 'col', title: l }, h('span', { class: 'variant-side' }, l)), h('th', { scope: 'col', title: r }, h('span', { class: 'variant-side' }, r)))),
      h('tbody', null, ...rows.map((row) => h('tr', { 'data-row': row.key }, h('th', { scope: 'row' }, row.label), cell(row.a, 'a', row), cell(row.b, 'b', row)))));
    const better = rows.filter((x) => x.better);
    $('variant-compare-note').textContent = !rows.some((x) => x.differs) ? 'The two are the same in every number.'
      : better.length ? `Marked: the better of the two for printing, where one is. Fewer triangles is neither: it is less detail and a smaller file.` : 'Neither is better in the numbers that say so; they differ in the ones marked bold.';
  }

  private numbers(side: string): VariantNumbers | null {
    if (side !== NOW) return this.find(side)?.numbers ?? null;
    const key = `${this.host.key()}:${printer().overhang}`;
    if (this.nowNumbers?.key !== key) {
      const f = this.host.facts(), mesh = this.host.mesh();
      this.nowNumbers = { key, numbers: f && mesh ? numbersOf(f, mesh, this.host.pieces()) : null };
    }
    return this.nowNumbers.numbers;
  }

  // ---------- helpers ----------

  private find(id: string): ProjectVariant | undefined { return this.list.find((v) => v.id === id); }

  private ready(): boolean {
    if (!this.host.facts()) { this.host.status('Open a model first.'); return false; }
    const busy = this.working ? 'a variant is being kept or opened' : this.host.busy();
    if (busy) { this.host.status(`Wait a moment: ${busy}.`); return false; }
    return true;
  }

  /** The work now: its files (pooled with the variants') and its numbers. */
  private async take(what: string): Promise<{ files: Map<string, Uint8Array>; numbers: VariantNumbers } | null> {
    const f = this.host.facts(), mesh = this.host.mesh();
    if (!f || !mesh) return null;
    this.working = true;
    this.renderButtons();
    this.host.progress(what, 0.3);
    try {
      const numbers = numbersOf(f, mesh, this.host.pieces());
      const files = await this.host.files();
      for (const [k, b] of files) files.set(k, this.pool.intern(b));
      return { files, numbers };
    } catch (e) {
      this.host.status(`It couldn't be kept: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      this.working = false;
      this.host.progress(null);
    }
  }

  /**
   * The variant open is `id` (null: none) again, as it was before (or after)
   * opening it, which History undid or did again; `changed`: the work had
   * changed since it was kept.
   */
  markOpen(id: string | null, changed: boolean): void {
    this.current = id && this.list.some((x) => x.id === id) ? id : null;
    this.keptAt = changed ? -1 : this.host.edits();
    this.render();
    if (this.cmp) { this.renderPicks(); this.refreshPair(); this.renderTable(); }
  }

  /** `id` is the variant open now, as the work is (after keeping or opening it). */
  private opened(id: string) {
    this.current = id;
    this.host.edited();
    this.keptAt = this.host.edits();
    this.render();
    if (this.cmp) { this.renderPicks(); this.refreshPair(); this.renderTable(); }
  }

  /** The project changed (a variant renamed or taken away), not the work: the variant open is no more changed than it was. */
  private touch() {
    const was = this.changed;
    this.host.edited();
    if (!was) this.keptAt = this.host.edits();
  }

  /** Lets go of the bytes no variant keeps now. */
  private retain() {
    const keep = new Set<Uint8Array>();
    for (const v of this.list) for (const b of v.files.values()) keep.add(b);
    this.pool.retain(keep);
    for (const [b, url] of [...this.thumbs]) if (!keep.has(b)) { URL.revokeObjectURL(url); this.thumbs.delete(b); }
  }

  private costText(): string { return mb(variantBytes(this.list)); }

  private thumb(v: ProjectVariant): string | null {
    const png = v.files.get('thumbnail.png');
    if (!png?.length) return null;
    let url = this.thumbs.get(png);
    if (!url) { url = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' })); this.thumbs.set(png, url); }
    return url;
  }

  /** The name box: resolves with the name typed, or null when cancelled. */
  private askName(title: string, value: string, yes: string, note: string): Promise<string | null> {
    return new Promise((resolve) => {
      let answer: string | null = null;
      const d = dialog(title, false, () => resolve(answer));
      d.element.id = 'variant-name-dialog';
      const input = h('input', { type: 'text', id: 'variant-name', value, maxlength: '60', autocomplete: 'off', spellcheck: 'false' });
      const ok = h('button', { type: 'button', id: 'variant-name-ok', class: 'primary' }, yes);
      const done = () => { const n = cleanName(input.value); if (!n) { input.focus(); return; } answer = n; d.close(); };
      ok.onclick = done;
      input.addEventListener('input', () => { ok.disabled = !cleanName(input.value); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
      d.body.append(h('label', { class: 'field stack variant-name-field' }, h('span', null, 'Name'), input), ...(note ? [h('p', { class: 'small muted' }, note)] : []));
      d.footer.append(h('button', { type: 'button', id: 'variant-name-no', onclick: () => d.close() }, 'Cancel'), ok);
      input.focus();
      input.select();
    });
  }

  private confirm(id: string, title: string, text: string, yes: string, danger = false): Promise<boolean> {
    return new Promise((resolve) => {
      let answer = false;
      const d = dialog(title, false, () => resolve(answer));
      d.element.id = id;
      d.body.append(h('p', null, text));
      d.footer.append(
        h('button', { type: 'button', id: `${id}-no`, onclick: () => d.close() }, 'Cancel'),
        h('button', { type: 'button', id: `${id}-yes`, class: danger ? 'danger' : 'primary', onclick: () => { answer = true; d.close(); } }, yes));
    });
  }

  /** What to do with the changes since the variant open was kept, before opening `to`. */
  private choose(to: ProjectVariant, was: ProjectVariant | undefined): Promise<'update' | 'new' | 'leave' | null> {
    return new Promise((resolve) => {
      let answer: 'update' | 'new' | 'leave' | null = null;
      const d = dialog(was ? `Keep the changes to ${was.name}?` : 'Keep the work as a variant?', false, () => resolve(answer));
      d.element.id = 'variant-unsaved';
      d.body.append(h('p', null, was
        ? `You changed the work since ${was.name} was kept. ${to.name} opens in its place: keep the changes in ${was.name}, keep them as a new variant, or let them go.`
        : `The work open isn't kept as a variant. ${to.name} opens in its place: keep the work as a variant first, or let it go.`));
      const b = (id: string, text: string, a: typeof answer, cls = '') => h('button', { type: 'button', id: `variant-unsaved-${id}`, class: cls || null, onclick: () => { answer = a; d.close(); } }, text);
      d.footer.append(
        b('no', 'Cancel', null),
        b('leave', 'Let them go', 'leave', 'danger'),
        ...(was ? [b('new', 'Keep as new', 'new'), b('update', 'Keep them', 'update', 'primary')] : [b('new', 'Keep as a variant', 'new', 'primary')]));
      d.footer.classList.add('variant-unsaved-foot');
    });
  }
}

/** The overhangs of a mesh as Overhangs under the view draws them (display-aids.ts): each face leaning out, green to red. */
function overhangObject(mesh: IndexedMesh, limit: number): THREE.Mesh {
  const angles = overhangAngles(mesh);
  const P = mesh.positions, T = mesh.triangles;
  let n = 0;
  for (let f = 0; f < angles.length; f++) if (angles[f] > 0) n++;
  const pos = new Float32Array(n * 9), col = new Float32Array(n * 9);
  let at = 0;
  for (let f = 0; f < angles.length; f++) {
    if (!(angles[f] > 0)) continue;
    const c = heat(angles[f], limit);
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k] * 3;
      pos[at] = P[v]; pos[at + 1] = P[v + 1]; pos[at + 2] = P[v + 2];
      col[at] = c[0]; col[at + 1] = c[1]; col[at + 2] = c[2];
      at += 3;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }));
}

function disposeObject(o: THREE.Object3D) {
  const m = o as THREE.Mesh;
  m.geometry?.dispose();
  const mat = m.material as THREE.Material | THREE.Material[] | undefined;
  if (Array.isArray(mat)) for (const x of mat) x.dispose(); else mat?.dispose();
}
