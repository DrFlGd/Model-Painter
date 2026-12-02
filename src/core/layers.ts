// The colour-change planner: the painted model sliced into layers as a
// slicer would print it, which colours each layer holds, how many filament
// changes that makes (each layer printed in the order that saves most, the
// last colour of one layer the first of the next), what they cost in purged
// filament and time, and which colours merged together would save the most
// changes. And "by layer", for printers with one nozzle and no changer: each
// layer one colour, in bands up the model, with the heights to pause at (or
// put an M600 colour change). Pure.

import type { IndexedMesh } from './mesh.ts';
import { collapse, encodePaint, majority, splitLong, walkCode, CORNERS, type PaintNode } from './paint-tree.ts';

export interface Painted {
  mesh: IndexedMesh;
  /** every triangle's colour (for one painted in part, the colour covering most of it) */
  faceMaterial: ArrayLike<number>;
  /** the slicer codes of triangles painted in part (state = colour + 1) */
  codes: ReadonlyMap<number, string>;
}

export interface PlanSettings {
  /** mm */
  layerHeight: number;
  /** filament purged at each change, mm³ (Bambu Studio's flushing volumes are 100 to 800) */
  purge: number;
  /** g/cm³ (PLA is about 1.24) */
  density: number;
  /** the time one change takes, s */
  changeSeconds: number;
  /** the inside (infill, inner walls) prints in colour 1, so colour 1 is in every layer the model is in */
  inside: boolean;
}

export const PLAN_DEFAULTS: PlanSettings = { layerHeight: 0.2, purge: 150, density: 1.24, changeSeconds: 45, inside: true };

export interface Merge {
  /** the colour merged away (0-based) */
  from: number;
  /** the colour it prints in instead */
  into: number;
  /** changes saved */
  saved: number;
}

export interface LayerPlan {
  layerHeight: number;
  /** the model's bottom and top, mm */
  z0: number;
  z1: number;
  layers: number;
  /** each layer's colours, one bit per colour */
  masks: Uint32Array;
  /** each layer's surface area per colour, mm² (layers × 32) */
  area: Float64Array;
  /** changes in each layer (into it, and within it) */
  perLayer: Uint16Array;
  changes: number;
  /** filament purged, g */
  purgeGrams: number;
  /** time the changes add, s */
  seconds: number;
  /** colours used (0-based) */
  used: number[];
  /** in how many layers each used colour is */
  layersOf: Map<number, number>;
  /** the merges that save most, the best first */
  merges: Merge[];
}

export const MAX_PLAN_COLOURS = 32;
const popcount = (x: number) => { let n = 0; while (x) { x &= x - 1; n++; } return n; };

/** Each layer's colours and surface area per colour. */
export function layerColours(p: Painted, layerHeight: number): { z0: number; z1: number; layers: number; masks: Uint32Array; area: Float64Array } {
  const P = p.mesh.positions, T = p.mesh.triangles, n = T.length / 3;
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < T.length; i++) { const z = P[T[i] * 3 + 2]; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  if (!n) return { z0: 0, z1: 0, layers: 0, masks: new Uint32Array(0), area: new Float64Array(0) };
  const h = Math.max(0.01, layerHeight);
  const layers = Math.max(1, Math.ceil((z1 - z0) / h - 1e-9));
  const masks = new Uint32Array(layers), area = new Float64Array(layers * MAX_PLAN_COLOURS);
  const layerOf = (z: number) => Math.max(0, Math.min(layers - 1, Math.floor((z - z0) / h)));
  const add = (colour: number, za: number, zb: number, a: number) => {
    if (colour < 0 || colour >= MAX_PLAN_COLOURS) return;
    // a flat face at a layer's top prints in that layer; a slanted one in each layer it crosses
    const L0 = layerOf(za), L1 = zb - za < 1e-9 ? L0 : layerOf(zb - 1e-7);
    const share = a / (L1 - L0 + 1);
    for (let L = L0; L <= L1; L++) { masks[L] |= 1 << colour; area[L * MAX_PLAN_COLOURS + colour] += share; }
  };
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const za = P[a + 2], zb = P[b + 2], zc = P[c + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = zb - za, vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = zc - za;
    const full = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    const code = p.codes.get(f);
    if (!code) { add(p.faceMaterial[f], Math.min(za, zb, zc), Math.max(za, zb, zc), full); continue; }
    walkCode(code, (w, state) => {
      const z = [w[0] * za + w[1] * zb + w[2] * zc, w[3] * za + w[4] * zb + w[5] * zc, w[6] * za + w[7] * zb + w[8] * zc];
      // the leaf's share of the triangle: the area of its corner weights
      const share = Math.abs((w[4] - w[1]) * (w[8] - w[2]) - (w[5] - w[2]) * (w[7] - w[1]));
      add(Math.max(0, state - 1), Math.min(z[0], z[1], z[2]), Math.max(z[0], z[1], z[2]), full * share);
    });
  }
  return { z0, z1, layers, masks, area };
}

