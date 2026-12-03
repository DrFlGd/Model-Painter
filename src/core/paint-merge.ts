// Merging paint made for some of a model's faces (one material's texture
// painted on its own: texpaint.ts with `only`) into the paint already on the
// model. The chosen faces take the new paint, colours and split-triangle
// codes; every other face keeps its colour and its code exactly as they were.
//
// The palettes are merged so the paint already there keeps its numbers: the
// model's colours stay where they are, a new colour identical to one of them
// takes its place, the other new colours come after, and the new paint's
// codes are rewritten for the colours' places in the merged palette (state =
// colour + 1, as paint-model.ts reads them; remapCode keeps every split). A
// slicer holds 16 colours: past that a new colour takes the nearest colour
// already there, and the merge says so.
//
// Colour mixing: a palette whose every colour is named for its recipe ("C40-
// Y45-W15", a spool alone "C100") is a mixing palette, saved as a Bambu
// mixing project of the five spools and up to 64 mixes. Two mixing palettes
// merge by recipe (one mix, one place), within 64 mixes (the spools always
// fit), the nearest by CIEDE2000 past that. A mixing palette and a plain one
// are not merged: the result could be saved neither for colour mixing (its
// plain colours are no mixes) nor as a plain 3MF (its mixes would take most
// of the 16 places), so the merge throws a PaintMergeError saying so. Pure.

import { oklab, toHex, type RGB } from './colour.ts';
import { codeMajority, remapCode, walkCode, CodeWriter } from './paint-tree.ts';
import { MAX_MIXES, parseRecipeId } from './mixing/recipes.ts';
import { deltaE2000, labOfRgb } from './mixing/cielab.ts';
import { MAX_COLOURS } from './paint-model.ts';

/** Paint over a whole model: every face's colour, the codes of the faces painted in part (state = colour + 1), and the colours. */
export interface PaintLayer {
  faceMaterial: ArrayLike<number>;
  codes: Map<number, string>;
  palette: RGB[];
  /** each colour's name ('' or missing for one named by its colour; a recipe id for a mix) */
  names?: string[];
}

export interface MergeOptions {
  /** most colours a plain palette may hold (MAX_COLOURS, 16: a slicer's filaments), or most mixes a mixing one (MAX_MIXES; the five spools always fit) */
  limit?: number;
}

/** How the new paint's colours went into the model's palette. */
export interface MergedPalette {
  palette: RGB[];
  names: string[];
  /** map[i]: the merged palette's colour the new paint's colour i became */
  map: number[];
  /** new colours identical to one already on the model, which they share */
  reused: number[];
  /** new colours put at the end of the palette */
  added: number[];
  /** new colours past the limit, and the nearest colour already there that each took */
  squeezed: { from: number; into: number }[];
  /** the palette is colour mixes */
  mixing: boolean;
  /** the limit the merge kept to */
  limit: number;
}

export interface MergedPaint extends MergedPalette {
  faceMaterial: Uint8Array;
  codes: Map<number, string>;
  /** faces that took the new paint */
  faces: number;
  /** said to the person: colours that did not fit */
  notes: string[];
}

/** A merge that cannot be made (a mixing palette with a plain one), in words for the person. */
export class PaintMergeError extends Error {
  constructor(message: string) { super(message); this.name = 'PaintMergeError'; }
}

const stateOf = (m: number) => m + 1;
const colourOf = (s: number) => Math.max(0, s - 1);

/** True when every colour of a palette is a colour mix or a spool, by its name. */
export const isMixingPalette = (palette: RGB[], names: string[] = []) => palette.length > 0 && palette.every((_, i) => !!parseRecipeId(names[i] ?? ''));

/** A mix's recipe id as it is compared ('' when it isn't one). */
const mixId = (name: string | undefined) => (parseRecipeId(name ?? '') ? (name ?? '').trim() : '');
const isSpool = (name: string | undefined) => parseRecipeId(name ?? '')?.roles.length === 1;

