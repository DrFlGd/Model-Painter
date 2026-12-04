// What the Clean tab finds to take off (a port of Dark STL's clean.py
// finders): parts hidden wholly inside another part, faces hidden deeper than
// a depth inside other parts, thin sheets (open surfaces, two-sided cloth,
// thin layers), the faces a click spreads to, and small holes. Each works on
// the model as cleaned so far, in its own units. Pure.

import {
  areaOf, boundaryLoops, boundaryOf, boundaryWalks, edgeComponents, edgeCounts, faceCountOf, fillLoops, groupsOf,
  openingArea, orientationFlips, signedVolume, topologyOf, UnionFind, type Topology,
} from './topology.ts';
import { closestBary, KdTree } from './spatial.ts';
import { Solid, median } from './solid.ts';

/** A surface's openings may take this share of its area to close and it is still a shape with an inside (a cape is more). */
export const OPEN_FILL = 0.3;
/** layers this close (mm) are two sides of one sheet rather than a thin solid */
export const TWO_SIDED_MM = 0.02;
/** sheets listed at most (the biggest) */
export const MAX_REGIONS = 40;

export interface MeshLike { positions: ArrayLike<number>; triangles: ArrayLike<number> }
export type Progress = (fraction: number, text: string) => void;

/** The unit normal (0 for a face with no area) and area of every face. */
export function faceNormals(m: MeshLike): { normals: Float64Array; areas: Float64Array } {
  const P = m.positions, T = m.triangles, n = faceCountOf(T);
  const normals = new Float64Array(n * 3), areas = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z);
    areas[f] = l / 2;
    const k = l > 0 ? l : 1;
    normals[f * 3] = x / k; normals[f * 3 + 1] = y / k; normals[f * 3 + 2] = z / k;
  }
  return { normals, areas };
}

