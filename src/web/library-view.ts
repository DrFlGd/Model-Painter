// The Library: projects saved to it (Ctrl+S) and the work autosaved, as
// cards with their thumbnails, newest first, with a search. The project
// picked shows on the right: its name, tags and notes to change, Open, Save
// file (its .mpaint), Delete, and its earlier saves to open instead. Saving
// over a project keeps the save before it (core/library.ts). From Gus Gus
// Goose's library, without its collections.

import { dialog, h } from './prepare-image.ts';
import { libraryStore } from './library-store.ts';
import {
  historyPath, matches, newId, parseTags, pushVersion, staleAutosaves, PROJECT_FILE, THUMB_FILE,
  type ProjectMeta, type ProjectVersion,
} from '../core/library.ts';

export interface LibraryHost {
  /** opens a project of the library, or one of its earlier saves */
  open(meta: ProjectMeta, bytes: Uint8Array, version?: ProjectVersion): Promise<void>;
  status(s: string): void;
  /** hands a file to the browser's download or the desktop's Save dialog */
  saveFile(name: string, bytes: Uint8Array): Promise<boolean>;
  /** the project open, if it is in the library */
  currentId(): string | null;
}

/** What is known of the work saved, besides what the person types. */
export interface SaveSummary {
  sourceName: string;
  triangles: number;
  colours: string[];
  watertight: boolean;
  pieces: number;
}

export interface SaveRequest extends SaveSummary {
  /** the project saved over; null for a new one */
  id: string | null;
  name: string;
  description: string;
  tags: string[];
  /** made by autosave */
  auto: boolean;
  /** keep the project's last save in its history even when this and it are autosaves (an earlier save was opened) */
  keepLast?: boolean;
  origin?: { id: string; name: string };
  project: Uint8Array;
  thumbnail: Uint8Array | null;
}

/** What the person fills in when saving. */
export interface SaveDetails { name: string; description: string; tags: string[] }

type Sort = 'updated' | 'name' | 'created';

