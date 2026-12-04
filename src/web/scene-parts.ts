// The parts in Scene, on the right: a row a part (the model's own, those of
// models attached, and those made under Select), each with its icon, name,
// faces and an eye that hides it in the view (a view state: select-tool.ts
// keeps it; the model keeps the part). Rows are selected as in a file list
// (a click; Ctrl or Cmd adds or takes one away; Shift a range; Escape or a
// click on empty space clears them) and the parts selected are tinted on the
// model in the selection's blue. The list is one tab stop: arrows move,
// Space selects, F2 renames, Delete leaves out (or puts back). A small bar
// over it: Rename (also a double-click on a name), Merge, Select its faces
// (Select turned on with them), Leave out (or Put back), and how many are
// selected. Renames
// and merges are clean-up steps (core/clean/steps.ts), listed under History
// and taken away there, kept by projects, recorded by recipes. Like leaving
// a part out, they change the original only: with the edited model shown they refuse,
// and the note says why. Under them, Move, Turn and Size put handles on the
// parts selected in the view, and Drop puts them on the bed
// (part-handles.ts); each is a `move` step, made here.

import { h } from './prepare-image.ts';
import { openContextMenu } from './context-menu.ts';
import { icon } from './icons.ts';
import { FaceOverlay } from './face-overlay.ts';
import type { SourceControl, SourceSession } from './source.ts';
import { cleanName, idCount, listed, madeParts, partNames, partsPlan, PART_NAME_MAX, type CleanOp, type CleanState } from '../core/clean/steps.ts';
import { attachPart, slotOfPart } from '../core/pose/attach.ts';
import { boxOf, planPartStep, type OpenPart, type PartStep, type RecipePart, type RecipeStep } from '../core/recipe.ts';
import { absoluteMove, middleOf, partsBox, relativeMove, shiftOf, translation, viewToModel } from '../core/part-move.ts';
import type { MoveHow } from '../core/clean/steps.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const NOTE = 'Each part of the model, with the parts made under Select. Click to select (Ctrl adds, Shift takes a range), double-click a name to rename it; the eye hides one in the view or shows it again.';

export interface PartsHost {
  /** shows these faces of the model shown as hovered (null: none) */
  hover(faces: ArrayLike<number> | null): void;
  /** adds a clean-up step and makes the model again; true when it was */
  add(op: CleanOp, what: string): Promise<boolean>;
  /** sets the parts left out and the steps, and makes the model again */
  setClean(clean: CleanState, what: string): Promise<void>;
  /** the parts were listed again: how many */
  listed(count: number): void;
}

/** A row of the list. */
interface Row {
  group: number;
  name: string;
  /** one of the model's own parts, as imported */
  own: boolean;
  /** a part of a model attached */
  attached: boolean;
  /** it has a name of its own (from its file, or given by a step) */
  named: boolean;
  /** the parts in it (itself first; others when they were merged into it) */
  members: number[];
  off: boolean;
}

export class PartsList {
  private control: SourceControl;
  private host: PartsHost;
  /** the parts selected, in the order they were */
  private picked: number[] = [];
  private anchor: number | null = null;
  /** the row the keys are on */
  private focus: number | null = null;
  private editing: { group: number; value: string } | null = null;
  private rows: Row[] = [];
  private session: SourceSession | null = null;
  private blocked: string | null = null;
  private rowMarkup: string | null = null;
  private rowModel: object | null = null;
  /** the parts selected, shown on the model */
  private overlay: FaceOverlay;
  /** Select its faces: the faces are selected under Select on Model (main.ts turns the Model tab on first) */
  onSelectFaces: ((faces: number[], what: string) => void | Promise<void>) | null = null;
  /** a rename or merge done, for a recipe being recorded */
  onRecipe: ((step: RecipeStep) => void) | null = null;
  /** whether faces are being selected under Select (the parts' tint then stands aside for that selection) */
  faceSelecting: () => boolean = () => false;
  /** the selection or what can be done with it changed (the handles follow it) */
  onSelection: (() => void) | null = null;
  /** whether the parts are hidden in the view (the eye shut) */
  hiddenGroups: (groups: number[]) => boolean = () => false;
  /** the eye pressed: the parts hidden in the view, or shown again */
  onHide: ((groups: number[], hide: boolean, name: string) => void) | null = null;

  onShowOnly: ((groups: number[]) => void) | null = null;
  onVariant: (() => void) | null = null;