function centresOf(m: MeshLike): Float64Array {
  const P = m.positions, T = m.triangles, n = faceCountOf(T);
  const out = new Float64Array(n * 3);
  for (let f = 0; f < n; f++) for (let d = 0; d < 3; d++) out[f * 3 + d] = (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3;
  return out;
}

/** The model's connected surfaces (faces joined through shared edges), each as its face indices. */
export function shellsOf(topo: Topology): Int32Array[] {
  if (!topo.faces.length) return [];
  return groupsOf(edgeComponents(topo.faces));
}

/** Some faces on their own: the vertices they use (in order) and the faces on those. */
function compactFaces(V: ArrayLike<number>, faces: ArrayLike<number>, sel: ArrayLike<number>): { pv: Float64Array; pf: Int32Array } {
  const used = new Set<number>();
  for (let i = 0; i < sel.length; i++) for (let k = 0; k < 3; k++) used.add(faces[sel[i] * 3 + k]);
  const ids = [...used].sort((a, b) => a - b);
  const map = new Map<number, number>();
  ids.forEach((v, i) => map.set(v, i));
  const pv = new Float64Array(ids.length * 3);
  ids.forEach((v, i) => { pv[i * 3] = V[v * 3]; pv[i * 3 + 1] = V[v * 3 + 1]; pv[i * 3 + 2] = V[v * 3 + 2]; });
  const pf = new Int32Array(sel.length * 3);
  for (let i = 0; i < sel.length; i++) for (let k = 0; k < 3; k++) pf[i * 3 + k] = map.get(faces[sel[i] * 3 + k])!;
  return { pv, pf };
}

/** Faces turned over where `flips` says (each reversed, c b a, as numpy's [::-1]). */
function flipped(pf: Int32Array, flips: Uint8Array): Int32Array {
  const out = pf.slice();
  for (let f = 0; f < flips.length; f++) if (flips[f]) { out[f * 3] = pf[f * 3 + 2]; out[f * 3 + 2] = pf[f * 3]; }
  return out;
}

/**
 * A surface as a closed one: as it is when it is closed, its openings fanned
 * shut when they're small next to it (a neck, sleeve ends, a waist); null
 * when it is open (a cape) or its edges don't close into loops.
 */
export function closedSurface(V: ArrayLike<number>, faces: ArrayLike<number>, sel: ArrayLike<number>, openFill = 0.5): { vertices: Float64Array; faces: Int32Array } | null {
  const { pv, pf: raw } = compactFaces(V, faces, sel);
  const pf = flipped(raw, orientationFlips(raw, pv));
  const { he, same, reverse } = edgeCounts(pf);
  const boundary = boundaryOf(same, reverse);
  if (!boundary.some((b) => b)) return pf.length / 3 >= 4 ? { vertices: pv, faces: pf } : null;
  const loops = boundaryLoops(he, boundary, false);
  if (!loops) return null;
  const area = areaOf(pv, pf);
  if (openingArea(pv, loops) > openFill * Math.max(area, 1e-18)) return null;
  const filled = fillLoops(pv, pf, loops);
  return { vertices: filled.vertices, faces: filled.faces };
}

function solidsOf(topo: Topology, shells: Int32Array[]): (Solid | null)[] {
  return shells.map((sel) => {
    const closed = sel.length >= 4 ? closedSurface(topo.vertices, topo.faces, sel) : null;
    return closed ? new Solid(closed.vertices, closed.faces) : null;
  });
}

function samples(points: Float64Array, atMost = 2000): Float64Array {
  const n = points.length / 3;
  if (n <= atMost) return points;
  const out = new Float64Array(atMost * 3);
  for (let i = 0; i < atMost; i++) {
    const j = Math.floor((i * (n - 1)) / (atMost - 1));
    out[i * 3] = points[j * 3]; out[i * 3 + 1] = points[j * 3 + 1]; out[i * 3 + 2] = points[j * 3 + 2];
  }
  return out;
}

/** Which points are inside one of the closed parts other than part `i`, and which part. */
function insideOthers(points: Float64Array, i: number, solids: (Solid | null)[]): { inside: Uint8Array; which: Int32Array } {
  const n = points.length / 3;
  const inside = new Uint8Array(n), which = new Int32Array(n).fill(-1);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let p = 0; p < n; p++) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], points[p * 3 + d]); hi[d] = Math.max(hi[d], points[p * 3 + d]); }
  solids.forEach((s, j) => {
    if (j === i || !s) return;
    if ([0, 1, 2].some((d) => hi[d] < s.lo[d] || lo[d] > s.hi[d])) return;
    const cand: number[] = [];
    for (let p = 0; p < n; p++) {
      if (inside[p]) continue;
      let ok = true;
      for (let d = 0; d < 3 && ok; d++) { const x = points[p * 3 + d]; ok = x >= s.lo[d] && x <= s.hi[d]; }
      if (ok) cand.push(p);
    }
    if (!cand.length) return;
    const q = new Float64Array(cand.length * 3);
    cand.forEach((p, k) => { q[k * 3] = points[p * 3]; q[k * 3 + 1] = points[p * 3 + 1]; q[k * 3 + 2] = points[p * 3 + 2]; });
    const got = s.contains(q);
    cand.forEach((p, k) => { if (got[k]) { inside[p] = 1; which[p] = j; } });
  });
  return { inside, which };
}

/**
 * The parts (connected surfaces) of the model that lie wholly inside another
 * part's closed solid (a lining in a coat, a body under a closed shell):
 * `share` of their sampled points inside. Each as its face indices.
 */
