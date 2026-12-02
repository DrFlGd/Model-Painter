// Changing colours across the whole model: replace one colour with another,
// swap two, merge one into another (it leaves the palette), and sort the
// palette by how much of the model each colour covers. Each is a map from
// old colour to new for PaintModel.remap, plus the new palette; applied
// together they are one undo step that brings back the paint and the
// palette alike. Pure.

import type { PaintModel, Palette } from '../paint-model.ts';
import type { RGB } from '../colour.ts';

export interface ColourChange { map: number[]; colours: RGB[]; names: string[] }

const same = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Everything in colour `from` in colour `to` instead; the palette stays. */
export function replaceColour(p: Palette, from: number, to: number): ColourChange {
  const map = same(p.colours.length);
  map[from] = to;
  return { map, colours: p.colours.slice(), names: p.names.slice() };
}

/** Colours `a` and `b` trade places on the model; the palette stays. */
export function swapColours(p: Palette, a: number, b: number): ColourChange {
  const map = same(p.colours.length);
  map[a] = b; map[b] = a;
  return { map, colours: p.colours.slice(), names: p.names.slice() };
}

/** Colour `from` merged into `into`: painted in it, and gone from the palette (the colours after it move down one). */
export function mergeColours(p: Palette, from: number, into: number): ColourChange {
  const map = same(p.colours.length).map((i) => (i === from ? into : i));
  for (let i = 0; i < map.length; i++) if (map[i] > from) map[i]--;
  return { map, colours: p.colours.filter((_, i) => i !== from), names: p.colours.map((_, i) => p.names[i] ?? '').filter((_, i) => i !== from) };
}

/** The palette in order of the area each colour covers, most first; colour 1 (the object's own filament) stays first unless `all`. */
export function sortByCoverage(p: Palette, areas: ArrayLike<number>, all = false): ColourChange {
  const n = p.colours.length;
  const rest = same(n).slice(all ? 0 : 1).sort((a, b) => (areas[b] ?? 0) - (areas[a] ?? 0) || a - b);
  const order = all ? rest : [0, ...rest];
  const map = new Array<number>(n);
  order.forEach((old, i) => { map[old] = i; });
  return { map, colours: order.map((i) => p.colours[i]), names: order.map((i) => p.names[i] ?? '') };
}

/** Applies a colour change as one undo step (paint and palette together). */
export function applyColourChange(model: PaintModel, change: ColourChange): void {
  model.snapshot();
  model.remap(change.map);
  model.usePalette(change.colours, change.names, true);
}
