// Recipes in the page: Record under Project keeps what is done to the model
// open (core/recipe.ts says which steps), Stop names it and keeps it with the
// Repair tab's and the Save column's settings as they are then. Recipes…
// lists them: apply one to the model open, or to many models at once (a
// folder of them in the desktop app, painted 3MFs into a new folder beside
// them; files chosen in a browser, each painted 3MF downloaded). Recipes
// are kept in the app's own storage (IndexedDB, in the desktop app too)
// and go out and come in as .mprecipe.json files to pass on or back up.

import { PaintModel } from '../core/paint-model.ts';
import {
  RecipeRecorder, makeRecipe, parseRecipe, replay, describeStep, REPLAYABLE,
  type Recipe, type RecipeSettings, type RecipeStep, type PartStep, type RecordedView, type ReplayResult,
} from '../core/recipe.ts';
import type { RGB } from '../core/colour.ts';
import type { FileSource } from '../core/model.ts';
import type { RepairOp } from '../core/finish.ts';
import { canOpen } from '../core/import/index.ts';
import { join } from '../core/zip-write.ts';
import { readInputs, writeInputs } from './inputs.ts';
import { dialog, h } from './prepare-image.ts';
import { desktop, listFiles, makeFolder, pickFolder, writeFile } from './desktop.ts';
import { diskSource, givenSource } from './files.ts';

export const RECIPE_EXTENSION = '.mprecipe.json';

export interface RecipeHost {
  /** whether a model is open */
  hasModel(): boolean;
  /** the paint of the model open, made when there is none yet */
  paint(): PaintModel | null;
  /** the camera in the paint's own coordinates */
  view(): RecordedView | null;
  /** puts a palette in, as the palette's own controls would */
  palette(colours: RGB[], names: string[]): void;
  /** Finish › Make watertight with the settings as they are; whether it worked */
  watertight(): Promise<boolean>;
  /** a repair on the edited model, as its button on Repair makes it (making the edited model first when there is none); whether it changed the model */
  repair(op: RepairOp): Promise<boolean>;
  /** a part renamed, merged or moved as a recipe says, its parts matched by name (Scene, scene-parts.ts); true, or why not */
  parts?(step: PartStep): Promise<true | string>;
  /** the model cut with a recipe's planes, as Cut it does; true, or why not */
  cut?(step: RecipeStep & { kind: 'cut' }): Promise<true | string>;
  /** after a recipe was applied: the paint info, the buttons, the view */
  applied(): void;
  /** opens a model as a drop would; whether it opened */
  open(src: FileSource): Promise<boolean>;
  /** the painted 3MF of the model open, as Save › 3MF makes it */
  make3mf(): Promise<{ name: string; parts: Uint8Array[] }>;
  /** saves bytes as Save does (a download, or the desktop's save dialog) */
  save(name: string, parts: Uint8Array[]): Promise<boolean>;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
}

interface Stored { id: string; recipe: Recipe }

// ---------- the store ----------

const DB = 'model-painter-recipes', STORE = 'recipes';
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('the recipes could not be opened'));
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error ?? new Error('the recipes could not be read or written'));
    });
  } finally { db.close(); }
}
export const recipeStore = {
  async list(): Promise<Stored[]> {
    const all = await tx<Stored[]>('readonly', (s) => s.getAll() as IDBRequest<Stored[]>);
    const ok: Stored[] = [];
    for (const r of all) { try { ok.push({ id: r.id, recipe: parseRecipe(r.recipe) }); } catch { /* a damaged one is left out */ } }
    return ok.sort((a, b) => b.recipe.created - a.recipe.created);
  },
  put: (r: Stored) => tx('readwrite', (s) => s.put(r)),
  remove: (id: string) => tx('readwrite', (s) => s.delete(id)),
};

// ---------- the settings a recipe keeps ----------

const el = (id: string) => document.getElementById(id)!;
const NOT_KEPT = new Set(['export-name']);
const settingRoots = () => ({ finish: [el('tab-finish')], save: [el('export-panel')] });

export function settingsNow(): RecipeSettings {
  const r = settingRoots();
  return {
    finish: readInputs(r.finish),
    base: el('finish-base').querySelector<HTMLButtonElement>('button.active')?.dataset.base ?? 'none',
    save: readInputs(r.save, NOT_KEPT),
  };
}