export function findHiddenParts(m: MeshLike, progress?: Progress, share = 0.99): Int32Array[] {
  const topo = topologyOf(m.positions, m.triangles);
  const shells = shellsOf(topo);
  if (shells.length < 2) return [];
  progress?.(0.05, 'Making each part solid');
  const solids = solidsOf(topo, shells);
  const P = m.positions, T = m.triangles;
  const found: Int32Array[] = [];
  shells.forEach((sel, i) => {
    if (progress && i % 8 === 0) progress(0.1 + (0.85 * i) / shells.length, `Looking inside part ${i + 1} of ${shells.length}`);
    const verts = new Set<number>();
    for (const f of sel) for (let k = 0; k < 3; k++) verts.add(T[f * 3 + k]);
    const vs = [...verts].sort((a, b) => a - b);
    const pts = new Float64Array((vs.length + sel.length) * 3);
    vs.forEach((v, j) => { pts[j * 3] = P[v * 3]; pts[j * 3 + 1] = P[v * 3 + 1]; pts[j * 3 + 2] = P[v * 3 + 2]; });
    sel.forEach((f, j) => {
      for (let d = 0; d < 3; d++) pts[(vs.length + j) * 3 + d] = (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3;
    });
    const sp = samples(pts);
    const { inside } = insideOthers(sp, i, solids);
    let count = 0;
    for (const x of inside) count += x;
    if (count / inside.length >= share) found.push(sel);
  });
  return found;
}

/**
 * Faces whose centre is inside another part's closed solid, deeper than
 * `depth` under its surface: the body under armour, an arm in a sleeve.
 * `skip`: faces not to look at.
 */
export function findHiddenFaces(m: MeshLike, depth: number, progress?: Progress, skip?: Uint8Array | null): Int32Array {
  const topo = topologyOf(m.positions, m.triangles);
  const shells = shellsOf(topo);
  if (shells.length < 2) return new Int32Array(0);
  progress?.(0.05, 'Making each part solid');
  const solids = solidsOf(topo, shells);
  const centres = centresOf(m);
  const hidden: number[] = [];
  shells.forEach((all, i) => {
    if (progress && i % 8 === 0) progress(0.1 + (0.85 * i) / shells.length, `Looking under part ${i + 1} of ${shells.length}`);
    const sel = skip ? all.filter((f) => !skip[f]) : all;
    if (!sel.length) return;
    const pts = new Float64Array(sel.length * 3);
    sel.forEach((f, j) => { pts[j * 3] = centres[f * 3]; pts[j * 3 + 1] = centres[f * 3 + 1]; pts[j * 3 + 2] = centres[f * 3 + 2]; });
    const { inside, which } = insideOthers(pts, i, solids);
    let cand: number[] = [];
    for (let j = 0; j < sel.length; j++) if (inside[j]) cand.push(j);
    if (!cand.length) return;
    if (depth > 0) {
      const deep = new Uint8Array(cand.length);
      const parts = [...new Set(cand.map((c) => which[c]))].sort((a, b) => a - b);
      for (const j of parts) {
        const at = cand.map((c, k) => [c, k]).filter(([c]) => which[c] === j);
        const q = new Float64Array(at.length * 3);
        at.forEach(([c], k) => { q[k * 3] = pts[c * 3]; q[k * 3 + 1] = pts[c * 3 + 1]; q[k * 3 + 2] = pts[c * 3 + 2]; });
        const dist = solids[j]!.distance(q, depth);
        at.forEach(([, k], r) => { deep[k] = dist[r] === Infinity ? 1 : 0; });
      }
      cand = cand.filter((_, k) => deep[k]);
    }
    for (const c of cand) hidden.push(sel[c]);
  });
  return Int32Array.from(new Set(hidden)).sort();
}

/** A small seeded random number generator (the samples only need to be the same every time). */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * How thick the model is behind each face, up to `limit` (Infinity beyond
 * it): the distance from the face's centre to the nearest surface behind it
 * that faces the other way (0 for a two-sided sheet of one side and its
 * mirror); and that face (−1 where none).
 */
export function faceThickness(m: MeshLike, limit: number): { thickness: Float64Array; partner: Int32Array } {
  const P = m.positions, T = m.triangles, n = faceCountOf(T);
  const thickness = new Float64Array(n).fill(Infinity), partner = new Int32Array(n).fill(-1);
  if (n < 2 || limit <= 0) return { thickness, partner };
  const { normals: nrm, areas } = faceNormals(m);
  const centre = centresOf(m);
  const edges: number[] = [];
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k] * 3, b = T[f * 3 + ((k + 2) % 3)] * 3;
    edges.push(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]));
  }
  const h = Math.max(median(edges), limit, 1e-9);
  // points over each triangle (more over big ones), each naming its triangle, to find what's near a face
  const per = new Int32Array(n);
  let total = 0;
  for (let f = 0; f < n; f++) { per[f] = Math.min(32, Math.max(1, Math.ceil((areas[f] / (h * h)) * 2))); total += per[f]; }
  const owner = new Int32Array(total), pts = new Float64Array(total * 3);
  const rnd = random(7);
  let at = 0;
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    for (let s = 0; s < per[f]; s++) {
      let r1: number, r2: number;
      if (s === 0) { r1 = 1 / 3; r2 = 1 / 3; } // every triangle's own centre among them
      else { r1 = rnd(); r2 = rnd(); if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; } }
      owner[at] = f;
      for (let d = 0; d < 3; d++) pts[at * 3 + d] = P[a + d] + r1 * (P[b + d] - P[a + d]) + r2 * (P[c + d] - P[a + d]);
      at++;
    }
  }
  const tree = new KdTree(pts, total);
  const k = Math.min(24, total);
  const reach = limit + h * 0.75;
  const ids = new Int32Array(k), ds = new Float64Array(k), bary = new Float64Array(3);
  const tiny = 1e-9;
  for (let f = 0; f < n; f++) {
    const nx = nrm[f * 3], ny = nrm[f * 3 + 1], nz = nrm[f * 3 + 2];
    const px = centre[f * 3], py = centre[f * 3 + 1], pz = centre[f * 3 + 2];
    const got = tree.knn(px - nx * limit * 1e-3, py - ny * limit * 1e-3, pz - nz * limit * 1e-3, k, reach, ids, ds);
    const cands = new Set<number>();
    for (let j = 0; j < got; j++) cands.add(owner[ids[j]]);
    let best = Infinity, bestFace = -1;
    for (const c of [...cands].sort((x, y) => x - y)) {
      if (c === f) continue;
      if (nx * nrm[c * 3] + ny * nrm[c * 3 + 1] + nz * nrm[c * 3 + 2] >= -0.5) continue;
      const a = T[c * 3] * 3, b = T[c * 3 + 1] * 3, cc = T[c * 3 + 2] * 3;
      closestBary(px, py, pz, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[cc], P[cc + 1], P[cc + 2], bary);
      const vx = bary[0] * P[a] + bary[1] * P[b] + bary[2] * P[cc] - px;
      const vy = bary[0] * P[a + 1] + bary[1] * P[b + 1] + bary[2] * P[cc + 1] - py;
      const vz = bary[0] * P[a + 2] + bary[1] * P[b + 2] + bary[2] * P[cc + 2] - pz;
      const d = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const behind = vx * nx + vy * ny + vz * nz <= tiny + 1e-3 * d;
      if (!behind || d > limit) continue;
      if (d < best) { best = d; bestFace = c; }
    }
    if (bestFace >= 0) { thickness[f] = best; partner[f] = bestFace; }
  }
  return { thickness, partner };
}

