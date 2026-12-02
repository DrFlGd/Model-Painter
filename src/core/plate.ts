// A plate: several models and cut pieces laid out on one printer bed and
// saved as one 3MF, each its own object with its own paint, all in one
// palette (colours the same, or too alike to tell apart, become one
// filament; past 16 a colour prints in the nearest one there is). Pure.

import type { IndexedMesh } from './mesh.ts';
import { toHex, type RGB } from './colour.ts';
import { deltaE } from './filaments.ts';
import { collapse, decodePaint, encodePaint, majority } from './paint-tree.ts';
import { MAX_COLOURS } from './paint-model.ts';
import type { PaintedObject } from './export.ts';

/** One thing on the plate: its mesh at print size, its paint and its own palette. */
export interface PlateItem {
  name: string;
  mesh: IndexedMesh;
  /** every triangle's colour (0-based into its palette) */
  faceMaterial: ArrayLike<number>;
  /** the codes of triangles painted in part (state = colour + 1) */
  codes: ReadonlyMap<number, string> | null;
  palette: RGB[];
  names: string[];
}

/** colours closer than this are one filament */
const SAME = 1.5;

/** One palette for all the items: each item's colours mapped into it. */
export function sharePalette(items: readonly Pick<PlateItem, 'palette' | 'names'>[]): { palette: RGB[]; names: string[]; maps: number[][]; merged: number } {
  const palette: RGB[] = [], names: string[] = [];
  let merged = 0;
  const maps = items.map((it) => it.palette.map((c, i) => {
    let best = -1, bd = Infinity;
    palette.forEach((p, k) => { const d = deltaE(c, p); if (d < bd) { bd = d; best = k; } });
    if (best >= 0 && (bd < SAME || palette.length >= MAX_COLOURS)) {
      if (bd >= SAME) merged++;
      if (!names[best] && it.names[i]) names[best] = it.names[i];
      return best;
    }
    palette.push([c[0], c[1], c[2]]);
    names.push(it.names[i] ?? '');
    return palette.length - 1;
  }));
  return { palette, names, maps, merged };
}

/** Paint with every colour swapped by `map[old] = new`. */
export function remapPaint(faceMaterial: ArrayLike<number>, codes: ReadonlyMap<number, string> | null, map: readonly number[]): { faceMaterial: Uint8Array; codes: (string | undefined)[] } {
  const n = faceMaterial.length;
  const fm = new Uint8Array(n);
  for (let f = 0; f < n; f++) fm[f] = map[faceMaterial[f]] ?? 0;
  const out: (string | undefined)[] = new Array(n);
  if (codes) for (const [f, code] of codes) {
    const t = decodePaint(code, (s) => map[Math.max(0, s - 1)] ?? 0);
    if (!t) continue;
    if (collapse(t)) fm[f] = t.material;
    else { out[f] = encodePaint(t, (m) => m + 1); fm[f] = majority(t); }
  }
  return { faceMaterial: fm, codes: out };
}

/** A mesh's box. */
export function box(mesh: IndexedMesh): { lo: number[]; hi: number[] } {
  const P = mesh.positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { if (P[i + d] < lo[d]) lo[d] = P[i + d]; if (P[i + d] > hi[d]) hi[d] = P[i + d]; }
  if (!P.length) return { lo: [0, 0, 0], hi: [0, 0, 0] };
  return { lo, hi };
}

/** A mesh turned a quarter round Z (x, y → −y, x), for an item laid out turned. */
export function quarterTurn(mesh: IndexedMesh): IndexedMesh {
  const P = mesh.positions, out = new Float32Array(P.length);
  for (let i = 0; i < P.length; i += 3) { out[i] = -P[i + 1]; out[i + 1] = P[i]; out[i + 2] = P[i + 2]; }
  return { positions: out, triangles: mesh.triangles };
}

/** Where an item is on the plate: the middle of its footprint from the bed's middle, and whether it is turned a quarter round. */
export interface PlatePlace { x: number; y: number; turned: boolean }

/**
 * The plate's objects for objects3mf: each item turned if need be and moved so
 * its footprint's middle is at its place and it stands on the plate, offset
 * by `origin` (the bed's middle in the slicer's coordinates, or 0 to keep the
 * middle at 0), with its paint in the shared palette.
 */
export function plateObjects(items: readonly PlateItem[], places: readonly PlatePlace[], origin: readonly number[] = [0, 0]): { objects: PaintedObject[]; palette: RGB[]; names: string[]; merged: number } {
  const shared = sharePalette(items);
  const objects = items.map((it, i) => {
    const mesh = places[i].turned ? quarterTurn(it.mesh) : it.mesh;
    const { lo, hi } = box(mesh);
    const paint = remapPaint(it.faceMaterial, it.codes, shared.maps[i]);
    const offset = [origin[0] + places[i].x - (lo[0] + hi[0]) / 2 || 0, origin[1] + places[i].y - (lo[1] + hi[1]) / 2 || 0, -lo[2] || 0];
    return { name: it.name, mesh, codes: paint.codes, faceMaterial: paint.faceMaterial, offset } satisfies PaintedObject;
  });
  return { objects, palette: shared.palette, names: shared.names, merged: shared.merged };
}

export const paletteKey = (p: readonly RGB[]) => p.map(toHex).join(',');
