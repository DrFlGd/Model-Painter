// Where the library of saved projects is kept (core/library.ts says what is
// in it). In the desktop app each project is a folder of plain files in a
// "Model Workshop Library" folder beside the app (or in its app data folder
// when the app's folder cannot be written), read and written by the Rust
// side (src-tauri/src/library.rs), so it can be backed up or copied by hand.
// In a browser the same files go into IndexedDB: kept per browser, and lost
// when the site's data is cleared. From Gus Gus Goose's library store.

import { desktop } from './desktop.ts';
import { META_FILE, validMeta, type ProjectMeta } from '../core/library.ts';

export interface LibraryStore {
  /** 'desktop' when the files are in a folder, 'browser' when in IndexedDB */
  readonly kind: 'desktop' | 'browser';
  /** where the library is, in words */
  where(): Promise<string>;
  list(): Promise<ProjectMeta[]>;
  read(id: string, name: string): Promise<Uint8Array | null>;
  /** writes the project's files, then its meta, so a project listed always has its files */
  save(meta: ProjectMeta, files: Record<string, Uint8Array>): Promise<void>;
  /** moves a file within a project's folder (its last save into its history) */
  rename(id: string, from: string, to: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** removes one file or folder inside a project's folder ('history/123') */
  removePath(id: string, path: string): Promise<void>;
}

const enc = new TextEncoder();
const jsonBytes = (v: unknown) => enc.encode(JSON.stringify(v));

async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args as never, headers ? { headers } : undefined);
}
const bytes = (v: unknown): Uint8Array => (v instanceof ArrayBuffer ? new Uint8Array(v) : v instanceof Uint8Array ? v : new Uint8Array(v as number[]));

// ---------- desktop: a folder of files, through the Rust commands ----------
class DesktopStore implements LibraryStore {
  readonly kind = 'desktop' as const;
  where() { return invoke<string>('library_dir'); }
  async list() {
    const all = await invoke<unknown[]>('library_list');
    return all.filter(validMeta);
  }
  async read(id: string, name: string) {
    try { return bytes(await invoke('library_read', { path: `${id}/${name}` })); } catch { return null; }
  }
  private write(path: string, data: Uint8Array) { return invoke<void>('library_write', data, { 'x-path': path }); }
  async save(meta: ProjectMeta, files: Record<string, Uint8Array>) {
    for (const [name, data] of Object.entries(files)) await this.write(`${meta.id}/${name}`, data);
    await this.write(`${meta.id}/${META_FILE}`, jsonBytes(meta));
  }
  rename(id: string, from: string, to: string) { return invoke<void>('library_rename', { from: `${id}/${from}`, to: `${id}/${to}` }); }
  remove(id: string) { return invoke<void>('library_remove', { path: id }); }
  async removePath(id: string, path: string) { await invoke<void>('library_remove', { path: `${id}/${path}` }).catch(() => {}); }
}

// ---------- browser: IndexedDB ----------
// A browser keeps one value of at most about 127 MB (Chromium's limit); a
// bigger put aborts the whole transaction. A million-vertex project is
// bigger than that, so a big file is kept in parts of PART bytes: its own
// key holds where the parts are, each part a key of its own after it.

/** bytes in one stored part: well under the browser's limit on one value */
export const PART = 32 * 1024 * 1024;
interface Parts { parts: number; size: number }
const isParts = (v: unknown): v is Parts => !!v && typeof v === 'object' && !(v instanceof ArrayBuffer) && !ArrayBuffer.isView(v) && typeof (v as Parts).parts === 'number';
const partKey = (key: string, k: number) => `${key}#part${k}`;
/** the keys of a file's parts */
const partsOf = (key: string) => IDBKeyRange.bound(`${key}#part`, `${key}#part\uffff`);

