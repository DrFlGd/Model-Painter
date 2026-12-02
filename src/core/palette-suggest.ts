// Palettes of 4 to 8 filaments suggested for a model, from how much of it
// each colour covers (its paint, or its textures' pixels): one true to the
// texture, one of strongly different colours, and one only from filaments
// the person owns. Colours are compared in Oklab, the same ΔE as
// filaments.ts. Pure.

import { oklab, toHex, type RGB } from './colour.ts';
import { filamentName } from './colour-name.ts';
import { deltaE, filamentLabel, nearest, type CatalogueEntry, type Filament } from './filaments.ts';
import { parseHex } from './colour.ts';

/** A colour of the model and how much of it shows (any unit: area, pixels). */
export interface Sample { rgb: RGB; weight: number }

export interface PaletteOption {
  key: 'true' | 'contrast' | 'owned';
  title: string;
  about: string;
  colours: RGB[];
  names: string[];
  /** the average ΔE from the model's colours to their nearest in this palette */
  error: number;
  /** filaments the colours are (owned option), by colour */
  filaments?: (Filament | null)[];
}

const lab = (c: RGB) => oklab(c[0] / 255, c[1] / 255, c[2] / 255, [0, 0, 0]) as number[];
const d2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** Oklab back to sRGB 0..255 (for the middles k-means finds). */
export function fromOklab(L: number, a: number, b: number): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const B = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const enc = (x: number) => { const v = Math.max(0, Math.min(1, x)); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); };
  return [enc(R), enc(G), enc(B)];
}

/** The palette's colours with their painted areas, as samples. */
export function samplesFromPalette(palette: RGB[], areas: ArrayLike<number>): Sample[] {
  return palette.map((rgb, i) => ({ rgb, weight: areas[i] ?? 0 })).filter((s) => s.weight > 0);
}

/** A picture's pixels (RGBA) binned in a 5-bit colour cube, as samples; transparent pixels left out. */
export function samplesFromPixels(data: ArrayLike<number>, step = 1): Sample[] {
  const bins = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4 * step) {
    if (data[i + 3] < 128) continue;
    const k = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  return [...bins].map(([k, w]) => ({ rgb: [((k >> 10) << 3) + 4, (((k >> 5) & 31) << 3) + 4, ((k & 31) << 3) + 4] as RGB, weight: w }));
}

/** Weighted k-means in Oklab, started from the heaviest sample and then the farthest (weighted) ones: the middles and the samples' groups. */
export function kmeans(samples: readonly Sample[], k: number, rounds = 20): { centres: number[][]; group: Int32Array; weights: number[] } {
  const L = samples.map((s) => lab(s.rgb)), W = samples.map((s) => s.weight);
  const n = samples.length;
  k = Math.max(1, Math.min(k, n));
  const centres: number[][] = [];
  let first = 0;
  for (let i = 1; i < n; i++) if (W[i] > W[first]) first = i;
  centres.push(L[first].slice());
  const near = L.map((p) => d2(p, centres[0]));
  while (centres.length < k) {
    let best = -1, score = -1;
    for (let i = 0; i < n; i++) { const s = near[i] * Math.sqrt(W[i]); if (s > score) { score = s; best = i; } }
    if (best < 0 || near[best] <= 1e-12) break;
    centres.push(L[best].slice());
    for (let i = 0; i < n; i++) near[i] = Math.min(near[i], d2(L[i], L[best]));
  }
  const group = new Int32Array(n);
  let weights: number[] = [];
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      let g = 0, bd = Infinity;
      for (let c = 0; c < centres.length; c++) { const d = d2(L[i], centres[c]); if (d < bd) { bd = d; g = c; } }
      if (group[i] !== g) { group[i] = g; moved = true; }
    }
    const sum = centres.map(() => [0, 0, 0]);
    weights = centres.map(() => 0);
    for (let i = 0; i < n; i++) { const g = group[i]; for (let d = 0; d < 3; d++) sum[g][d] += L[i][d] * W[i]; weights[g] += W[i]; }
    for (let c = 0; c < centres.length; c++) if (weights[c] > 0) centres[c] = sum[c].map((v) => v / weights[c]);
    if (!moved && r > 0) break;
  }
  return { centres, group, weights };
}

/** The average ΔE, by weight, from each sample to its nearest colour. */
export function paletteError(samples: readonly Sample[], colours: readonly RGB[]): number {
  if (!samples.length || !colours.length) return 0;
  let sum = 0, total = 0;
  for (const s of samples) {
    let best = Infinity;
    for (const c of colours) best = Math.min(best, deltaE(s.rgb, c));
    sum += best * s.weight; total += s.weight;
  }
  return total > 0 ? sum / total : 0;
}

/** How many colours suit the samples, between `min` and `max`: the fewest after which another adds little. */
export function colourCount(samples: readonly Sample[], min = 4, max = 8): number {
  const distinct = samples.length;
  if (distinct <= min) return Math.max(1, distinct);
  let prev = Infinity;
  for (let k = min; k <= max; k++) {
    if (k >= distinct) return distinct;
    const { centres } = kmeans(samples, k);
    const err = paletteError(samples, centres.map((c) => fromOklab(c[0], c[1], c[2])));
    if (err < 2.5) return k;
    if (prev - err < 0.4) return Math.max(min, k - 1);
    prev = err;
  }
  return max;
}