/** A thin sheet found on the model. */
export interface Region {
  /** 'open': a single sheet with open edges; 'two-sided': two layers back to back; 'thin': a thin layer */
  kind: 'open' | 'two-sided' | 'thin';
  /** its faces (indices of the mesh it was found on) */
  faces: Int32Array;
  area: number;
  /** the thickest of it that counted (0 for an open sheet) */
  thickness: number;
  centre: [number, number, number];
}

/**
 * Whether a connected surface is an open sheet: it has open edges, and
 * closing them wouldn't enclose a solid (the opening is most of it, as on a
 * cape, or what it would enclose is thinner than `thickness`).
 */
export function isOpenSheet(V: ArrayLike<number>, faces: ArrayLike<number>, sel: ArrayLike<number>, thickness: number): boolean {
  const { pv, pf: raw } = compactFaces(V, faces, sel);
  let pf = raw;
  let { he, same, reverse } = edgeCounts(pf);
  let boundary = boundaryOf(same, reverse);
  if (!boundary.some((b) => b)) return false;
  const area = areaOf(pv, pf);
  const flips = orientationFlips(pf, pv);
  if (flips.some((x) => x)) {
    pf = flipped(pf, flips);
    ({ he, same, reverse } = edgeCounts(pf));
    boundary = boundaryOf(same, reverse);
  }
  const loops = boundaryLoops(he, boundary, false);
  if (!loops) { let b = 0; for (const x of boundary) b += x; return b > 0.05 * boundary.length; }
  const filled = fillLoops(pv, pf, loops);
  const opening = openingArea(pv, loops);
  const vol = Math.abs(signedVolume(filled.vertices, filled.faces));
  return opening >= OPEN_FILL * area || vol <= opening * Math.max(thickness, 1e-6) * 0.5;
}

/**
 * The thin sheets of the model, biggest first: open surfaces with no inside
 * (a cape, a loincloth), and faces with less than `thickness` of model behind
 * them (two-sided cloth, a thin flap), each connected stretch of them a
 * region. `unitsPerMm`: how many of the model's units a printed millimetre
 * is, to tell two-sided cloth from a thin solid. Returns the regions and how
 * many smaller ones weren't listed.
 */