const when = (t: number) => new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
const megabytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Library {
  readonly store = libraryStore();
  private projects: ProjectMeta[] = [];
  private query = '';
  private sort: Sort = 'updated';
  private selected: string | null = null;
  private thumbs = new Map<string, { updated: number; url: string | null }>();
  private els: { grid: HTMLElement; detail: HTMLElement; count: HTMLElement } | null = null;
  private close: (() => void) | null = null;
  /** one save at a time, in order */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private host: LibraryHost) {}

  // ---------- saving ----------
  /**
   * Saves work to the library: over the project `id` (its save before kept
   * in its history, unless an autosave replaces an autosave) or as a new one.
   * The project file is written beside the old one before it is swapped in,
   * so a failed save never loses the one before. Then drops the oldest
   * projects only autosave made, past the limit.
   */
  save(req: SaveRequest): Promise<ProjectMeta> {
    const run = this.queue.then(() => this.write(req));
    this.queue = run.catch(() => {});
    return run;
  }

  private async write(req: SaveRequest): Promise<ProjectMeta> {
    const list = await this.store.list();
    const prev = req.id ? list.find((m) => m.id === req.id) ?? null : null;
    const id = prev?.id ?? req.id ?? newId();
    const now = Math.max(Date.now(), (prev?.updated ?? 0) + 1);
    let history: ProjectVersion[] = prev?.history ?? [];
    let dropped: string[] = [];
    const files = [PROJECT_FILE, ...(req.thumbnail ? [THUMB_FILE] : [])];
    const meta: ProjectMeta = {
      version: 1, id, name: req.name, description: req.description, tags: req.tags,
      sourceName: req.sourceName, created: prev?.created ?? now, updated: now,
      auto: req.auto, named: !req.auto || !!prev?.named,
      triangles: req.triangles, colours: req.colours, watertight: req.watertight, pieces: req.pieces,
      size: req.project.length, files, history, origin: req.origin ?? prev?.origin,
    };
    if (prev) {
      // the new file first, beside the old one
      await this.store.save({ ...prev }, { 'next.mpaint': req.project });
      const v = pushVersion(prev, req.auto && !req.keepLast);
      if (v.keep) await this.store.rename(id, PROJECT_FILE, historyPath(prev.updated));
      await this.store.rename(id, 'next.mpaint', PROJECT_FILE);
      history = v.history;
      dropped = v.dropped;
      meta.history = history;
      await this.store.save(meta, req.thumbnail ? { [THUMB_FILE]: req.thumbnail } : {});
    } else {
      await this.store.save(meta, { [PROJECT_FILE]: req.project, ...(req.thumbnail ? { [THUMB_FILE]: req.thumbnail } : {}) });
    }
    for (const d of dropped) await this.store.removePath(id, d);
    if (req.auto) {
      for (const m of staleAutosaves([...list.filter((m) => m.id !== id), meta], id)) await this.store.remove(m.id).catch(() => {});
    }
    if (this.els) await this.refresh();
    return meta;
  }

  /** The save dialog: name, tags and notes, with the thumbnail kept. Resolves with what was typed, or null. */
  details(title: string, initial: SaveDetails, thumbnail: Uint8Array | null): Promise<SaveDetails | null> {
    return new Promise((resolve) => {
      let answer: SaveDetails | null = null;
      let url: string | null = null;
      const d = dialog(title, false, () => { if (url) URL.revokeObjectURL(url); resolve(answer); });
      d.element.id = 'save-dialog';
      const name = h('input', { type: 'text', id: 'save-name', value: initial.name });
      const tags = h('input', { type: 'text', id: 'save-tags', value: initial.tags.join(', '), placeholder: 'dragon, red, gift' });
      const desc = h('textarea', { id: 'save-desc', rows: '3', placeholder: 'What it is, what to print it in…' });
      desc.value = initial.description;
      if (thumbnail) url = URL.createObjectURL(new Blob([thumbnail as BlobPart], { type: 'image/png' }));
      d.body.append(
        h('div', { class: 'lib-save-top' },
          url ? h('div', { class: 'lib-thumb' }, h('img', { src: url, alt: 'Thumbnail' })) : null,
          h('div', { class: 'lib-save-fields' }, h('label', null, 'Name', name), h('label', null, 'Tags', tags, h('span', { class: 'small muted block' }, 'Separate with commas')))),
        h('label', null, 'Notes', desc),
        h('p', { class: 'small muted' }, 'The library keeps the model as it came, its textures, the watertight model, the cuts and pieces, all the paint and the settings, so it opens again as it is now. The picture is the view as it is.'));
      const done = () => {
        const v = name.value.trim();
        if (!v) { name.focus(); return; }
        answer = { name: v, tags: parseTags(tags.value), description: desc.value.trim() };
        d.close();
      };
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
      d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { type: 'button', id: 'save-confirm', class: 'primary', onclick: done }, 'Save'));
      name.select();
    });
  }

  // ---------- the Library dialog ----------
  async show(): Promise<void> {
    if (this.close) return;
    const d = dialog('Library', true, () => { this.close = null; this.els = null; });
    d.element.id = 'library';
    d.element.classList.add('library');
    this.close = d.close;
    const search = h('input', { type: 'search', id: 'lib-search', placeholder: 'Search names, tags, notes and models', value: this.query });
    search.oninput = () => { this.query = search.value.trim(); this.renderGrid(); };
    const sort = h('select', { id: 'lib-sort', 'aria-label': 'Sort' },
      h('option', { value: 'updated' }, 'Last saved'), h('option', { value: 'created' }, 'Newest'), h('option', { value: 'name' }, 'Name'));
    sort.value = this.sort;
    sort.onchange = () => { this.sort = sort.value as Sort; this.renderGrid(); };
    const count = h('span', { class: 'small muted' });
    const grid = h('div', { class: 'lib-grid-wrap' });
    const detail = h('div', { class: 'lib-detail' });
    const where = h('p', { class: 'small muted lib-where' });
    d.body.append(h('div', { class: 'lib-bar' }, search, sort, count), h('div', { class: 'lib-main' }, grid, detail), where);
    this.els = { grid, detail, count };
    void this.store.where().then((w) => {
      where.textContent = this.store.kind === 'desktop'
        ? `Kept as files in ${w}: a folder per project, to back up or copy.`
        : `Kept in ${w}: clearing this site's data clears it. The desktop app keeps its library as files.`;
    }).catch(() => {});
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Close'));
    if (!this.selected) this.selected = this.host.currentId();
    await this.refresh();
    search.focus();
  }

  hide(): void { this.close?.(); }

  async refresh(): Promise<void> {
    try { this.projects = await this.store.list(); } catch (e) {
      this.host.status(`The library could not be read: ${errorText(e)}`);
      this.projects = [];
    }
    if (this.selected && !this.projects.some((p) => p.id === this.selected)) this.selected = null;
    this.renderGrid();
    this.renderDetail();
  }

  /** The projects in the library, newest first. */
  async list(): Promise<ProjectMeta[]> {
    return (await this.store.list()).sort((a, b) => b.updated - a.updated);
  }

  private visible(): ProjectMeta[] {
    const list = this.query ? this.projects.filter((p) => matches(p, this.query)) : this.projects;
    const by: Record<Sort, (a: ProjectMeta, b: ProjectMeta) => number> = {
      updated: (a, b) => b.updated - a.updated,
      created: (a, b) => b.created - a.created,
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return [...list].sort(by[this.sort]);
  }

  private async thumb(m: ProjectMeta): Promise<string | null> {
    const have = this.thumbs.get(m.id);
    if (have && have.updated === m.updated) return have.url;
    if (have?.url) URL.revokeObjectURL(have.url);
    const bytes = m.files.includes(THUMB_FILE) ? await this.store.read(m.id, THUMB_FILE) : null;
    const url = bytes ? URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' })) : null;
    this.thumbs.set(m.id, { updated: m.updated, url });
    return url;
  }

  private thumbBox(m: ProjectMeta, cls = '') {
    const box = h('div', { class: `lib-thumb ${cls}` }, h('span', { class: 'lib-thumb-empty' }, 'No picture'));
    void this.thumb(m).then((url) => { if (url) box.replaceChildren(h('img', { src: url, alt: '' })); });
    return box;
  }

  private renderGrid() {
    if (!this.els) return;
    const list = this.visible();
    this.els.count.textContent = `${list.length} of ${this.projects.length} project${this.projects.length === 1 ? '' : 's'}`;
    if (!this.projects.length) {
      this.els.grid.replaceChildren(h('div', { class: 'lib-empty' },
        h('h3', null, 'Nothing saved yet'),
        h('p', { class: 'muted small' }, 'Save to library (Ctrl+S) keeps the model, its textures, the watertight model, the cuts, the paint and every setting, to open again here. Autosave keeps the work open here too, every so often, so it is not lost.')));
      return;
    }
    if (!list.length) { this.els.grid.replaceChildren(h('div', { class: 'lib-empty' }, h('p', { class: 'muted' }, `Nothing matches "${this.query}".`))); return; }
    const current = this.host.currentId();
    this.els.grid.replaceChildren(h('div', { class: 'lib-grid', role: 'list' }, ...list.map((m) => {
      const card = h('button', { type: 'button', role: 'listitem', class: `lib-card${m.id === this.selected ? ' active' : ''}`, 'data-id': m.id, title: m.description || m.name },
        this.thumbBox(m),
        h('span', { class: 'lib-card-body' },
          h('span', { class: 'lib-card-name' }, m.name || 'Untitled'),
          h('span', { class: 'lib-card-sub' }, `${m.auto ? 'Autosaved' : 'Saved'} ${ago(m.updated)}`),
          m.tags.length ? h('span', { class: 'lib-card-tags' }, ...m.tags.slice(0, 4).map((t) => h('span', { class: 'lib-tag' }, t))) : null),
        m.id === current ? h('span', { class: 'lib-badge' }, 'Open') : !m.named ? h('span', { class: 'lib-badge auto' }, 'Autosave') : null);
      card.onclick = () => { this.selected = m.id; this.renderGrid(); this.renderDetail(); };
      card.ondblclick = () => void this.openProject(m);
      return card;
    })));
  }

  private renderDetail() {
    if (!this.els) return;
    const el = this.els.detail;
    const m = this.projects.find((p) => p.id === this.selected);
    if (!m) {
      el.replaceChildren(h('p', { class: 'small muted' }, this.projects.length ? 'Pick a project to see it; double-click to open it.' : ''));
      return;
    }
    const name = h('input', { type: 'text', id: 'lib-name', value: m.name, 'aria-label': 'Name' });
    const tags = h('input', { type: 'text', id: 'lib-tags', value: m.tags.join(', '), placeholder: 'dragon, red, gift', 'aria-label': 'Tags' });
    const desc = h('textarea', { id: 'lib-desc', rows: '3', placeholder: 'Notes', 'aria-label': 'Notes' });
    desc.value = m.description;
    const commit = async () => {
      const next: ProjectMeta = { ...m, name: name.value.trim() || m.name, description: desc.value.trim(), tags: parseTags(tags.value), named: true };
      if (JSON.stringify([next.name, next.description, next.tags]) === JSON.stringify([m.name, m.description, m.tags])) return;
      try {
        await this.store.save(next, {});
        Object.assign(m, next);
        this.renderGrid();
        this.host.status(`Saved the details of ${next.name}.`);
      } catch (e) { this.host.status(`The details couldn't be saved: ${errorText(e)}`); }
    };
    for (const x of [name, tags, desc]) x.addEventListener('change', () => void commit());
    const history = [...m.history].reverse();
    const info: [string, string][] = [
      ['Model', m.sourceName || '—'],
      ['Triangles', m.triangles.toLocaleString()],
      ['Made watertight', m.watertight ? 'Yes' : 'No'],
      ['Pieces', m.pieces ? String(m.pieces) : 'Not cut'],
      ['Saved', `${when(m.updated)}${m.auto ? ' (autosave)' : ''}`],
      ['Size', megabytes(m.size)],
    ];
    const parts: (HTMLElement | null)[] = [
      this.thumbBox(m, 'large'),
      h('div', { class: 'row lib-actions' },
        h('button', { type: 'button', id: 'lib-open', class: 'primary', onclick: () => void this.openProject(m) }, 'Open'),
        h('button', { type: 'button', id: 'lib-export', title: 'Save its .mpaint file, to keep or pass on', onclick: () => void this.exportProject(m) }, 'Save file…'),
        h('button', { type: 'button', id: 'lib-delete', class: 'danger', onclick: () => this.confirmDelete(m) }, 'Delete')),
      h('label', null, 'Name', name),
      h('label', null, 'Tags', tags),
      h('label', null, 'Notes', desc),
      h('ul', { class: 'kv' }, ...info.map(([k, v]) => h('li', null, h('span', null, k), h('b', null, v)))),
      m.colours.length ? h('div', { class: 'lib-colours' }, ...m.colours.map((c) => h('i', { title: c.toUpperCase(), style: { background: c } }))) : null,
      h('h3', { class: 'panel-title lib-history-title' }, 'Earlier saves'),
      history.length
        ? h('ol', { class: 'lib-versions', id: 'lib-history' }, ...history.map((v) => h('li', { 'data-at': String(v.at) },
          h('span', null, when(v.at), h('small', { class: 'muted block' }, `${v.auto ? 'Autosave' : 'Saved'} · ${v.triangles.toLocaleString()} triangles · ${megabytes(v.size)}`)),
          h('button', { type: 'button', onclick: () => void this.openProject(m, v) }, 'Open'))))
        : h('p', { class: 'small muted' }, 'Each save over this project keeps the one before it here (up to 20), to go back to.'),
    ];
    el.replaceChildren(...parts.filter((x): x is HTMLElement => !!x));
  }

  private async openProject(m: ProjectMeta, v?: ProjectVersion) {
    const bytes = await this.store.read(m.id, v ? historyPath(v.at) : PROJECT_FILE);
    if (!bytes) { this.host.status(`${m.name}: its project file is missing from the library.`); return; }
    this.hide();
    await this.host.open(m, bytes, v);
  }

  private async exportProject(m: ProjectMeta) {
    const bytes = await this.store.read(m.id, PROJECT_FILE);
    if (!bytes) { this.host.status(`${m.name}: its project file is missing from the library.`); return; }
    const name = `${m.name.replace(/[\\/:*?"<>|]+/g, '_')}.mpaint`;
    if (await this.host.saveFile(name, bytes)) this.host.status(`Saved ${name}.`);
  }

  private confirmDelete(m: ProjectMeta) {
    const d = dialog(`Delete ${m.name}?`, false, () => {});
    d.body.append(h('p', null, `The project, its ${m.history.length ? `${m.history.length} earlier saves, ` : ''}thumbnail and everything kept with it are removed from the library. Files you saved stay where they are.`));
    d.footer.append(
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
      h('button', {
        type: 'button', id: 'lib-delete-confirm', class: 'danger', onclick: async () => {
          d.close();
          try {
            await this.store.remove(m.id);
            const t = this.thumbs.get(m.id);
            if (t?.url) URL.revokeObjectURL(t.url);
            this.thumbs.delete(m.id);
            this.selected = null;
            await this.refresh();
            this.host.status(`Deleted ${m.name} from the library.`);
          } catch (e) { this.host.status(`It couldn't be deleted: ${errorText(e)}`); }
        },
      }, 'Delete'));
  }
}