/** Colours in order of how much they cover, the most first (colour 1 is the object's own filament, and best the commonest). */
function byCover(colours: RGB[], samples: readonly Sample[], extra: unknown[][] = []): void {
  const cover = colours.map(() => 0);
  for (const s of samples) {
    let g = 0, bd = Infinity;
    colours.forEach((c, i) => { const d = deltaE(s.rgb, c); if (d < bd) { bd = d; g = i; } });
    cover[g] += s.weight;
  }
  const order = colours.map((_, i) => i).sort((a, b) => cover[b] - cover[a]);
  const sorted = order.map((i) => colours[i]);
  colours.splice(0, colours.length, ...sorted);
  for (const list of extra) { const s = order.map((i) => list[i]); list.splice(0, list.length, ...s); }
}

/** A name for a colour: its catalogue filament's when one is very close, else the colour in words. */
function nameOf(c: RGB, catalogue: readonly CatalogueEntry[]): string {
  const [m] = catalogue.length ? nearest(c, catalogue, 1) : [];
  return m && m.dE < 3 ? filamentLabel(m.item) : filamentName(c);
}

export interface SuggestOptions {
  /** the number of colours; 0: as many as suit the model (4 to 8) */
  count: number;
  min: number;
  max: number;
}

/**
 * The palettes suggested for samples of a model's colours. `owned`: the
 * person's filaments (the third option needs two or more). `catalogue`:
 * names colours that match a filament closely.
 */
export function suggestPalettes(samples: readonly Sample[], owned: readonly Filament[], catalogue: readonly CatalogueEntry[] = [], options: Partial<SuggestOptions> = {}): PaletteOption[] {
  const o: SuggestOptions = { count: 0, min: 4, max: 8, ...options };
  const live = samples.filter((s) => s.weight > 0);
  if (!live.length) return [];
  const k = o.count > 0 ? Math.min(o.count, live.length) : colourCount(live, o.min, o.max);
  const out: PaletteOption[] = [];

  // true to the texture: the middles of k groups
  const km = kmeans(live, k);
  const truthful = km.centres.map((c) => fromOklab(c[0], c[1], c[2]));
  byCover(truthful, live);
  out.push({ key: 'true', title: 'True to the texture', about: `${truthful.length} colours as near as can be to the model's own.`, colours: truthful, names: truthful.map((c) => nameOf(c, catalogue)), error: paletteError(live, truthful) });

  // high contrast: from twice as many groups, the ones farthest apart (the commonest first)
  const wide = kmeans(live, Math.min(live.length, k * 2));
  const cand = wide.centres.map((c, i) => ({ lab: c, w: wide.weights[i] })).filter((c) => c.w > 0);
  const chosen: typeof cand = [];
  if (cand.length) {
    chosen.push(cand.reduce((a, b) => (b.w > a.w ? b : a)));
    while (chosen.length < Math.min(k, cand.length)) {
      let best = -1, score = -1;
      cand.forEach((c, i) => {
        if (chosen.includes(c)) return;
        const near = Math.min(...chosen.map((x) => Math.sqrt(d2(x.lab, c.lab))));
        const s = near * Math.pow(c.w, 0.2);
        if (s > score) { score = s; best = i; }
      });
      if (best < 0) break;
      chosen.push(cand[best]);
    }
  }
  // pushed a little apart: more saturated, as strong colours read best from across a room
  const contrast = chosen.map((c) => fromOklab(c.lab[0], c.lab[1] * 1.15, c.lab[2] * 1.15));
  byCover(contrast, live);
  out.push({ key: 'contrast', title: 'High contrast', about: 'Colours as different from each other as the model allows, a little stronger, so details stand out.', colours: contrast, names: contrast.map((c) => nameOf(c, catalogue)), error: paletteError(live, contrast) });

  // only my filaments: the set that covers the samples best (greedy, then one swap at a time)
  if (owned.length >= 2) {
    const kk = Math.min(k, owned.length);
    const ownedRgb = owned.map((f) => parseHex(f.hex));
    const cost = (set: number[]) => paletteError(live, set.map((i) => ownedRgb[i]));
    let set: number[] = [];
    while (set.length < kk) {
      let best = -1, bc = Infinity;
      for (let i = 0; i < owned.length; i++) {
        if (set.includes(i)) continue;
        const c = cost([...set, i]);
        if (c < bc) { bc = c; best = i; }
      }
      if (best < 0) break;
      set.push(best);
    }
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (let j = 0; j < set.length; j++) for (let i = 0; i < owned.length; i++) {
        if (set.includes(i)) continue;
        const trial = set.slice(); trial[j] = i;
        if (cost(trial) < cost(set) - 1e-9) { set = trial; improved = true; }
      }
      if (!improved) break;
    }
    const colours = set.map((i) => ownedRgb[i]);
    const fils = set.map((i) => owned[i]);
    byCover(colours, live, [fils]);
    out.push({ key: 'owned', title: 'Only filaments I own', about: `${colours.length} of your filaments, the ones nearest the model's colours.`, colours, names: fils.map((f) => filamentLabel(f)), error: paletteError(live, colours), filaments: fils });
  }
  return out;
}

/** For each old palette colour, the new colour nearest it: the paint keeps its regions, each in the new colour. */
export function remapTo(old: readonly RGB[], next: readonly RGB[]): number[] {
  return old.map((c) => {
    let best = 0, bd = Infinity;
    next.forEach((n, i) => { const d = deltaE(c, n); if (d < bd) { bd = d; best = i; } });
    return best;
  });
}

export const hexes = (colours: readonly RGB[]) => colours.map(toHex);
