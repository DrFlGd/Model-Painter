// Choosing the mixes to paint a model in: of the recipes a mixing printer
// can print (recipes.ts), the K (8 to 64) that together stand closest to the
// model's colours. Each colour of the surface counts by its area (raised for
// small, colourful areas by vivid, as for a normal palette), and the cost of
// a choice is the sum over the colours of weight × CIEDE2000 to the nearest
// mix chosen. Greedy first: add the mix that lowers the cost most, until K
// or until no mix helps; then swap a chosen mix for one not chosen while that
// lowers it (as the P3C kit's README describes). The colours picked to keep
// bring their nearest mix in, and it stays. The five spools on their own can
// be chosen too. Two colours that want the same mix share it. Pure.

import { deltaE2000, labOf, labOfRgb, type Lab } from './cielab.ts';
import { MAX_MIXES, ROLES, spoolId, type Recipe, type Spools } from './recipes.ts';
import { parseHex, toHex } from '../colour.ts';
import { surfaceColours, type OnlyMaterials, type PaintInput, type Progress, type SurfaceColours, type TextureSettings } from '../texpaint.ts';

export const MIN_MIXES = 8;
export const DEFAULT_MIXES = 32;
/** surface colours are gathered into cells of this many levels a channel before choosing, to keep the search small */
const TARGET_LEVELS = 16;
/** and into coarser cells when there are more than this many */
const MAX_TARGETS = 1200;

export interface MixOptions {
  /** how many mixes, MIN_MIXES to MAX_MIXES */
  count: number;
  /** the spools on their own may be chosen too */
  pure: boolean;
  /** the spools' colours */
  spools: Spools;
  /** "#rrggbb" colours picked to keep: their nearest mix is always in */
  keep: string[];
}

/** One colour of a mixing palette: a mix, or a spool on its own. */
export interface MixEntry {
  /** the recipe id ("C40-Y45-W15"), or a spool's ("C100") */
  id: string;
  /** "#RRGGBB" as it is shown */
  hex: string;
  lab: Lab;
  /** share of the surface nearest it */
  coverage: number;
  /** brought in by a colour picked to keep */
  picked: boolean;
}

/** A colour to stand for, as CIELAB with its weight. */
export interface Target { lab: Lab; weight: number }

/**
 * The candidates (by index) that minimise Σ weight × CIEDE2000 to the
 * nearest chosen, at most `k` of them: `forced` first and always kept, then
 * greedy additions, then swaps while they help. Fewer than `k` when no more
 * would lower the cost.
 */
export function chooseMixes(targets: Target[], candidates: Lab[], k: number, forced: number[] = []): number[] {
  const n = targets.length, r = candidates.length;
  const chosen = [...new Set(forced.filter((i) => i >= 0 && i < r))];
  if (!n || !r) return chosen;
  const D = new Float32Array(n * r);
  for (let i = 0; i < n; i++) {
    const t = targets[i].lab;
    for (let j = 0; j < r; j++) { const c = candidates[j]; D[i * r + j] = deltaE2000(t[0], t[1], t[2], c[0], c[1], c[2]); }
  }
  const w = targets.map((t) => Math.max(0, t.weight));
  const BIG = 1e6;
  const best = new Float64Array(n).fill(BIG);
  for (const j of chosen) for (let i = 0; i < n; i++) best[i] = Math.min(best[i], D[i * r + j]);
  const inSet = new Uint8Array(r);
  for (const j of chosen) inSet[j] = 1;
  const fixed = new Set(chosen);
  // greedy: the candidate that lowers the cost most, while one does
  while (chosen.length < k) {
    let at = -1, gain = 1e-9;
    for (let j = 0; j < r; j++) {
      if (inSet[j]) continue;
      let g = 0;
      for (let i = 0; i < n; i++) { const d = D[i * r + j]; if (d < best[i]) g += w[i] * (best[i] - d); }
      if (g > gain) { gain = g; at = j; }
    }
    if (at < 0) break;
    chosen.push(at); inSet[at] = 1;
    for (let i = 0; i < n; i++) best[i] = Math.min(best[i], D[i * r + at]);
  }
  // swaps: each chosen mix (not forced) for the one not chosen that lowers the cost most, while any does
  const near = new Int32Array(n), first = new Float64Array(n), second = new Float64Array(n);
  const settle = () => {
    for (let i = 0; i < n; i++) {
      let a = BIG, b = BIG, at = -1;
      for (const j of chosen) { const d = D[i * r + j]; if (d < a) { b = a; a = d; at = j; } else if (d < b) b = d; }
      first[i] = a; second[i] = b; near[i] = at;
    }
  };
  for (let pass = 0; pass < 12; pass++) {
    settle();
    let improved = false;
    for (let s = 0; s < chosen.length; s++) {
      const out = chosen[s];
      if (fixed.has(out)) continue;
      // the cost of taking `out` away, then what each candidate would win back
      let bestJ = -1, bestDelta = -1e-9;
      for (let j = 0; j < r; j++) {
        if (inSet[j]) continue;
        let delta = 0;
        for (let i = 0; i < n; i++) {
          const without = near[i] === out ? second[i] : first[i];
          const d = D[i * r + j];
          delta += w[i] * ((d < without ? d : without) - first[i]);
        }
        if (delta < bestDelta) { bestDelta = delta; bestJ = j; }
      }
      if (bestJ >= 0) {
        inSet[out] = 0; inSet[bestJ] = 1; chosen[s] = bestJ;
        improved = true;
        settle();
      }
    }
    if (!improved) break;
  }
  // a mix no colour is nearest any more (greedy took it before the ones that replaced it) goes
  settle();
  const nearest = new Set(near);
  return chosen.filter((j) => fixed.has(j) || nearest.has(j));
}

