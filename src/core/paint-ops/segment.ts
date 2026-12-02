// Parts of a model by its shape, for filling one in a click:
// - auto-segment: the surface cut along its creases (the inward folds where
//   one part meets another, and optionally sharp outward edges too), small
//   pieces merged into their neighbours;
// - smart part: from the triangle clicked, the area the strongest inward
//   fold round it closes off (an eye in its socket, a hand at its wrist, a
//   belt). Each triangle gets the weakest "strongest fold crossed" of any way
//   to it from the click (a minimax flood), and the flood's area jumps where
//   it breaks through a fold: those jumps are the choice of parts, nested,
//   from small to big. Linear-ish in the area flooded, which stops at half
//   the model. Pure.

import type { PaintModel } from '../paint-model.ts';
import { faceAreas } from '../mesh.ts';
import { Heap } from './geodesic.ts';

/**
 * How much each triangle's side folds, in degrees: positive where the
 * surface folds inwards (a valley, where parts meet), negative outwards (a
 * ridge), 0 at an open side. Three per triangle, as faceAdjacency.
 */
export function edgeFolds(model: PaintModel): Float32Array {
  const adj = model.faceAdjacency, N = model.faceNormals, C = model.centroids, n = model.count;
  const out = new Float32Array(n * 3);
  for (let f = 0; f < n; f++) {
    for (let k = 0; k < 3; k++) {
      const g = adj[f * 3 + k];
      if (g < 0) continue;
      if (g < f) { const back = adj[g * 3] === f ? 0 : adj[g * 3 + 1] === f ? 1 : 2; out[f * 3 + k] = out[g * 3 + back]; continue; }
      const cos = N[f * 3] * N[g * 3] + N[f * 3 + 1] * N[g * 3 + 1] + N[f * 3 + 2] * N[g * 3 + 2];
      const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      // inward when the neighbour's middle is in front of this triangle's plane
      const side = N[f * 3] * (C[g * 3] - C[f * 3]) + N[f * 3 + 1] * (C[g * 3 + 1] - C[f * 3 + 1]) + N[f * 3 + 2] * (C[g * 3 + 2] - C[f * 3 + 2]);
      out[f * 3 + k] = side > 0 ? angle : -angle;
    }
  }
  return out;
}

export interface SegmentOptions {
  /** cut where the surface folds inwards more than this (degrees, default 30) */
  angle?: number;
  /** cut at outward edges that sharp too (a box's edges) */
  ridges?: boolean;
  /** pieces under this share of the model's area join a neighbour (default 0.002) */
  minShare?: number;
}

/** A part number for every triangle, cut along the creases, and how many parts. */
export function autoSegment(model: PaintModel, opts: SegmentOptions = {}): { labels: Int32Array; count: number } {
  const angle = opts.angle ?? 30, ridges = !!opts.ridges;
  const folds = edgeFolds(model), adj = model.faceAdjacency, n = model.count;
  const cuts = (f: number, k: number) => { const a = folds[f * 3 + k]; return a > angle || (ridges && -a > angle); };
  const labels = new Int32Array(n).fill(-1);
  let count = 0;
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (labels[s] >= 0) continue;
    labels[s] = count; stack.push(s);
    while (stack.length) {
      const f = stack.pop()!;
      for (let k = 0; k < 3; k++) { const g = adj[f * 3 + k]; if (g >= 0 && labels[g] < 0 && !cuts(f, k)) { labels[g] = count; stack.push(g); } }
    }
    count++;
  }
  // small pieces join the neighbour they share the most edge with, smallest first
  const areas = faceAreas(model.mesh);
  let total = 0;
  for (let f = 0; f < n; f++) total += areas[f];
  const min = total * (opts.minShare ?? 0.002);
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const area = new Float64Array(count);
  for (let f = 0; f < n; f++) area[labels[f]] += areas[f];
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => area[a] - area[b]);
  const P = model.mesh.positions, T = model.mesh.triangles;
  const byLabel: number[][] = Array.from({ length: count }, () => []);
  for (let f = 0; f < n; f++) byLabel[labels[f]].push(f);
  for (const l of order) {
    const root = find(l);
    if (area[root] >= min) continue;
    const shared = new Map<number, number>();
    for (const f of byLabel[l]) for (let k = 0; k < 3; k++) {
      const g = adj[f * 3 + k];
      if (g < 0) continue;
      const o = find(labels[g]);
      if (o === root) continue;
      const a = T[f * 3 + k] * 3, b = T[f * 3 + ((k + 1) % 3)] * 3;
      shared.set(o, (shared.get(o) ?? 0) + Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]));
    }
    let into = -1, best = 0;
    for (const [o, len] of shared) if (len > best) { best = len; into = o; }
    if (into < 0) continue;
    parent[root] = into;
    area[into] += area[root];
  }
  const renumber = new Map<number, number>();
  for (let f = 0; f < n; f++) {
    const r = find(labels[f]);
    let k = renumber.get(r);
    if (k === undefined) renumber.set(r, (k = renumber.size));
    labels[f] = k;
  }
  return { labels, count: renumber.size };
}