export function findSheets(m: MeshLike, thickness: number, progress?: Progress, unitsPerMm = 1, minShare = 0.0005, atMost = MAX_REGIONS): { regions: Region[]; more: number } {
  const topo = topologyOf(m.positions, m.triangles);
  const shells = shellsOf(topo);
  const n = faceCountOf(m.triangles);
  const { areas } = faceNormals(m);
  let total = 0;
  for (const a of areas) total += a;
  total ||= 1;
  const centres = centresOf(m);
  const taken = new Uint8Array(n);
  const regions: Region[] = [];
  const centreOf = (sel: ArrayLike<number>): [number, number, number] => {
    let w = 0;
    const c: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < sel.length; i++) { const f = sel[i]; w += areas[f]; for (let d = 0; d < 3; d++) c[d] += centres[f * 3 + d] * areas[f]; }
    const k = Math.max(w, 1e-18);
    return [c[0] / k, c[1] / k, c[2] / k];
  };
  const sum = (sel: ArrayLike<number>) => { let s = 0; for (let i = 0; i < sel.length; i++) s += areas[sel[i]]; return s; };
  shells.forEach((sel, i) => {
    if (progress && i % 16 === 0) progress(0.05 + (0.25 * i) / Math.max(shells.length, 1), `Looking for open sheets: part ${i + 1} of ${shells.length}`);
    if (isOpenSheet(topo.vertices, topo.faces, sel, thickness)) {
      for (const f of sel) taken[f] = 1;
      regions.push({ kind: 'open', faces: sel, area: sum(sel), thickness: 0, centre: centreOf(sel) });
    }
  });
  progress?.(0.35, 'Measuring how thick the model is behind each face');
  const welded = { positions: topo.vertices, triangles: topo.faces };
  const { thickness: thick, partner } = faceThickness(welded, thickness);
  const thin = new Uint8Array(n);
  let any = false;
  for (let f = 0; f < n; f++) if (thick[f] < thickness && !taken[f]) { thin[f] = 1; any = true; }
  if (any) {
    // the slivers along a thin part's rim (narrower than the thickness) go with it
    const V = topo.vertices, F = topo.faces;
    const { areas: wa } = faceNormals(welded);
    const narrow = new Uint8Array(n);
    let anyNarrow = false;
    for (let f = 0; f < n; f++) {
      if (thin[f] || taken[f]) continue;
      let longest = 0;
      for (let k = 0; k < 3; k++) {
        const a = F[f * 3 + k] * 3, b = F[f * 3 + ((k + 2) % 3)] * 3;
        longest = Math.max(longest, Math.hypot(V[a] - V[b], V[a + 1] - V[b + 1], V[a + 2] - V[b + 2]));
      }
      if ((2 * wa[f]) / Math.max(longest, 1e-18) < thickness) { narrow[f] = 1; anyNarrow = true; }
    }
    if (anyNarrow) {
      const either = Uint8Array.from(thin, (t, f) => t | narrow[f]);
      const lab = edgeComponents(F, either);
      const thinLabels = new Set<number>();
      for (let f = 0; f < n; f++) if (thin[f]) thinLabels.add(lab[f]);
      for (let f = 0; f < n; f++) if (narrow[f] && thinLabels.has(lab[f])) { thin[f] = 1; thick[f] = NaN; }
    }
    // each side joined to the other
    const pairs: number[] = [];
    for (let f = 0; f < n; f++) if (thin[f] && partner[f] >= 0 && thin[partner[f]]) pairs.push(f, partner[f]);
    const labels = edgeComponents(F, thin, pairs);
    const two = TWO_SIDED_MM * unitsPerMm;
    const selAll: number[] = [];
    for (let f = 0; f < n; f++) if (thin[f]) selAll.push(f);
    for (const sel of groupsOf(labels, selAll)) {
      const t: number[] = [];
      let thickest = -Infinity;
      for (const f of sel) if (Number.isFinite(thick[f])) { t.push(thick[f]); thickest = Math.max(thickest, thick[f]); }
      if (!t.length) continue;
      const kind = median(t) <= two ? 'two-sided' : 'thin';
      regions.push({ kind, faces: sel, area: sum(sel), thickness: thickest, centre: centreOf(sel) });
    }
  }
  // biggest first (a stable sort, as Python's)
  const order = regions.map((r, i) => [r, i] as const).sort((a, b) => (b[0].area - a[0].area) || (a[1] - b[1])).map(([r]) => r);
  const big = order.filter((r) => r.area >= minShare * total && r.faces.length >= 2);
  const listed = big.slice(0, atMost);
  return { regions: listed, more: order.length - listed.length };
}