/** The surface colours gathered into fewer cells (each the weighted mean of its colours, in CIELAB). */
export function gatherTargets(colours: SurfaceColours, q = TARGET_LEVELS): { targets: Target[]; area: number[] } {
  const cells = new Map<number, { L: number; a: number; b: number; w: number; area: number; sum: number }>();
  const lab = [0, 0, 0];
  const n = colours.area.length;
  for (let i = 0; i < n; i++) {
    const r = colours.rgb[i * 3], g = colours.rgb[i * 3 + 1], b = colours.rgb[i * 3 + 2];
    const key = (Math.min(q - 1, (r * q) | 0) * q + Math.min(q - 1, (g * q) | 0)) * q + Math.min(q - 1, (b * q) | 0);
    labOf(r, g, b, lab);
    const wt = colours.weight[i];
    // each colour counts toward its cell's mean by its area, so a cell's colour is the colour it covers
    const m = Math.max(colours.area[i], 1e-12);
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { L: 0, a: 0, b: 0, w: 0, area: 0, sum: 0 }));
    c.L += lab[0] * m; c.a += lab[1] * m; c.b += lab[2] * m; c.sum += m;
    c.w += wt; c.area += colours.area[i];
  }
  const targets: Target[] = [], area: number[] = [];
  for (const c of cells.values()) {
    if (!(c.w > 0) && !(c.area > 0)) continue;
    targets.push({ lab: [c.L / c.sum, c.a / c.sum, c.b / c.sum], weight: c.w });
    area.push(c.area);
  }
  return { targets, area };
}

/** The candidates: every recipe, and the spools on their own when they may be chosen. */
function candidatesOf(recipes: Recipe[], o: MixOptions): { id: string; hex: string; lab: Lab }[] {
  const out = recipes.map((r) => ({ id: r.id, hex: r.hex, lab: r.lab }));
  if (o.pure) for (const role of ROLES) out.push({ id: spoolId(role), hex: toHex(parseHex(o.spools[role])), lab: labOfRgb(parseHex(o.spools[role])) });
  return out;
}

/**
 * The mixes for colours already gathered: the nearest candidate to each
 * colour picked is in, the rest chosen round them, each with the share of
 * the surface nearest it. Most used first.
 */
export function mixPalette(targets: Target[], area: number[], recipes: Recipe[], o: MixOptions): MixEntry[] {
  const cands = candidatesOf(recipes, o);
  if (!cands.length) throw new Error('No colour mixes to choose from');
  const labs = cands.map((c) => c.lab);
  const nearest = (lab: Lab) => {
    let at = 0, bd = Infinity;
    labs.forEach((c, j) => { const d = deltaE2000(lab[0], lab[1], lab[2], c[0], c[1], c[2]); if (d < bd) { bd = d; at = j; } });
    return at;
  };
  const forced: number[] = [];
  for (const h of o.keep) { try { const j = nearest(labOfRgb(parseHex(h))); if (!forced.includes(j)) forced.push(j); } catch { /* not a colour */ } }
  const k = Math.max(Math.min(Math.round(o.count) || DEFAULT_MIXES, MAX_MIXES), MIN_MIXES, Math.min(forced.length, MAX_MIXES));
  const chosen = chooseMixes(targets, labs, k, forced.slice(0, MAX_MIXES));
  // the share of the surface each takes, every colour to its nearest chosen
  const cover = new Float64Array(chosen.length);
  targets.forEach((t, i) => {
    let at = 0, bd = Infinity;
    chosen.forEach((j, c) => { const p = labs[j]; const d = deltaE2000(t.lab[0], t.lab[1], t.lab[2], p[0], p[1], p[2]); if (d < bd) { bd = d; at = c; } });
    cover[at] += area[i];
  });
  const total = cover.reduce((a, b) => a + b, 0) || 1;
  const entries = chosen.map((j, c) => ({ id: cands[j].id, hex: cands[j].hex, lab: cands[j].lab, coverage: cover[c] / total, picked: forced.includes(j) }));
  return entries.map((e, i) => ({ e, i })).sort((a, b) => b.e.coverage - a.e.coverage || a.i - b.i).map((x) => x.e);
}

/** The mixes that best paint the model's textures (in the worker); with `only`, those materials' textures alone. */
export function suggestMixes(input: PaintInput, settings: Partial<TextureSettings>, recipes: Recipe[], o: MixOptions, progress?: Progress, only?: OnlyMaterials): MixEntry[] {
  const colours = surfaceColours(input, settings, progress, only);
  progress?.(0.2, 'Choosing the mixes');
  let got = gatherTargets(colours);
  for (let q = TARGET_LEVELS - 2; got.targets.length > MAX_TARGETS && q >= 6; q -= 2) got = gatherTargets(colours, q);
  const { targets, area } = got;
  return mixPalette(targets, area, recipes, o);
}