/** Colours for parts so that parts that touch differ where the colours allow (greedy, biggest parts first). */
export function colourParts(model: PaintModel, labels: Int32Array, count: number, colours: number[]): number[] {
  const adj = model.faceAdjacency, n = model.count;
  const touching: Set<number>[] = Array.from({ length: count }, () => new Set());
  const size = new Float64Array(count);
  const areas = faceAreas(model.mesh);
  for (let f = 0; f < n; f++) {
    size[labels[f]] += areas[f];
    for (let k = 0; k < 3; k++) { const g = adj[f * 3 + k]; if (g >= 0 && labels[g] !== labels[f]) touching[labels[f]].add(labels[g]); }
  }
  const out = new Array<number>(count).fill(-1);
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => size[b] - size[a]);
  for (const p of order) {
    const used = new Set<number>();
    for (const q of touching[p]) if (out[q] >= 0) used.add(out[q]);
    out[p] = colours.find((c) => !used.has(c)) ?? colours[p % colours.length];
  }
  return out;
}

/** How much an outward edge counts against an inward fold. */
const RIDGE = 0.2;

export interface SmartPart {
  /** triangles in the order the flood reached them */
  order: Uint32Array;
  /** the choices, small to big: how many of `order` each takes, the fold it stops at (degrees), its area */
  choices: { count: number; fold: number; area: number }[];
  /** the one picked by default */
  pick: number;
}

/**
 * The parts round triangle `seed`. `strength` (degrees, default 25): the
 * weakest fold that counts as a part's edge. Ridges count a fifth as much as
 * inward folds. Gives up past `maxShare` of the model's area (default 0.6).
 */
export function smartPart(model: PaintModel, seed: number, opts: { strength?: number; maxShare?: number; minShare?: number } = {}): SmartPart {
  const strength = opts.strength ?? 25;
  const folds = edgeFolds(model), adj = model.faceAdjacency, n = model.count;
  const areas = faceAreas(model.mesh);
  let total = 0;
  for (let f = 0; f < n; f++) total += areas[f];
  const maxArea = total * (opts.maxShare ?? 0.6), minArea = total * (opts.minShare ?? 0.0005);
  const level = new Float32Array(n).fill(Infinity);
  const done = new Uint8Array(n);
  const heap = new Heap();
  const order: number[] = [], levels: number[] = [];
  level[seed] = 0;
  heap.push(0, seed);
  let area = 0;
  while (heap.size) {
    const f = heap.pop();
    if (done[f]) continue;
    done[f] = 1;
    order.push(f); levels.push(level[f]);
    area += areas[f];
    if (area > maxArea) break;
    for (let k = 0; k < 3; k++) {
      const g = adj[f * 3 + k];
      if (g < 0 || done[g]) continue;
      const a = folds[f * 3 + k];
      const w = Math.max(level[f], a > 0 ? a : -a * RIDGE);
      if (w < level[g]) { level[g] = w; heap.push(w, g); }
    }
  }
  // where the flood breaks through a fold at least `strength`: the area before it is a part
  const choices: SmartPart['choices'] = [];
  let sum = 0, top = 0;
  for (let i = 0; i < order.length; i++) {
    sum += areas[order[i]];
    const next = i + 1 < order.length ? levels[i + 1] : Infinity;
    top = Math.max(top, levels[i]);
    if (next > top && next >= strength && sum >= minArea) {
      const last = choices[choices.length - 1];
      // a part only a little bigger than the last is the same part
      if (last && sum < last.area * 1.15) { last.count = i + 1; last.area = sum; last.fold = Math.min(next, 180); }
      else choices.push({ count: i + 1, fold: Math.min(next, 180), area: sum });
    }
  }
  if (!choices.length) choices.push({ count: order.length, fold: 0, area: sum });
  return { order: Uint32Array.from(order), choices, pick: 0 };
}