/** Which faces of a mesh meet along an edge, and how sharply, to grow a selection from a face clicked. */
export class FaceGraph {
  readonly n: number;
  private start: Int32Array;
  private next: Int32Array;
  private cos: Float64Array;

  constructor(m: MeshLike) {
    const topo = topologyOf(m.positions, m.triangles);
    const f = topo.faces, n = faceCountOf(f);
    this.n = n;
    const { normals } = faceNormals(m);
    let top = 0;
    for (const v of f) if (v > top) top = v;
    const w = top + 1;
    const key = new Float64Array(n * 3);
    for (let h = 0; h < n * 3; h++) {
      const a = f[h], b = f[((h / 3) | 0) * 3 + ((h % 3) + 1) % 3];
      key[h] = a < b ? a * w + b : b * w + a;
    }
    const order = new Uint32Array(n * 3);
    for (let i = 0; i < order.length; i++) order[i] = i;
    order.sort((x, y) => (key[x] - key[y]) || (x - y));
    // each face joined to the next one on the same edge
    const a: number[] = [], b: number[] = [];
    for (let i = 0; i + 1 < order.length; i++) {
      if (key[order[i]] !== key[order[i + 1]]) continue;
      const fa = (order[i] / 3) | 0, fb = (order[i + 1] / 3) | 0;
      if (fa !== fb) { a.push(fa); b.push(fb); }
    }
    // adjacency lists, both ways
    const m2 = a.length;
    this.start = new Int32Array(n).fill(-1);
    this.next = new Int32Array(m2 * 2);
    this.cos = new Float64Array(m2);
    const to = new Int32Array(m2 * 2);
    for (let e = 0; e < m2; e++) {
      this.cos[e] = normals[a[e] * 3] * normals[b[e] * 3] + normals[a[e] * 3 + 1] * normals[b[e] * 3 + 1] + normals[a[e] * 3 + 2] * normals[b[e] * 3 + 2];
      to[e * 2] = b[e]; this.next[e * 2] = this.start[a[e]]; this.start[a[e]] = e * 2;
      to[e * 2 + 1] = a[e]; this.next[e * 2 + 1] = this.start[b[e]]; this.start[b[e]] = e * 2 + 1;
    }
    this.to = to;
  }
  private to: Int32Array;

  /** The faces reached from `seed` across edges where the surface bends less than `angle` degrees, in order. */
  flood(seed: number, angle: number): Int32Array {
    if (!(seed >= 0 && seed < this.n)) return new Int32Array(0);
    const limit = Math.cos((Math.min(Math.max(angle, 0), 180) * Math.PI) / 180) - 1e-9;
    const seen = new Uint8Array(this.n);
    const stack = [seed];
    seen[seed] = 1;
    while (stack.length) {
      const f = stack.pop()!;
      for (let e = this.start[f]; e >= 0; e = this.next[e]) {
        if (this.cos[e >> 1] < limit) continue;
        const g = this.to[e];
        if (!seen[g]) { seen[g] = 1; stack.push(g); }
      }
    }
    const out: number[] = [];
    for (let f = 0; f < this.n; f++) if (seen[f]) out.push(f);
    return Int32Array.from(out);
  }
}

/**
 * The model's openings up to `size` across: the half-edges of the faces
 * round each (as `edgeCounts` numbers them on the welded vertices) and its
 * size, smallest first.
 */
export function findHoles(m: MeshLike, size: number): { loop: number[]; across: number }[] {
  const topo = topologyOf(m.positions, m.triangles);
  if (!topo.faces.length) return [];
  const { he, same, reverse } = edgeCounts(topo.faces);
  const boundary = boundaryOf(same, reverse);
  if (!boundary.some((b) => b)) return [];
  const walks = boundaryWalks(he, boundary, false) ?? [];
  const out: { loop: number[]; across: number }[] = [];
  for (const loop of walks) {
    if (loop.length < 3) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const h of loop) { const v = he[h * 2] * 3; for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], topo.vertices[v + d]); hi[d] = Math.max(hi[d], topo.vertices[v + d]); } }
    const across = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    if (across <= size) out.push({ loop, across });
  }
  return out.map((x, i) => [x, i] as const).sort((a, b) => (a[0].across - b[0].across) || (a[1] - b[1])).map(([x]) => x);
}

export { UnionFind };