/** 1 for each face whose material is one of `only`: the faces a paint for those materials covers. */
export function materialFaces(faceMaterial: ArrayLike<number>, only: readonly number[]): Uint8Array {
  const keep = new Set(only);
  const out = new Uint8Array(faceMaterial.length);
  for (let f = 0; f < faceMaterial.length; f++) if (keep.has(faceMaterial[f])) out[f] = 1;
  return out;
}

/**
 * The new paint's colours merged into the model's: the model's first, in
 * their places and with their names; each new colour in the place of an
 * identical one (the same colour; for mixes the same recipe) or after them,
 * or past the limit in the place of the nearest. Throws a PaintMergeError
 * for a mixing palette with a plain one.
 */
export function mergePalettes(base: { palette: RGB[]; names?: string[] }, part: { palette: RGB[]; names?: string[] }, options: MergeOptions = {}): MergedPalette {
  if (!part.palette.length) throw new PaintMergeError('The new paint has no colours.');
  const baseNames = base.palette.map((_, i) => base.names?.[i] ?? '');
  const partNames = part.palette.map((_, i) => part.names?.[i] ?? '');
  const partMix = isMixingPalette(part.palette, partNames);
  if (base.palette.length) {
    const baseMix = isMixingPalette(base.palette, baseNames);
    if (baseMix && !partMix) throw new PaintMergeError('The model is painted in colour mixes and this texture in plain colours: one palette cannot hold both. Prepare this texture in colour mixing too, or paint the whole model again.');
    if (!baseMix && partMix) throw new PaintMergeError('The model is painted in plain colours and this texture in colour mixes: one palette cannot hold both. Prepare this texture in plain colours, or paint the whole model in colour mixing.');
  }
  const mixing = partMix;
  const limit = Math.max(1, Math.floor(options.limit ?? (mixing ? MAX_MIXES : MAX_COLOURS)));
  const palette: RGB[] = base.palette.map((c) => [c[0], c[1], c[2]] as RGB);
  const names = baseNames.slice();
  const map: number[] = [], reused: number[] = [], added: number[] = [], squeezed: { from: number; into: number }[] = [];
  const same = (i: number, j: number) => mixing
    ? mixId(partNames[i]) === mixId(names[j])
    : part.palette[i][0] === palette[j][0] && part.palette[i][1] === palette[j][1] && part.palette[i][2] === palette[j][2];
  const fits = (i: number) => mixing
    ? isSpool(partNames[i]) || palette.filter((_, j) => !isSpool(names[j])).length < limit
    : palette.length < limit;
  for (let i = 0; i < part.palette.length; i++) {
    const at = palette.findIndex((_, j) => same(i, j));
    if (at >= 0) { map.push(at); if (at < base.palette.length) reused.push(i); continue; }
    if (fits(i)) {
      map.push(palette.length);
      added.push(i);
      palette.push([part.palette[i][0], part.palette[i][1], part.palette[i][2]]);
      names.push(partNames[i]);
      continue;
    }
    const into = nearest(part.palette[i], palette, mixing);
    map.push(into);
    squeezed.push({ from: i, into });
  }
  return { palette, names, map, reused, added, squeezed, mixing, limit };
}

/** The palette's colour nearest `c`: in Oklab, or for mixes in CIEDE2000. */
function nearest(c: RGB, palette: RGB[], mixing: boolean): number {
  let best = 0, bd = Infinity;
  if (mixing) {
    const p = labOfRgb(c);
    palette.forEach((q, j) => { const l = labOfRgb(q); const d = deltaE2000(p[0], p[1], p[2], l[0], l[1], l[2]); if (d < bd) { bd = d; best = j; } });
    return best;
  }
  const p = oklab(c[0] / 255, c[1] / 255, c[2] / 255, [0, 0, 0]);
  palette.forEach((q, j) => {
    const l = oklab(q[0] / 255, q[1] / 255, q[2] / 255, [0, 0, 0]);
    const d = (p[0] - l[0]) ** 2 + (p[1] - l[1]) ** 2 + (p[2] - l[2]) ** 2;
    if (d < bd) { bd = d; best = j; }
  });
  return best;
}