export function applySettings(s: RecipeSettings): void {
  const r = settingRoots();
  writeInputs(r.finish, s.finish);
  writeInputs(r.save, s.save, NOT_KEPT);
  // as if changed by hand, so what shows them and keeps them hears of it
  for (const root of [...r.finish, ...r.save]) for (const input of root.querySelectorAll<HTMLInputElement>('input')) {
    if (input.id && !NOT_KEPT.has(input.id)) input.dispatchEvent(new Event(input.type === 'range' ? 'input' : 'change', { bubbles: true }));
  }
  el('finish-base').querySelector<HTMLButtonElement>(`button[data-base="${CSS.escape(s.base)}"]`)?.click();
}

// ---------- the panel ----------

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'recipe';
const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');

export class RecipePanel {
  private recorder: RecipeRecorder | null = null;
  private busy = false;

  constructor(private record: HTMLButtonElement, private list: HTMLButtonElement, private info: HTMLElement, private host: RecipeHost) {
    record.onclick = () => void (this.recorder ? this.stop() : this.start());
    list.onclick = () => void this.show();
    this.update();
  }

  get recording(): boolean { return !!this.recorder; }
  /** steps recorded so far (for the smoke test) */
  get steps() { return this.recorder?.steps ?? []; }

  /** The model was made watertight (main.ts's Make watertight, after it worked). */
  watertight(): void { if (this.recorder) { this.recorder.watertight(); this.update(); } }
  /** A repair was made on the edited model (main.ts's repairs on Repair, when it changed the model). */
  repaired(op: RepairOp): void { if (this.recorder) { this.recorder.repaired(op); this.update(); } }
  /** The model was cut on Cut (main.ts's Cut step): its planes, against the box of the model cut. */
  cut(positions: ArrayLike<number>, cuts: Parameters<RecipeRecorder['cut']>[1], wall: number): void { if (this.recorder) { this.recorder.cut(positions, cuts, wall); this.update(); } }
  /** Parts were renamed or merged in Scene. */
  partStep(step: RecipeStep): void { if (this.recorder) { this.recorder.steps.push(step); this.update(); } }

  update(): void {
    this.record.disabled = this.busy || (!this.recorder && !this.host.hasModel());
    this.record.textContent = this.recorder ? 'Stop and save…' : 'Record';
    this.record.classList.toggle('recording', !!this.recorder);
    if (this.recorder) {
      const n = this.recorder.steps.length;
      this.info.textContent = n ? `Recording: ${plural(n, 'step')}. ${describeStep(this.recorder.steps[n - 1])}.` : 'Recording: paint, fill, stamp, make it watertight, repair it, cut it, or rename or merge parts.';
    } else if (!this.info.dataset.keep) this.info.textContent = 'Record what you do to this model, then do it again to another.';
  }

  private start() {
    if (!this.host.hasModel()) return;
    const rec = new RecipeRecorder(() => this.host.view());
    this.recorder = rec;
    PaintModel.observe = (m, op) => { if (this.recorder === rec) { rec.hear(m, op); this.update(); } };
    delete this.info.dataset.keep;
    this.update();
  }

  private async stop() {
    const rec = this.recorder;
    if (!rec) return;
    this.recorder = null;
    PaintModel.observe = null;
    this.update();
    if (!rec.steps.length) { this.say('Nothing was recorded.'); return; }
    const name = await askName('Save the recipe', 'Recipe', rec.steps);
    if (name === null) { this.say('The recording was thrown away.'); return; }
    const recipe = makeRecipe(name, rec.steps, settingsNow());
    try {
      await recipeStore.put({ id: `r${recipe.created.toString(36)}${Math.random().toString(36).slice(2, 6)}`, recipe });
      this.say(`Kept the recipe ${recipe.name}: ${plural(recipe.steps.filter((s) => REPLAYABLE[s.kind]).length, 'step')} to do again.`);
    } catch (e) { this.say(`The recipe couldn't be kept: ${(e as Error).message}`); }
  }

  private say(text: string) { this.info.textContent = text; this.info.dataset.keep = '1'; this.host.status(text); }

