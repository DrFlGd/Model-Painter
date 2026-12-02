// Open in slicer (desktop only): the painted 3MF written to a folder of the
// system's temporary files and opened in Bambu Studio, OrcaSlicer or
// PrusaSlicer, found where they install (and, on Windows, in the registry),
// or picked by hand once and remembered (src-tauri/src/slicers.rs). A browser
// can't start another program: there the button says to save the 3MF and
// open it in the slicer.

import { desktop } from './desktop.ts';
import { dialog, h } from './prepare-image.ts';

export interface Slicer { id: 'bambu' | 'orca' | 'prusa'; name: string; path: string; picked: boolean }

const KNOWN: [Slicer['id'], string][] = [['bambu', 'Bambu Studio'], ['orca', 'OrcaSlicer'], ['prusa', 'PrusaSlicer']];
const KEY = 'model-painter-slicer';

async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args as never, headers ? { headers } : undefined);
}

/** The slicers on this computer (and lets the desktop app start them). */
export function findSlicers(): Promise<Slicer[]> {
  return desktop ? invoke<Slicer[]>('slicer_list') : Promise.resolve([]);
}

/** The slicer chosen last, if it is still there. */
export function chosenSlicer(found: readonly Slicer[]): Slicer | null {
  let id = '';
  try { id = localStorage.getItem(KEY) ?? ''; } catch { /* none */ }
  return found.find((s) => s.id === id) ?? found[0] ?? null;
}

function wasChosen(s: Slicer): boolean {
  try { return localStorage.getItem(KEY) === s.id; } catch { return false; }
}

function remember(id: string) { try { localStorage.setItem(KEY, id); } catch { /* not kept */ } }

/**
 * Opens the bytes of a 3MF in a slicer: the one chosen last, else the person
 * chooses (or finds one by hand). The path written, or null when nothing was
 * opened. `ask`: let the person choose even when one was chosen before.
 */
export async function openInSlicer(file: string, make: () => Promise<Uint8Array>, ask = false): Promise<string | null> {
  if (!desktop) { explain(); return null; }
  const found = await findSlicers();
  const last = ask ? null : chosenSlicer(found);
  const s = last && !ask && wasChosen(last) ? last : await choose(found);
  if (!s) return null;
  remember(s.id);
  const bytes = await make();
  return invoke<string>('slicer_open', bytes, { 'x-slicer': encodeURIComponent(s.id), 'x-name': encodeURIComponent(file) });
}

/** The person picks a slicer, found or found by hand. */
function choose(found: Slicer[]): Promise<Slicer | null> {
  return new Promise((resolve) => {
    let answer: Slicer | null = null;
    const d = dialog('Open in slicer', false, () => resolve(answer));
    d.element.id = 'slicer-dialog';
    const list = h('div', { class: 'slicer-list' });
    const render = () => list.replaceChildren(...KNOWN.map(([id, name]) => {
      const s = found.find((x) => x.id === id);
      return h('div', { class: 'slicer-row' },
        h('span', null, h('b', null, name), h('small', { class: 'block muted' }, s ? `${s.path}${s.picked ? ' (picked by hand)' : ''}` : 'Not found on this computer')),
        s ? h('button', { type: 'button', class: 'primary', 'data-slicer': id, onclick: () => { answer = s; d.close(); } }, 'Open in it') : '',
        h('button', {
          type: 'button', onclick: async () => {
            try {
              const got = await invoke<Slicer | null>('slicer_pick', { id });
              if (got) { found = [...found.filter((x) => x.id !== id), got]; render(); }
            } catch (e) { list.append(h('p', { class: 'warn small' }, String(e))); }
          },
        }, s ? 'Another…' : 'Find it…'));
    }));
    render();
    d.body.append(h('p', { class: 'small muted' }, 'The 3MF is written to a folder of temporary files and opened in the slicer, with its paint and filament names. Save it too if you want to keep it.'), list);
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'));
  });
}

/** In a browser: what to do instead. */
export function explain(): void {
  const d = dialog('Open in slicer', false, () => {});
  d.element.id = 'slicer-dialog';
  d.body.append(h('p', null, 'A web page can\'t start another program. Save the painted 3MF and open it in Bambu Studio, OrcaSlicer or PrusaSlicer (or drag it onto the slicer\'s window).'),
    h('p', { class: 'small muted' }, 'The desktop app opens it in the slicer in one step.'));
  d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'OK'));
}