/**
 * The changes printing layers with these colours takes: in each layer one
 * change into each colour but the first, and one into the first unless the
 * layer before ended in it. Each layer ends, where it can, in a colour the
 * next layer starts with.
 */
export function countChanges(masks: ArrayLike<number>): { total: number; perLayer: Uint16Array } {
  const perLayer = new Uint16Array(masks.length);
  let prev = -1, total = 0;
  for (let L = 0; L < masks.length; L++) {
    const S = masks[L];
    const k = popcount(S);
    if (!k) continue;
    let start: number;
    if (prev >= 0 && S & (1 << prev)) { start = prev; perLayer[L] = k - 1; }
    else { start = 31 - Math.clz32(S & -S); perLayer[L] = prev < 0 ? k - 1 : k; }
    total += perLayer[L];
    // end in a colour the next layer has, other than the one started with
    let end = start;
    if (k > 1) {
      const next = L + 1 < masks.length ? masks[L + 1] : 0;
      const others = S & ~(1 << start);
      const both = others & next;
      const pickFrom = both || others;
      end = 31 - Math.clz32(pickFrom & -pickFrom);
    }
    prev = end;
  }
  return { total, perLayer };
}

/** The masks with colour `from` printed as `into`. */
function merged(masks: Uint32Array, from: number, into: number): Uint32Array {
  const out = new Uint32Array(masks.length);
  const bit = 1 << from;
  for (let L = 0; L < masks.length; L++) out[L] = masks[L] & bit ? (masks[L] & ~bit) | (1 << into) : masks[L];
  return out;
}

/** The plan for printing the painted model with these settings. */
export function planLayers(p: Painted, settings: Partial<PlanSettings> = {}): LayerPlan {
  const s = { ...PLAN_DEFAULTS, ...settings };
  const { z0, z1, layers, masks, area } = layerColours(p, s.layerHeight);
  if (s.inside) for (let L = 0; L < layers; L++) masks[L] |= 1;
  const { total, perLayer } = countChanges(masks);
  const layersOf = new Map<number, number>();
  for (let L = 0; L < layers; L++) for (let c = 0; c < MAX_PLAN_COLOURS; c++) if (masks[L] & (1 << c)) layersOf.set(c, (layersOf.get(c) ?? 0) + 1);
  const used = [...layersOf.keys()].sort((a, b) => a - b);
  const merges: Merge[] = [];
  for (const from of used) for (const into of used) {
    if (from === into || (s.inside && from === 0)) continue;
    const saved = total - countChanges(merged(masks, from, into)).total;
    if (saved > 0) merges.push({ from, into, saved });
  }
  merges.sort((a, b) => b.saved - a.saved || a.from - b.from || a.into - b.into);
  // one suggestion per colour merged away
  const best: Merge[] = [];
  for (const m of merges) if (!best.some((b) => b.from === m.from)) best.push(m);
  return {
    layerHeight: s.layerHeight, z0, z1, layers, masks, area, perLayer, changes: total,
    purgeGrams: (total * s.purge * s.density) / 1000, seconds: total * s.changeSeconds,
    used, layersOf, merges: best,
  };
}

// ---------------------------------------------------------------- by layer

export interface Band {
  /** mm, from the model's bottom */
  from: number;
  to: number;
  /** first and last layer (0-based) */
  first: number;
  last: number;
  colour: number;
}

/**
 * Bands of whole layers in one colour each, for a printer with one nozzle:
 * each layer takes the colour showing most on its surface, and bands thinner
 * than `minBand` mm go into the neighbour they are most like (the longer).
 */
export function layerBands(plan: Pick<LayerPlan, 'layers' | 'area' | 'z0' | 'layerHeight'>, minBand = 1): Band[] {
  const { layers, area, z0, layerHeight: h } = plan;
  if (!layers) return [];
  const colourOf = new Int32Array(layers).fill(-1);
  for (let L = 0; L < layers; L++) {
    let best = -1, most = 0;
    for (let c = 0; c < MAX_PLAN_COLOURS; c++) { const a = area[L * MAX_PLAN_COLOURS + c]; if (a > most) { most = a; best = c; } }
    colourOf[L] = best;
  }
  // a layer with no surface of its own takes the one below's
  for (let L = 0; L < layers; L++) if (colourOf[L] < 0) colourOf[L] = L > 0 ? colourOf[L - 1] : 0;
  let runs: { first: number; last: number; colour: number }[] = [];
  for (let L = 0; L < layers; L++) {
    const r = runs[runs.length - 1];
    if (r && r.colour === colourOf[L]) r.last = L; else runs.push({ first: L, last: L, colour: colourOf[L] });
  }
  const minLayers = Math.max(1, Math.round(minBand / h));
  for (;;) {
    let shortest = -1;
    for (let i = 0; i < runs.length; i++) {
      const len = runs[i].last - runs[i].first + 1;
      if (len < minLayers && runs.length > 1 && (shortest < 0 || len < runs[shortest].last - runs[shortest].first + 1)) shortest = i;
    }
    if (shortest < 0) break;
    const r = runs[shortest], below = runs[shortest - 1], above = runs[shortest + 1];
    const into = !below ? above : !above ? below : (above.last - above.first >= below.last - below.first ? above : below);
    into.first = Math.min(into.first, r.first);
    into.last = Math.max(into.last, r.last);
    runs.splice(shortest, 1);
    // neighbours now the same colour become one
    const joined: typeof runs = [];
    for (const x of runs) { const p = joined[joined.length - 1]; if (p && p.colour === x.colour) p.last = x.last; else joined.push({ ...x }); }
    runs = joined;
  }
  return runs.map((r) => ({ first: r.first, last: r.last, colour: r.colour, from: z0 + r.first * h, to: z0 + (r.last + 1) * h }));
}