  /** Does a recipe to the model open: its settings, then its steps. */
  async apply(recipe: Recipe): Promise<ReplayResult> {
    if (recipe.settings) applySettings(recipe.settings);
    const r = await replay(recipe, {
      paint: () => this.host.paint(),
      palette: (c, n) => this.host.palette(c, n),
      watertight: () => this.host.watertight(),
      repair: (op) => this.host.repair(op),
      ...(this.host.parts ? { parts: this.host.parts } : {}),
      ...(this.host.cut ? { cut: this.host.cut } : {}),
    }, (done, of) => this.host.progress(`Applying ${recipe.name}…`, of ? done / of : 1));
    this.host.applied();
    return r;
  }

  private async applyHere(recipe: Recipe) {
    if (!this.host.hasModel()) { this.host.status('Open a model first.'); return; }
    this.busy = true; this.update();
    try {
      const r = await this.apply(recipe);
      this.say(resultText(recipe, r));
    } catch (e) { this.say(`${recipe.name} couldn't be applied: ${(e as Error).message}`); }
    finally { this.busy = false; this.host.progress(null); this.update(); }
  }

  /** Applies a recipe to many models: each opened, done, and its painted 3MF saved. */
  private async batch(recipe: Recipe) {
    type Job = { name: string; source: () => Promise<FileSource> };
    let jobs: Job[] = [];
    let write: (name: string, parts: Uint8Array[]) => Promise<void>;
    let where = '';
    if (desktop) {
      const folder = await pickFolder(`Models to apply ${recipe.name} to`);
      if (!folder) return;
      const names = (await listFiles(folder)).filter((p) => !p.includes('/') && !p.includes('\\') && canOpen(p)).sort();
      const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
      jobs = names.map((n) => ({ name: n, source: () => diskSource(folder.replace(/[\\/]+$/, '') + sep + n) }));
      if (!jobs.length) { this.say('There is no model in that folder.'); return; }
      const out = await makeFolder(folder, `${fileName(recipe.name)} painted`);
      where = out;
      write = (name, parts) => writeFile(out, name, join(parts));
    } else {
      const files = await chooseFiles();
      if (!files.length) return;
      const all = files.map((f) => ({ path: f.name, file: f }));
      jobs = all.filter((f) => canOpen(f.path)).map((f) => ({ name: f.path, source: () => givenSource(f, all) }));
      if (!jobs.length) { this.say('None of those is a model.'); return; }
      write = async (name, parts) => { await this.host.save(name, parts); };
      where = 'your downloads';
    }
    this.busy = true; this.update();
    const done: string[] = [], failed: string[] = [];
    try {
      for (let i = 0; i < jobs.length; i++) {
        const j = jobs[i];
        this.host.progress(`${j.name} (${i + 1} of ${jobs.length})…`, i / jobs.length);
        try {
          if (!await this.host.open(await j.source())) { failed.push(`${j.name}: it did not open`); continue; }
          const r = await this.apply(recipe);
          const { parts } = await this.host.make3mf();
          await write(`${stemOf(j.name)}.3mf`, parts);
          done.push(r.missed.length ? `${j.name} (${plural(r.missed.length, 'step')} found nothing)` : j.name);
        } catch (e) { failed.push(`${j.name}: ${(e as Error).message}`); }
      }
    } finally { this.busy = false; this.host.progress(null); this.update(); }
    this.say(`${recipe.name} applied to ${plural(done.length, 'model')}, saved to ${where}${failed.length ? `. Not done: ${failed.join('; ')}` : ''}.`);
  }

