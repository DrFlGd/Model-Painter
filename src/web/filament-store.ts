// Where the page keeps "My filaments" and finds the catalogue: in the desktop
// app the list is my-filaments.json in the library folder (through the
// library's own commands, library.rs), so it is backed up and moved with the
// projects; in a browser it is in the page's local storage. The catalogue
// (public/filament-catalogue.json) is fetched the first time it is wanted.
// Also the slicers' filament presets: read from where Bambu Studio and
// OrcaSlicer keep them (desktop), or from files the person picks.

import { desktop, pickFile, readFile } from './desktop.ts';
import { filamentFromPreset, readCatalogue, readFilaments, writeFilaments, type Catalogue, type Filament, type PackedCatalogue } from '../core/filaments.ts';

const FILE = 'my-filaments.json';
const KEY = 'model-painter-filaments';

async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args as never, headers ? { headers } : undefined);
}

const bytes = (v: unknown): Uint8Array => (v instanceof ArrayBuffer ? new Uint8Array(v) : v instanceof Uint8Array ? v : new Uint8Array(v as number[]));

/** My filaments as last kept (none when nothing is kept yet). */
export async function loadFilaments(): Promise<Filament[]> {
  if (desktop) {
    try { return readFilaments(new TextDecoder().decode(bytes(await invoke('library_read', { path: FILE })))); } catch { return []; }
  }
  try { return readFilaments(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
}

export async function saveFilaments(list: readonly Filament[]): Promise<void> {
  const text = writeFilaments(list);
  if (desktop) { await invoke('library_write', new TextEncoder().encode(text), { 'x-path': FILE }); return; }
  localStorage.setItem(KEY, text);
}

let catalogue: Promise<Catalogue> | null = null;
/** The catalogue of every brand's filaments (fetched once). */
export function loadCatalogue(): Promise<Catalogue> {
  return (catalogue ??= fetch(new URL('filament-catalogue.json', document.baseURI))
    .then((r) => { if (!r.ok) throw new Error(`the filament list couldn't be read (${r.status})`); return r.json(); })
    .then((p: PackedCatalogue) => readCatalogue(p))
    .catch((e) => { catalogue = null; throw e; }));
}

export interface PresetRead { filaments: Filament[]; files: number; skipped: number }

/** The filament presets made in Bambu Studio and OrcaSlicer on this computer (desktop only). */
export async function slicerPresets(): Promise<PresetRead> {
  const found = await invoke<{ slicer: 'bambu' | 'orca'; file: string; text: string }[]>('slicer_presets');
  const filaments: Filament[] = [];
  for (const p of found) { const f = filamentFromPreset(p.text, p.file, p.slicer); if (f) filaments.push(f); }
  return { filaments, files: found.length, skipped: found.length - filaments.length };
}

/** Preset files the person picks (a JSON from a slicer's filament folder, or an exported preset). */
export async function pickPresets(): Promise<PresetRead | null> {
  const texts: { name: string; text: string }[] = [];
  if (desktop) {
    const path = await pickFile('Choose a filament preset (.json)', [{ name: 'Filament presets', extensions: ['json'] }]);
    if (!path) return null;
    texts.push({ name: path, text: new TextDecoder().decode(await readFile(path)) });
  } else {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.multiple = true;
    const files = await new Promise<File[]>((resolve) => {
      input.onchange = () => resolve([...(input.files ?? [])]);
      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
    if (!files.length) return null;
    for (const f of files) texts.push({ name: f.name, text: await f.text() });
  }
  const filaments: Filament[] = [];
  for (const t of texts) {
    const slicer = /orca/i.test(t.text) || /orca/i.test(t.name) ? 'orca' : 'bambu';
    const f = filamentFromPreset(t.text, t.name, slicer);
    if (f) filaments.push(f);
  }
  return { filaments, files: texts.length, skipped: texts.length - filaments.length };
}