  constructor(control: SourceControl, host: PartsHost) {
    this.control = control;
    this.host = host;
    this.overlay = new FaceOverlay(control.host.stage, 0x5aa9ff, 0.42);
    this.wire();
  }

  private list() { return $<HTMLUListElement>('clean-parts'); }

  private wire() {
    const list = this.list();
    list.addEventListener('keydown', (e) => this.key(e));
    list.addEventListener('contextmenu', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLLIElement>('li[data-part]');
      if (!li || (e.target as HTMLElement).closest('input')) return;
      e.preventDefault();
      const g = Number(li.dataset.part), row = this.rows.find((r) => r.group === g);
      if (!row) return;
      // Keep a multi-selection when opening its menu, for Merge.
      if (!this.picked.includes(g)) this.setPicked([g], g);
      list.focus({ preventScroll: true });
      const hidden = this.hiddenGroups(row.members);
      const blocked = !!this.blocked || row.attached;
      const merge = this.picked.length >= 2 && !this.picked.some((id) => this.rows.find((r) => r.group === id)?.attached);
      openContextMenu(e.clientX, e.clientY, row.name, [
        { id: 'rename', label: 'Rename', disabled: blocked, run: () => this.startRename(g) },
        { id: 'hide', label: hidden ? 'Show' : 'Hide', disabled: row.off, run: () => this.onHide?.(row.members, !hidden, row.name) },
        { id: 'show-only', label: 'Show only this', disabled: row.off, run: () => this.onShowOnly?.(row.members) },
        { id: 'merge', label: 'Merge selected parts', disabled: !!this.blocked || !merge, run: () => void this.merge() },
        { id: 'delete', label: row.off ? 'Put back' : 'Delete part', disabled: blocked, run: () => this.leaveOut([g]) },
        { id: 'variant', label: 'Keep as a variant', run: () => this.onVariant?.() },
      ]);
    });
    list.addEventListener('focus', () => { if (this.focus === null && this.rows.length) { this.focus = this.picked[0] ?? this.rows[0].group; this.renderSelection(); } });
    // a click on the fold's empty space (not a row, a button or the note's words) clears the selection
    $('scene-parts').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('li, button, input, summary, a, .scene-parts-bar') || !this.picked.length) return;
      this.setPicked([]);
    });
    // F2 renames the part selected from anywhere but a box being typed in (as the Edit menu says)
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'F2' || e.defaultPrevented || this.picked.length !== 1 || document.querySelector('dialog[open]')) return;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      e.preventDefault();
      this.startRename(this.picked[0]);
    });
    $('scene-parts-bar').addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.picked.length) { e.preventDefault(); e.stopPropagation(); this.setPicked([]); } });
    $('scene-part-rename').onclick = () => { const g = this.picked.length === 1 ? this.picked[0] : null; if (g !== null) this.startRename(g); };
    $('scene-part-merge').onclick = () => void this.merge();
    $('scene-part-faces').onclick = () => void this.selectFaces();
    $('scene-part-leave').onclick = () => { if (this.picked.length) this.leaveOut(this.picked); };
  }

  // ---------- the list ----------

  /** The label of part `g`: its name (given by a step, or from its file), else Part N. */
  private label(g: number, s: SourceSession, names: string[] | undefined): string {
    const slot = slotOfPart(g);
    if (slot >= 0) {
      const a = s.state.attachments.find((x) => x.slot === slot);
      const named = a?.model.groupNames?.[g & 1023];
      return `${a?.label ?? 'Attached'}${named ? ` / ${named}` : (g & 1023) ? ` / part ${(g & 1023) + 1}` : ''}`;
    }
    // the name the file gives it (docs/INTERCHANGE.md §3.1) or a step gave it, else its number
    return names?.[g] || `Part ${g + 1}`;
  }

  render(): void {
    const list = this.list();
    const host = this.control.host;
    const blocked = host.blocked();
    // while the edited model is shown the parts are those of the original, listed but not to be changed
    const s = blocked ? host.original?.() ?? null : host.session();
    this.blocked = blocked;
    // another model open: nothing selected
    if (s?.base !== this.session?.base) { this.picked = []; this.anchor = null; this.focus = null; this.editing = null; }
    this.session = s;
    const note = $('elements-note');
    note.textContent = blocked ?? NOTE;
    note.classList.remove('refused');
    // the edited model shown, cut on Cut: its pieces are its parts
    const cutModel = blocked ? host.cutModel?.() ?? null : null;
    if (cutModel?.pieces?.length) { this.rowMarkup = null; this.rowModel = null; this.renderPieces(cutModel.model, list); return; }
    if (!s || (blocked && !host.original)) {
      this.rowMarkup = null; this.rowModel = null;
      this.rows = [];
      list.replaceChildren();
      $('clean-parts-none').classList.add('hidden');
      this.renderSelection();
      this.host.listed(0);
      return;
    }
    // every part of the model and those attached, with how many faces each has as imported, and the parts the steps make
    const counts = new Map<number, number>();
    const add = (groups: ArrayLike<number>, map = (g: number) => g) => { for (let f = 0; f < groups.length; f++) { const g = map(groups[f]); counts.set(g, (counts.get(g) ?? 0) + 1); } };
    add(s.base.faceGroup);
    for (const a of s.state.attachments) add(a.model.faceGroup, (g) => attachPart(a.slot, g));
    const imported = new Set(counts.keys());
    const steps = s.state.clean.steps;
    const made = new Set<number>();
    for (const p of madeParts(steps)) {
      made.add(p.group);
      const row = blocked ? undefined : this.control.rows?.[p.step];
      counts.set(p.group, typeof row?.faces_made === 'number' ? row.faces_made : idCount(steps[p.step].faces));
    }
    const plan = partsPlan(steps, (g) => imported.has(g));
    const names = partNames(s.base.groupNames, steps);
    const off = new Set(s.state.clean.partsOff);
    const working = blocked ? null : host.model()?.model ?? null;
    // how many faces each has now (a part left out: as it came, or as made); with the edited model shown, as it came
    const now = new Map<number, number>();
    if (working) for (let f = 0; f < working.faceGroup.length; f++) now.set(working.faceGroup[f], (now.get(working.faceGroup[f]) ?? 0) + 1);
    this.rows = [...counts.keys()].filter((g) => plan.into(g) === g).sort((a, b) => a - b).map((g) => {
      const members = plan.members.get(g) ?? [g];
      return {
        group: g, name: this.label(g, s, names), own: imported.has(g) && slotOfPart(g) < 0, attached: slotOfPart(g) >= 0,
        named: !!names?.[g], members, off: members.every((m) => off.has(m)),
      };
    });
    const listedGroups = new Set(this.rows.map((r) => r.group));
    this.picked = this.picked.filter((g) => listedGroups.has(g));
    if (this.anchor !== null && !listedGroups.has(this.anchor)) this.anchor = null;
    if (this.focus !== null && !listedGroups.has(this.focus)) this.focus = this.picked[0] ?? null;
    if (this.editing && !listedGroups.has(this.editing.group)) this.editing = null;
    const items = this.rows.map((r) => {
      const g = r.group;
      const was = r.members.reduce((t, m) => t + (counts.get(m) ?? 0), 0);
      const eye = this.eye(g, r.members, r.name, list);
      const n = r.off || !working ? was : now.get(g) ?? 0;
      const others = r.members.slice(1).map((m) => this.label(m, s, names));
      const extra = [made.has(g) ? 'made under Select' : '', others.length ? `merged with ${listed(others)}` : '', r.off ? 'left out' : '', n ? '' : 'no faces left'].filter(Boolean).join(', ');
      const name = h('span', { class: 'part-name' }, h('span', { class: 'part-label' }, r.name), extra ? h('small', { class: 'block' }, extra) : null);
      name.addEventListener('dblclick', (e) => { e.preventDefault(); this.startRename(g); });
      const li = h('li', {
        id: `scene-part-${g}`, role: 'option', 'data-part': String(g), class: r.off ? 'off' : undefined, 'aria-selected': 'false',
        title: `${r.name}: ${n ? plural(n, 'face') : 'no faces left'}${extra && n ? `, ${extra}` : ''}`,
      },
      h('span', { class: 'part-icon', 'aria-hidden': 'true' }, icon('part', 18)),
      name,
      h('span', { class: 'part-faces', 'data-faces': String(n), title: plural(n, 'face') }, n.toLocaleString()),
      eye);
      // Shift and Ctrl clicks select, not the words
      li.addEventListener('mousedown', (e) => { if (e.shiftKey || e.detail > 1) e.preventDefault(); });
      li.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('input')) this.click(g, e); });
      li.onmouseenter = () => {
        if (!working) return;
        const faces: number[] = [];
        for (let f = 0; f < working.faceGroup.length; f++) if (working.faceGroup[f] === g) faces.push(f);
        this.host.hover(faces);
      };
      li.onmouseleave = () => this.host.hover(null);
      return li;
    });
    const shown = items.length > 1;
    const hadFocus = document.activeElement === list || list.contains(document.activeElement);
    // Repeated updates for the same model and rows should not interrupt hover or clicks.
    const markup = shown ? items.map((item) => item.outerHTML).join('') : '';
    if (this.editing || this.rowModel !== working || this.rowMarkup !== markup) {
      list.replaceChildren(...(shown ? items : []));
      this.rowMarkup = this.editing ? null : markup;
      this.rowModel = working;
    }
    $('clean-parts-none').classList.toggle('hidden', shown);
    if (!shown) { this.picked = []; this.focus = null; this.editing = null; }
    if (this.editing) this.showEditor(hadFocus);
    else if (hadFocus && shown && !list.contains(document.activeElement) && document.activeElement !== list) list.focus({ preventScroll: true });
    this.renderSelection();
    this.host.listed(this.rows.length);
  }

  /**
   * The pieces of the cut model shown, each a part: listed with how many
   * faces each has, the faces lit on the model while the pointer is on a
   * row. They are made by the Cut step, so they are not renamed, merged or
   * left out here: Undo, or the step under History, takes the cut back.
   */
  private renderPieces(model: { faceGroup: Uint32Array; groupNames?: string[]; pieces?: { name: string; kind: string }[] }, list: HTMLElement) {
    $('elements-note').textContent = 'The pieces the model was cut into on Cut, each a part. Each piece under Export saves them one by one; Undo takes the cut back.';
    const counts = new Map<number, number>();
    for (const g of model.faceGroup) counts.set(g, (counts.get(g) ?? 0) + 1);
    this.rows = [...counts.keys()].sort((a, b) => a - b).map((g) => ({
      group: g, name: model.groupNames?.[g] || model.pieces?.[g]?.name || `Part ${g + 1}`, own: false, attached: false, named: true, members: [g], off: false,
    }));
    const listed = new Set(this.rows.map((r) => r.group));
    this.picked = this.picked.filter((g) => listed.has(g));
    const items = this.rows.map((r) => {
      const n = counts.get(r.group) ?? 0;
      const kind = model.pieces?.[r.group]?.kind === 'dowel' ? 'a dowel of the cut' : 'a piece of the cut';
      const li = h('li', { id: `scene-part-${r.group}`, role: 'option', 'data-part': String(r.group), 'data-piece': '1', 'aria-selected': 'false', title: `${r.name}: ${plural(n, 'face')}, ${kind}` },
        h('span', { class: 'part-icon', 'aria-hidden': 'true' }, icon(model.pieces?.[r.group]?.kind === 'dowel' ? 'dowel' : 'cut', 18)),
        h('span', { class: 'part-name' }, h('span', { class: 'part-label' }, r.name), h('small', { class: 'block' }, kind)),
        h('span', { class: 'part-faces', 'data-faces': String(n), title: plural(n, 'face') }, n.toLocaleString()),
        this.eye(r.group, [r.group], r.name, list));
      li.addEventListener('click', (e) => this.click(r.group, e));
      li.onmouseenter = () => {
        const faces: number[] = [];
        for (let f = 0; f < model.faceGroup.length; f++) if (model.faceGroup[f] === r.group) faces.push(f);
        this.host.hover(faces);
      };
      li.onmouseleave = () => this.host.hover(null);
      return li;
    });
    list.replaceChildren(...items);
    $('clean-parts-none').classList.toggle('hidden', items.length > 0);
    this.renderSelection();
    this.host.listed(this.rows.length);
  }

  /** A row's eye: the part hidden in the view, or shown again (a view state; the model keeps it). */
  private eye(g: number, members: number[], name: string, list: HTMLElement): HTMLButtonElement {
    const hidden = this.hiddenGroups(members);
    const eye = h('button', {
      type: 'button', class: 'icon eye', tabindex: '-1', 'aria-pressed': String(!hidden),
      'aria-label': `${hidden ? 'Show' : 'Hide'} ${name}`,
      title: hidden ? 'Hidden in the view: click to show it again' : 'Shown: click to hide it in the view (the model keeps it)',
    }, icon(hidden ? 'eyeOff' : 'eye', 18));
    // the keys stay with the list
    eye.onmousedown = (e) => { e.preventDefault(); list.focus({ preventScroll: true }); };
    eye.onclick = (e) => { e.stopPropagation(); this.onHide?.(members, !hidden, name); };
    return eye;
  }

  /** The selection on the rows, the bar over them and the tint on the model (cheap: the rows are not made again). */
  private renderSelection() {
    const list = this.list();
    const picked = new Set(this.picked);
    for (const li of list.querySelectorAll<HTMLLIElement>('li[data-part]')) {
      const g = Number(li.dataset.part);
      li.setAttribute('aria-selected', String(picked.has(g)));
      li.classList.toggle('selected', picked.has(g));
      li.classList.toggle('focus', g === this.focus);
    }
    const any = list.children.length > 0;
    list.tabIndex = any ? 0 : -1;
    if (this.focus !== null && any) list.setAttribute('aria-activedescendant', `scene-part-${this.focus}`);
    else list.removeAttribute('aria-activedescendant');
    this.renderBar(any);
    this.showPicked();
  }

  private renderBar(any: boolean) {
    $('scene-parts-bar').classList.toggle('hidden', !any);
    const k = this.picked.length;
    $('scene-parts-picked').textContent = k ? `${plural(k, 'part')} selected` : 'Click a part to select it';
    const rows = this.picked.map((g) => this.rows.find((r) => r.group === g)).filter((r): r is Row => !!r);
    const attached = rows.some((r) => r.attached);
    const set = (id: string, enabled: boolean, title: string) => {
      const b = $<HTMLButtonElement>(id);
      b.disabled = !enabled;
      // with the edited model shown, the buttons that would apply say why they don't, and refuse
      const refused = enabled && !!this.blocked;
      if (refused) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
      b.title = refused ? this.blocked! : title;
    };
    set('scene-part-rename', k === 1 && !attached, k !== 1 ? 'Rename: select one part (or double-click its name, or press F2)' : attached ? 'A part of a model attached keeps its name' : 'Rename the part (F2, or double-click its name)');
    set('scene-part-merge', k >= 2 && !attached, k < 2 ? 'Merge: select two parts or more (Ctrl or Shift click)' : attached ? 'Parts of a model attached can\'t be merged' : `Merge them into one part, named ${rows[0]?.name ?? ''}`);
    set('scene-part-faces', k >= 1, k ? 'Select their faces, to remove them, keep only them, grow them or paint inside them' : 'Select its faces: select a part first');
    const out = rows.length > 0 && rows.every((r) => r.off);
    set('scene-part-leave', k >= 1 && !attached, !k ? 'Leave out: select a part first (or press Delete)' : attached ? 'A part of a model attached is taken off on Pose' : out ? `Put ${k === 1 ? 'it' : 'them'} back in the model (Delete)` : `Leave ${k === 1 ? 'it' : 'them'} out of the model (Delete): a step under History`);
    const leave = $('scene-part-leave');
    leave.setAttribute('aria-label', out ? 'Put back' : 'Leave out');
    leave.classList.toggle('on', out);
    // the handles: on parts of this model that are in it
    const why = !k ? 'select a part first' : attached ? 'a part of a model attached is placed on Pose' : rows.every((r) => r.off) ? (k === 1 ? 'it is left out' : 'they are left out') : null;
    const them = k === 1 ? 'the part' : 'the parts';
    set('scene-part-move', !why, why ? `Move: ${why}` : `Move ${them}: arrows in the view along X, Y and Z, and the numbers under it (W)`);
    set('scene-part-turn', !why, why ? `Turn: ${why}` : `Turn ${them}: rings in the view round X, Y and Z (R)`);
    set('scene-part-size', !why, why ? `Size: ${why}` : `Size ${them}: handles in the view, along one axis or every way (S)`);
    set('scene-part-drop', !why, why ? `Drop to the bed: ${why}` : `Drop ${them} to the bed: the lowest point onto the bed`);
    this.onSelection?.();
  }

  /** The parts selected, tinted on the model in the selection's blue. */
  showPicked(): void {
    const m = this.blocked ? null : this.control.host.model();
    if (!m || !this.picked.length || this.faceSelecting()) { this.overlay.show(null, null); return; }
    const picked = new Set(this.picked), G = m.model.faceGroup;
    const faces: number[] = [];
    for (let f = 0; f < G.length; f++) if (picked.has(G[f])) faces.push(f);
    this.overlay.colour(getComputedStyle(document.documentElement).getPropertyValue('--select').trim());
    this.overlay.show(m.model.mesh, faces);
  }

  /** Something else changed the model's vertices (its size or turn): the tint follows. */
  moved(): void { this.showPicked(); }

  private setPicked(groups: number[], focus = this.focus) {
    this.picked = [...new Set(groups)];
    this.focus = focus;
    this.renderSelection();
  }

  /** The groups from `a` to `b` in the list's order, `a` first. */
  private range(a: number, b: number): number[] {
    const order = this.rows.map((r) => r.group);
    const i = order.indexOf(a), j = order.indexOf(b);
    if (i < 0 || j < 0) return [b];
    const out = order.slice(Math.min(i, j), Math.max(i, j) + 1);
    return i <= j ? out : out.reverse();
  }

  private click(g: number, e: MouseEvent) {
    if (this.editing?.group === g) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.shiftKey && this.anchor !== null) {
      const span = this.range(this.anchor, g);
      this.setPicked(mod ? [...this.picked, ...span] : span, g);
      return;
    }
    if (mod) {
      this.anchor = g;
      this.setPicked(this.picked.includes(g) ? this.picked.filter((x) => x !== g) : [...this.picked, g], g);
      return;
    }
    this.anchor = g;
    this.setPicked([g], g);
  }

  private key(e: KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const order = this.rows.map((r) => r.group);
    if (!order.length || !this.list().children.length) return;
    const at = this.focus === null ? -1 : order.indexOf(this.focus);
    const mod = e.ctrlKey || e.metaKey;
    const move = (to: number) => {
      const g = order[Math.max(0, Math.min(order.length - 1, to))];
      if (e.shiftKey) {
        const from = this.anchor ?? (at >= 0 ? order[at] : g);
        this.anchor = from;
        this.setPicked(this.range(from, g), g);
      } else this.setPicked(this.picked, g);
      document.getElementById(`scene-part-${g}`)?.scrollIntoView({ block: 'nearest' });
    };
    switch (e.key) {
      case 'ArrowDown': move(at < 0 ? 0 : at + 1); break;
      case 'ArrowUp': move(at < 0 ? 0 : at - 1); break;
      case 'Home': move(0); break;
      case 'End': move(order.length - 1); break;
      case ' ': {
        const g = this.focus ?? order[0];
        this.anchor = g;
        this.setPicked(this.picked.includes(g) ? this.picked.filter((x) => x !== g) : [...this.picked, g], g);
        break;
      }
      case 'a': case 'A':
        if (!mod) return;
        this.setPicked(order.slice());
        break;
      case 'F2': {
        const g = this.focus ?? this.picked[0];
        if (g !== undefined && g !== null) this.startRename(g);
        break;
      }
      case 'Delete': {
        const groups = this.picked.length ? this.picked : this.focus !== null ? [this.focus] : [];
        if (groups.length) this.leaveOut(groups);
        break;
      }
      case 'Escape':
        if (!this.picked.length) return;
        this.setPicked([]);
        break;
      default: return;
    }
    // not the view's keys too (Space moves it, Escape lets it go)
    e.preventDefault();
    e.stopPropagation();
  }

  /** Selects a part's row from outside (Select on Model, in Part, a part clicked): `how` as the click was (Shift adds, Alt takes away). */
  mark(g: number, how: 'set' | 'add' | 'remove' = 'set'): void {
    if (!this.rows.some((r) => r.group === g)) return;
    this.anchor = g;
    this.setPicked(how === 'set' ? [g] : how === 'add' ? [...this.picked, g] : this.picked.filter((x) => x !== g), g);
    document.getElementById(`scene-part-${g}`)?.scrollIntoView({ block: 'nearest' });
  }

  /** The groups selected (in the order they were). */
  get selected(): number[] { return this.picked.slice(); }

  /** The parts selected that the handles move (in the model, not of a model attached), with their names; null when one is attached or none is in. */
  movable(): { groups: number[]; names: string[] } | null {
    const rows = this.picked.map((g) => this.rows.find((r) => r.group === g)).filter((r): r is Row => !!r);
    if (!rows.length || rows.some((r) => r.attached)) return null;
    const on = rows.filter((r) => !r.off);
    return on.length ? { groups: on.map((r) => r.group), names: on.map((r) => r.name) } : null;
  }

  /** Why parts can't be changed now (the edited model shown), said on the note; true when refused. */
  refused(): boolean { return this.refuse(); }

  /**
   * The parts moved, turned or sized by `matrix` (the model's own frame and
   * units, as a `move` step keeps it): a step on the original, recorded by a
   * recipe as a share of the model's box. True when it was made.
   */
  async move(groups: number[], names: string[], matrix: number[], how: MoveHow, by: string, what: string): Promise<boolean> {
    if (this.refuse()) return false;
    const m = this.control.host.model();
    const box = m ? partsBox(m.original, m.model.mesh.triangles, m.model.faceGroup, groups) : null;
    const ok = await this.host.add({ op: 'move', groups, names, matrix, how, ...(by ? { by } : {}) }, what);
    if (ok && m && box) {
      const whole = boxOf(m.original);
      const rows = groups.map((g) => this.rows.find((r) => r.group === g)).filter((r): r is Row => !!r);
      this.onRecipe?.({ kind: 'part-move', parts: rows.map((r) => this.recipePart(r)), how, ...(by ? { by } : {}), move: relativeMove(matrix, middleOf(box), whole.max.map((v, d) => v - whole.min[d])) });
    }
    return ok;
  }

  // ---------- what is done with them ----------

  /** With the edited model shown: refused, and the note says why. */
  private refuse(): boolean {
    const why = this.blocked;
    if (!why) return false;
    const note = $('elements-note');
    note.textContent = why;
    note.classList.remove('refused');
    void note.offsetWidth;
    note.classList.add('refused');
    this.control.host.status(why);
    return true;
  }

  /** Leave out on the bar, or Delete: leaves the parts out, or puts them back when all of them are out already. */
  private leaveOut(groups: number[]) {
    if (this.refuse()) return;
    const s = this.session;
    if (!s) return;
    const rows = groups.map((g) => this.rows.find((r) => r.group === g)).filter((r): r is Row => !!r);
    if (!rows.length) return;
    const back = rows.every((r) => r.off);
    const parts = new Set(s.state.clean.partsOff);
    // a merged part: every part in it, so taking the merge away leaves them alike
    for (const r of rows) for (const m of r.members) { if (back) parts.delete(m); else parts.add(m); }
    const what = rows.length > 1 ? (back ? 'Putting parts back' : 'Leaving parts out') : back ? 'Putting a part back' : 'Leaving a part out';
    void this.host.setClean({ partsOff: [...parts].sort((a, b) => a - b), steps: s.state.clean.steps }, what);
  }

  private startRename(g: number) {
    if (this.refuse()) return;
    const r = this.rows.find((x) => x.group === g);
    if (!r || r.attached) { if (r?.attached) this.control.host.status('A part of a model attached keeps its name.'); return; }
    // the list in sight first (from the Edit menu or F2 with Export shown, or the panel shut)
    if (!this.list().getClientRects().length) {
      document.getElementById('history-tab-button')?.click();
      ($('scene-parts') as HTMLDetailsElement).open = true;
      if (!this.list().getClientRects().length) document.getElementById('right-collapse')?.click();
    }
    this.focus = g;
    this.editing = { group: g, value: r.name };
    this.showEditor(true);
    this.renderSelection();
  }

  /** The name being edited, in place of the row's label. */
  private showEditor(focus: boolean) {
    const ed = this.editing;
    const label = ed && document.querySelector<HTMLElement>(`#scene-part-${ed.group} .part-label`);
    if (!ed || !label) return;
    const input = h('input', { type: 'text', id: 'scene-part-name', class: 'part-rename', value: ed.value, maxlength: String(PART_NAME_MAX), 'aria-label': 'Name of the part', spellcheck: 'false', autocomplete: 'off' });
    input.addEventListener('input', () => { if (this.editing) this.editing.value = input.value; });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); void this.endRename(true); }
      else if (e.key === 'Escape') { e.preventDefault(); void this.endRename(false); }
    });
    input.addEventListener('blur', () => { if (this.editing?.group === ed.group && input.isConnected) void this.endRename(true); });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
    label.replaceWith(input);
    // The inline editor changes the DOM outside render(); even an unchanged name
    // needs a fresh row when editing ends (Escape or Enter).
    this.rowMarkup = null;
    if (focus) { input.focus(); input.select(); }
  }

  /** Enter (or leaving the box) keeps the name typed, Escape the one it had; empty or unchanged does nothing. */
  private async endRename(keep: boolean) {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    const r = this.rows.find((x) => x.group === ed.group);
    const name = cleanName(ed.value);
    const changed = keep && !!r && !!name && name !== r.name;
    const list = this.list();
    if (!changed) { this.render(); list.focus({ preventScroll: true }); return; }
    if (this.refuse()) { this.render(); return; }
    const ok = await this.host.add({ op: 'rename', group: ed.group, name, from: r!.name }, 'Renaming a part');
    if (!ok) this.render();
    if (ok) this.onRecipe?.({ kind: 'part-rename', part: this.recipePart(r!), to: name });
    list.focus({ preventScroll: true });
  }

  private recipePart(r: Row): RecipePart { return { name: r.name, part: r.own ? r.group : null }; }

  private async merge() {
    if (this.refuse()) return;
    const rows = this.picked.map((g) => this.rows.find((r) => r.group === g)).filter((r): r is Row => !!r);
    if (rows.length < 2 || rows.some((r) => r.attached)) return;
    const ok = await this.host.add({ op: 'merge', groups: rows.map((r) => r.group), names: rows.map((r) => r.name) }, 'Merging parts');
    if (!ok) return;
    this.anchor = rows[0].group;
    this.setPicked([rows[0].group], rows[0].group);
    this.onRecipe?.({ kind: 'part-merge', parts: rows.map((r) => this.recipePart(r)) });
  }

  private async selectFaces() {
    if (this.refuse()) return;
    const m = this.control.host.model();
    if (!m || !this.picked.length) return;
    const picked = new Set(this.picked), G = m.model.faceGroup;
    const faces: number[] = [];
    for (let f = 0; f < G.length; f++) if (picked.has(G[f])) faces.push(f);
    const names = this.picked.map((g) => this.rows.find((r) => r.group === g)?.name ?? `Part ${g + 1}`);
    await this.onSelectFaces?.(faces, listed(names));
  }

  // ---------- a recipe played back ----------

  /** The parts of the model open, as a recipe's are matched against them. */
  openParts(): OpenPart[] {
    return this.rows.map((r) => ({ group: r.group, name: r.name, own: r.own, named: r.named, changeable: !r.attached }));
  }

  /** A recipe's rename, merge or move done on the model open, its parts matched by name (or number); true, or why not. */
  async replay(step: PartStep): Promise<true | string> {
    this.render();
    if (this.blocked) return 'parts change only on the original';
    if (!this.session) return 'no model is open';
    const plan = planPartStep(step, this.openParts());
    if ('why' in plan) return plan.why;
    if (plan.op === 'move' && step.kind === 'part-move') {
      // about the parts' middle on this model, as far across its box
      const m = this.control.host.model();
      const box = m ? partsBox(m.original, m.model.mesh.triangles, m.model.faceGroup, plan.groups) : null;
      if (!m || !box) return 'its parts have no faces here (they may be left out)';
      const whole = boxOf(m.original);
      let matrix = absoluteMove(step.move, middleOf(box), whole.max.map((v, d) => v - whole.min[d]));
      if (step.how === 'drop') {
        // to the bed: worked out again on this model, as it stands on the plate now
        const placed = partsBox(m.model.mesh.positions, m.model.mesh.triangles, m.model.faceGroup, plan.groups);
        if (!placed || Math.abs(placed.min[2]) < 1e-4) return 'they are on the bed already';
        matrix = viewToModel(translation([0, 0, -placed.min[2]]), m.turn, m.scale, shiftOf(m.original.subarray(0, 3), m.model.mesh.positions.subarray(0, 3), m.turn, m.scale));
      }
      const ok = await this.host.add({ op: 'move', groups: plan.groups, names: plan.names, matrix, how: step.how, ...(step.by ? { by: step.by } : {}) }, 'Moving parts');
      return ok || 'the model could not be made again';
    }
    const ok = plan.op === 'rename'
      ? await this.host.add({ op: 'rename', group: plan.group, name: plan.name, from: plan.from }, 'Renaming a part')
      : await this.host.add({ op: 'merge', groups: plan.groups!, names: plan.names }, 'Merging parts');
    return ok || 'the model could not be made again';
  }

  dispose(): void { this.overlay.dispose(); }
}