class BrowserStore implements LibraryStore {
  readonly kind = 'browser' as const;
  private db: Promise<IDBDatabase> | null = null;
  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('model-painter-library', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('meta', { keyPath: 'id' });
        db.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('the browser would not open its storage'));
    }));
  }
  /**
   * One transaction: `fn` asks for what it needs (it may ask for more as
   * answers come), and its result is what `done` gives once everything is
   * written. When a request fails the transaction is undone, and the error
   * is the browser's own reason (such as a value too large), not a later
   * request's complaint that the transaction has finished.
   */
  private async tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => (() => T) | IDBRequest<T> | void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let result: (() => T) | IDBRequest<T> | void;
      let thrown: unknown = null;
      try { result = fn(t); } catch (e) { thrown = e; try { t.abort(); } catch { /* already over */ } }
      t.oncomplete = () => resolve(typeof result === 'function' ? result() : result ? result.result : (undefined as T));
      t.onabort = () => reject(t.error ?? thrown ?? new Error('the browser\'s storage is full or blocked'));
    });
  }
  /** writes one file: as it is, or in parts when big; any parts of an earlier, bigger copy go */
  private put(fs: IDBObjectStore, key: string, data: Uint8Array) {
    fs.delete(partsOf(key));
    if (data.byteLength <= PART) { fs.put(data.byteOffset || data.byteLength !== data.buffer.byteLength ? data.slice() : data, key); return; }
    const parts = Math.ceil(data.byteLength / PART);
    // slices, not views: a view would store the whole buffer under it
    for (let k = 0; k < parts; k++) fs.put(data.slice(k * PART, Math.min(data.byteLength, (k + 1) * PART)), partKey(key, k));
    fs.put({ parts, size: data.byteLength } satisfies Parts, key);
  }
  /** reads one file, joining its parts; `done` gets it (null when there is none) */
  private get(fs: IDBObjectStore, key: string, done: (v: Uint8Array | null) => void) {
    const head = fs.get(key);
    head.onsuccess = () => {
      const v = head.result as ArrayBuffer | Uint8Array | Parts | undefined;
      if (!v) { done(null); return; }
      if (!isParts(v)) { done(v instanceof Uint8Array ? v : new Uint8Array(v)); return; }
      const out = new Uint8Array(v.size);
      let left = v.parts, broken = false;
      for (let k = 0; k < v.parts; k++) {
        const r = fs.get(partKey(key, k));
        r.onsuccess = () => {
          const p = r.result as ArrayBuffer | Uint8Array | undefined;
          if (!p || k * PART + p.byteLength > v.size) broken = true;
          else out.set(p instanceof Uint8Array ? p : new Uint8Array(p), k * PART);
          if (--left === 0) done(broken ? null : out);
        };
      }
    };
  }
  async where() { return 'this browser'; }
  async list() { return (await this.tx<unknown[]>(['meta'], 'readonly', (t) => t.objectStore('meta').getAll())).filter(validMeta); }
  async read(id: string, name: string) {
    return this.tx<Uint8Array | null>(['files'], 'readonly', (t) => {
      let out: Uint8Array | null = null;
      this.get(t.objectStore('files'), `${id}/${name}`, (v) => { out = v; });
      return () => out;
    });
  }
  async save(meta: ProjectMeta, files: Record<string, Uint8Array>) {
    await this.tx(['meta', 'files'], 'readwrite', (t) => {
      const fs = t.objectStore('files');
      for (const [name, data] of Object.entries(files)) this.put(fs, `${meta.id}/${name}`, data);
      t.objectStore('meta').put(meta);
    });
  }
  async rename(id: string, from: string, to: string) {
    await this.tx(['files'], 'readwrite', (t) => {
      const fs = t.objectStore('files');
      this.get(fs, `${id}/${from}`, (data) => {
        if (!data) return;
        this.put(fs, `${id}/${to}`, data);
        fs.delete(`${id}/${from}`);
        fs.delete(partsOf(`${id}/${from}`));
      });
    });
  }
  async remove(id: string) {
    await this.tx(['meta', 'files'], 'readwrite', (t) => {
      t.objectStore('meta').delete(id);
      t.objectStore('files').delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`));
    });
  }
  async removePath(id: string, path: string) {
    await this.tx(['files'], 'readwrite', (t) => {
      const fs = t.objectStore('files');
      fs.delete(`${id}/${path}`);
      fs.delete(partsOf(`${id}/${path}`));
      fs.delete(IDBKeyRange.bound(`${id}/${path}/`, `${id}/${path}/\uffff`));
    });
  }
}

let store: LibraryStore | null = null;
export function libraryStore(): LibraryStore {
  return (store ??= desktop ? new DesktopStore() : new BrowserStore());
}
