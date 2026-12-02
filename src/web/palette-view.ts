// Suggest a palette: a few palettes of 4 to 8 filaments for the model, from
// what its paint covers (or, before it is painted, its textures' pixels) and
// the filaments the person owns (palette-suggest.ts). Choosing one shows the
// model in it at once; Use applies it in one step (undone together).

import { dialog, h, hex } from './prepare-image.ts';
import { loadCatalogue } from './filament-store.ts';
import { myFilaments } from './filaments-view.ts';
import { remapTo, samplesFromPalette, samplesFromPixels, suggestPalettes, type PaletteOption, type Sample } from '../core/palette-suggest.ts';
import type { Picture } from '../core/texpaint.ts';
import type { RGB } from '../core/colour.ts';
import type { CatalogueEntry } from '../core/filaments.ts';

export interface PaletteHost {
  palette(): RGB[];
  names(): string[];
  /** the area each palette colour covers, when the model is painted */
  areas(): Float64Array | null;
  /** the model's textures */
  pictures(): (Picture | null)[];
  /** shows the paint in these colours for a moment (null: as it is) */
  preview(colours: RGB[] | null): void;
  /** the new palette, the paint's colours moved by `map[old] = new`, in one undo step */
  apply(colours: RGB[], names: string[], map: number[]): void;
  status(text: string): void;
}

/** The model's colours: its paint's areas, else its textures' pixels (about 250,000 of them at most). */
function samplesOf(host: PaletteHost): { samples: Sample[]; from: string } {
  const areas = host.areas();
  if (areas && areas.some((a, i) => i > 0 && a > 0)) return { samples: samplesFromPalette(host.palette(), areas), from: 'the paint' };
  const pics = host.pictures().filter((p): p is Picture => !!p);
  if (!pics.length) return { samples: [], from: '' };
  const total = pics.reduce((a, p) => a + p.width * p.height, 0);
  const step = Math.max(1, Math.floor(total / 250000));
  const all = new Map<string, Sample>();
  for (const p of pics) for (const s of samplesFromPixels(p.data, step)) {
    const k = s.rgb.join(',');
    const e = all.get(k);
    if (e) e.weight += s.weight; else all.set(k, { rgb: s.rgb, weight: s.weight });
  }
  return { samples: [...all.values()], from: pics.length === 1 ? 'its texture' : 'its textures' };
}

export async function suggestPalette(host: PaletteHost): Promise<void> {
  const { samples, from } = samplesOf(host);
  if (!samples.length) { host.status('Paint the model, or open one with textures, to have palettes suggested.'); return; }
  const mine = await myFilaments();
  let catalogue: CatalogueEntry[] = [];
  try { catalogue = (await loadCatalogue()).entries; } catch { /* names from the colours */ }
  const old = host.palette();
  let count = 0;
  let options: PaletteOption[] = [];
  let chosen = -1;
  const d = dialog('Suggest a palette', false, () => host.preview(null));
  d.element.id = 'palette-dialog';
  const list = h('div', { class: 'pal-options' });
  const countSel = h('select', { 'aria-label': 'Colours', id: 'pal-count', onchange: () => { count = Number(countSel.value); make(); } },
    h('option', { value: '0' }, 'As many as suit it'), ...[4, 5, 6, 7, 8].map((n) => h('option', { value: String(n) }, `${n} colours`)));
  const use = h('button', { type: 'button', class: 'primary', id: 'pal-use', disabled: true }, 'Use this palette');
  const previewOf = (o: PaletteOption) => { const map = remapTo(old, o.colours); return old.map((_, i) => o.colours[map[i]]); };
  const make = () => {
    options = suggestPalettes(samples, mine, catalogue, { count, min: 4, max: 8 });
    chosen = -1;
    use.disabled = true;
    host.preview(null);
    list.replaceChildren(...options.map((o, i) => h('button', {
      type: 'button', class: 'pal-option', 'data-key': o.key, onclick: (e: Event) => {
        chosen = i;
        for (const b of list.querySelectorAll('.pal-option')) b.classList.toggle('active', b === e.currentTarget);
        host.preview(previewOf(o));
        use.disabled = false;
      },
    },
    h('b', null, o.title),
    h('span', { class: 'pal-swatches' }, ...o.colours.map((c, k) => h('i', { style: { background: hex(c) }, title: `${k + 1}: ${o.names[k]}` }))),
    h('small', { class: 'muted' }, `${o.about} About ΔE ${o.error.toFixed(1)} from the model's colours.`))));
    if (!mine.length) list.append(h('p', { class: 'small muted' }, 'Add your filaments under Filaments → My filaments to get a palette of only those.'));
  };
  use.onclick = () => {
    const o = options[chosen];
    if (!o) return;
    host.preview(null);
    host.apply(o.colours.map((c) => [c[0], c[1], c[2]] as RGB), o.names.slice(), remapTo(old, o.colours));
    host.status(`The palette is now ${o.title.toLowerCase()}: ${o.colours.length} colours. Undo brings the old one back.`);
    d.close();
  };
  d.body.append(h('p', { class: 'small muted' }, `From ${from}. Pick one to see the model in it; the paint keeps its shapes, each colour taking the nearest of the new ones.`),
    h('div', { class: 'field' }, h('span', null, 'Colours'), countSel), list);
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), use);
  make();
}