/**
 * Merges `part` (paint made for the faces `chosen` marks with 1, say by
 * paintModel with `only`, and `materialFaces`) into `base`, the paint on the
 * model (null when it has none yet: the other faces then take the new
 * palette's first colour, as painting the whole model leaves a face it has
 * nothing for). The chosen faces take the new paint, their codes rewritten
 * for the merged palette (a code whose leaves all became one colour is
 * that colour whole); every other face keeps its colour and code exactly.
 */
export function mergePaint(base: PaintLayer | null, part: PaintLayer, chosen: ArrayLike<number>, options: MergeOptions = {}): MergedPaint {
  const n = part.faceMaterial.length;
  if (base && base.faceMaterial.length !== n) throw new Error(`the paint on the model has ${base.faceMaterial.length} faces, the new paint ${n}`);
  if (chosen.length !== n) throw new Error(`the faces chosen are ${chosen.length}, the paint's ${n}`);
  const pal = mergePalettes(base ?? { palette: [], names: [] }, part, options);
  const { map } = pal;
  const faceMaterial = base ? Uint8Array.from(base.faceMaterial) : new Uint8Array(n);
  const codes = new Map<number, string>();
  if (base) for (const [f, code] of base.codes) if (!chosen[f] && f >= 0 && f < n) codes.set(f, code);
  const states = pal.palette.length + 1;
  const writer = new CodeWriter();
  let faces = 0;
  for (let f = 0; f < n; f++) {
    if (!chosen[f]) continue;
    faces++;
    const code = part.codes.get(f);
    if (!code) { faceMaterial[f] = map[part.faceMaterial[f]] ?? 0; continue; }
    const next = remapCode(code, (s) => stateOf(map[colourOf(s)] ?? 0), writer);
    let first = -1, mixed = false;
    walkCode(next, (_w, s) => { if (first < 0) first = s; else if (s !== first) mixed = true; });
    if (!mixed) { faceMaterial[f] = colourOf(Math.max(first, 0)); continue; }
    codes.set(f, next);
    faceMaterial[f] = colourOf(codeMajority(next, states));
  }
  const notes: string[] = [];
  if (pal.squeezed.length) {
    const what = pal.mixing ? `${pal.limit} mixes a mixing project holds` : `${pal.limit} colours a slicer holds`;
    const which = pal.squeezed.map(({ from, into }) => `${pal.mixing && part.names?.[from] ? part.names[from] : toHex(part.palette[from])} took colour ${into + 1} (${pal.mixing && pal.names[into] ? pal.names[into] : toHex(pal.palette[into])})`).join(', ');
    notes.push(`${pal.squeezed.length === 1 ? 'One colour' : `${pal.squeezed.length} colours`} did not fit in the ${what}, so ${pal.squeezed.length === 1 ? 'it' : 'each'} took the nearest colour already on the model: ${which}.`);
  }
  return { ...pal, faceMaterial, codes, faces, notes };
}

/**
 * The chosen faces' paint in the merge, to write onto the model as one step
 * (PaintModel.writeFaces after a snapshot, then usePalette undoable): the
 * other faces are the model's already, so only these need writing, and the
 * step keeps just them for undo rather than the whole paint.
 */
export function mergedFaces(merged: { faceMaterial: ArrayLike<number>; codes: Map<number, string> }, chosen: ArrayLike<number>): [number, { m: number; code: string | undefined }][] {
  const out: [number, { m: number; code: string | undefined }][] = [];
  for (let f = 0; f < chosen.length; f++) if (chosen[f]) out.push([f, { m: merged.faceMaterial[f], code: merged.codes.get(f) }]);
  return out;
}