/** Where to pause (or change colour) for bands: the layer each band after the first starts at (1-based, as slicers count) and its height. */
export function bandPauses(bands: readonly Band[], z0 = 0): { layer: number; z: number; colour: number }[] {
  return bands.slice(1).map((b) => ({ layer: b.first + 1, z: b.from - z0, colour: b.colour }));
}

/** The pause list as text: for PrusaSlicer's colour change (M600) or a pause at that layer in Bambu Studio or OrcaSlicer. */
export function pauseText(bands: readonly Band[], layerHeight: number, colourName: (c: number) => string, z0 = 0): string {
  if (bands.length < 2) return 'One colour all the way up: no pauses.\n';
  const lines = [`Start in colour ${bands[0].colour + 1} (${colourName(bands[0].colour)}). Layer height ${layerHeight} mm, the first layer the same.`];
  for (const p of bandPauses(bands, z0)) lines.push(`Layer ${p.layer} (Z ${(p.z + layerHeight).toFixed(2)} mm, starting at ${p.z.toFixed(2)} mm): M600, change to colour ${p.colour + 1} (${colourName(p.colour)})`);
  return lines.join('\n') + '\n';
}

const MIN_EDGE = 0.05;
const MAX_DEPTH = 14;

/**
 * The model painted in bands: every triangle the colour of the band it is
 * in, split (as the slicers split paint) where a band starts, to within
 * MIN_EDGE. Returns the paint to put on the model (state = colour + 1).
 */
export function paintBands(mesh: IndexedMesh, bands: readonly Band[]): { faceMaterial: Uint8Array; codes: Map<number, string> } {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const faceMaterial = new Uint8Array(n);
  const codes = new Map<number, string>();
  if (!bands.length) return { faceMaterial, codes };
  const bandAt = (z: number) => {
    for (let i = 0; i < bands.length; i++) if (z < bands[i].to - 1e-9) return i;
    return bands.length - 1;
  };
  const corner = (f: number, k: number) => T[f * 3 + k] * 3;
  for (let f = 0; f < n; f++) {
    const a = corner(f, 0), b = corner(f, 1), c = corner(f, 2);
    const pt = (w: readonly number[]) => [0, 1, 2].map((d) => w[0] * P[a + d] + w[1] * P[b + d] + w[2] * P[c + d]);
    const ba = bandAt(P[a + 2]), bb = bandAt(P[b + 2]), bc = bandAt(P[c + 2]);
    if (ba === bb && bb === bc) { faceMaterial[f] = bands[ba].colour; continue; }
    const root: PaintNode = { v: CORNERS, material: 0 };
    const visit = (node: PaintNode, depth: number) => {
      const q = node.v.map(pt);
      const k = q.map((x) => bandAt(x[2]));
      if ((k[0] === k[1] && k[1] === k[2]) || depth >= MAX_DEPTH) {
        node.material = bands[bandAt((q[0][2] + q[1][2] + q[2][2]) / 3)].colour;
        return;
      }
      const len = (i: number, j: number) => Math.hypot(q[i][0] - q[j][0], q[i][1] - q[j][1], q[i][2] - q[j][2]);
      const long: [boolean, boolean, boolean] = [k[0] !== k[1] && len(0, 1) > MIN_EDGE, k[1] !== k[2] && len(1, 2) > MIN_EDGE, k[2] !== k[0] && len(2, 0) > MIN_EDGE];
      if (!long.some(Boolean)) { node.material = bands[bandAt((q[0][2] + q[1][2] + q[2][2]) / 3)].colour; return; }
      splitLong(node, long);
      for (const child of node.children!) visit(child, depth + 1);
    };
    visit(root, 0);
    if (collapse(root)) faceMaterial[f] = root.material;
    else { codes.set(f, encodePaint(root, (m) => m + 1)); faceMaterial[f] = majority(root); }
  }
  return { faceMaterial, codes };
}