  /** The Recipes dialog. */
  async show(): Promise<void> {
    const d = dialog('Recipes', false, () => {});
    d.element.id = 'recipes-dialog';
    const body = h('div', { class: 'recipes' });
    d.body.append(h('p', { class: 'small muted' }, 'A recipe does again what was recorded: the colours, fills (everything, a part, a region), stamps, making it watertight and the repairs on Repair, with the Repair and Save settings, and parts renamed or merged in Scene (where the model has parts of those names). Brush strokes and paint from a model\'s own textures are listed but not done again. Fills and stamps land where they did against the model\'s box, so they suit models of a similar shape.'), body);
    const fileInput = h('input', { type: 'file', accept: `${RECIPE_EXTENSION},.json`, class: 'hidden', id: 'recipe-file' });
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      try {
        const recipe = parseRecipe(await f.text());
        recipe.created = Date.now();
        await recipeStore.put({ id: `r${recipe.created.toString(36)}${Math.random().toString(36).slice(2, 6)}`, recipe });
        await render();
      } catch (e) { this.host.status(`${f.name}: ${(e as Error).message}`); }
    };
    d.footer.append(fileInput,
      h('button', { type: 'button', onclick: () => fileInput.click() }, 'Open recipe file…'),
      h('button', { type: 'button', onclick: () => d.close() }, 'Close'));
    const render = async () => {
      let all: Stored[] = [];
      try { all = await recipeStore.list(); } catch (e) { body.replaceChildren(h('p', { class: 'small' }, `The recipes couldn't be read: ${(e as Error).message}`)); return; }
      if (!all.length) { body.replaceChildren(h('p', { class: 'small muted', id: 'recipes-empty' }, 'No recipes yet. Press Record under Project, do the work, then Stop and save.')); return; }
      body.replaceChildren(...all.map(({ id, recipe }) => {
        const again = recipe.steps.filter((s) => REPLAYABLE[s.kind]).length;
        return h('div', { class: 'recipe', 'data-id': id },
          h('div', { class: 'recipe-head' },
            h('strong', null, recipe.name),
            h('span', { class: 'small muted' }, ` ${new Date(recipe.created).toLocaleDateString()} · ${plural(again, 'step')} to do again${recipe.settings ? ', with settings' : ''}`)),
          h('details', null, h('summary', { class: 'small' }, 'Steps'),
            h('ol', { class: 'recipe-steps small' }, ...recipe.steps.map((s) => h('li', { class: REPLAYABLE[s.kind] ? '' : 'muted' }, describeStep(s))))),
          h('div', { class: 'row recipe-actions' },
            h('button', { type: 'button', class: 'recipe-apply', disabled: !this.host.hasModel() || this.busy, title: 'Do it to the model open', onclick: () => { d.close(); void this.applyHere(recipe); } }, 'Apply'),
            h('button', { type: 'button', class: 'recipe-batch', disabled: this.busy, title: desktop ? 'Choose a folder of models: each is painted and saved as a 3MF in a new folder beside them' : 'Choose models: each is painted and its 3MF downloaded', onclick: () => { d.close(); void this.batch(recipe); } }, desktop ? 'Apply to a folder…' : 'Apply to files…'),
            h('button', { type: 'button', class: 'recipe-save', onclick: () => void this.host.save(`${fileName(recipe.name)}${RECIPE_EXTENSION}`, [new TextEncoder().encode(JSON.stringify(recipe))]) }, 'Save file…'),
            h('button', { type: 'button', class: 'recipe-delete', onclick: async () => { await recipeStore.remove(id); await render(); } }, 'Delete')));
      }));
    };
    await render();
  }
}

function resultText(recipe: Recipe, r: ReplayResult): string {
  const parts = [`${recipe.name}: ${plural(r.done, 'step')} done`];
  if (r.missed.length) parts.push(`found nothing for ${r.missed.join(', ')}`);
  if (r.skipped.length) parts.push(`not done again: ${r.skipped.join(', ')}`);
  return parts.join('; ') + '.';
}

/** Asks for the recipe's name, showing its steps; null when cancelled. */
function askName(title: string, initial: string, steps: Recipe['steps']): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const d = dialog(title, false, () => resolve(answer));
    d.element.id = 'recipe-name-dialog';
    const input = h('input', { type: 'text', id: 'recipe-name', value: initial });
    const ok = () => { answer = input.value.trim() || initial; d.close(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    d.body.append(h('div', { class: 'field stack' }, h('span', null, 'Name'), input),
      h('ol', { class: 'recipe-steps small' }, ...steps.map((s) => h('li', { class: REPLAYABLE[s.kind] ? '' : 'muted' }, describeStep(s)))));
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Throw away'), h('button', { type: 'button', class: 'primary', id: 'recipe-name-ok', onclick: ok }, 'Save recipe'));
    input.select();
  });
}

function chooseFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', multiple: true, class: 'hidden' });
    input.onchange = () => { resolve([...(input.files ?? [])]); input.remove(); };
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}
