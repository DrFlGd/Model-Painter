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
  private async tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = fn(t);
      let out: T;
      if (req) req.onsuccess = () => { out = req.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('the browser\'s storage is full or blocked'));
    });
  }
  async where() { return 'this browser'; }
  async list() { return (await this.tx<unknown[]>(['meta'], 'readonly', (t) => t.objectStore('meta').getAll())).filter(validMeta); }
  async read(id: string, name: string) {
    const v = await this.tx<ArrayBuffer | Uint8Array | undefined>(['files'], 'readonly', (t) => t.objectStore('files').get(`${id}/${name}`));
    return v ? (v instanceof Uint8Array ? v : new Uint8Array(v)) : null;
  }
  async save(meta: ProjectMeta, files: Record<string, Uint8Array>) {
    await this.tx(['meta', 'files'], 'readwrite', (t) => {
      const fs = t.objectStore('files');
      for (const [name, data] of Object.entries(files)) fs.put(data, `${meta.id}/${name}`);
      t.objectStore('meta').put(meta);
    });
  }
  async rename(id: string, from: string, to: string) {
    const data = await this.read(id, from);
    if (!data) return;
    await this.tx(['files'], 'readwrite', (t) => {
      const fs = t.objectStore('files');
      fs.put(data, `${id}/${to}`);
      fs.delete(`${id}/${from}`);
    });
  }
  async remove(id: string) {
    await this.tx(['meta', 'files'], 'readwrite', (t) => {
      t.objectStore('meta').delete(id);
      t.objectStore('files').delete(IDBKeyRange.bound(`${id}/`, `${id}/￿`));
    });
  }
  async removePath(id: string, path: string) {
    await this.tx(['files'], 'readwrite', (t) => {
      const fs = t.objectStore('files');
      fs.delete(`${id}/${path}`);
      fs.delete(IDBKeyRange.bound(`${id}/${path}/`, `${id}/${path}/￿`));
    });
  }
}

let store: LibraryStore | null = null;
export function libraryStore(): LibraryStore {
  return (store ??= desktop ? new DesktopStore() : new BrowserStore());
}
