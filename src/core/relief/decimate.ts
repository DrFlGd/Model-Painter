// Fewer triangles (C6): quadric error decimation (Garland and Heckbert 1997).
// Every vertex carries the sum of the squared distances to the planes of its
// triangles; edges are collapsed cheapest first, the kept vertex placed where
// that sum is least. Borders that matter are kept: the edges between colours
// (the paint as whole triangles), between materials or parts, along UV seams,
// along sharp creases and round holes are feature edges. A vertex on one
// moves only along it (onto its neighbour on the same line), a vertex where
// three or more meet stays where it is, and a plane square to the triangle
// through each feature edge is added to its vertices' quadrics, so the lines
// stay where they were. A collapse is refused when it would join two sheets
// (the link condition) or turn a triangle over. Triangles keep who they were,
// so their colour, material and part come along, and their UVs are worked
// out again from the triangle they were. Pure.

import { faceNormals, uniqueEdges, type Progress } from './rmesh.ts';

export interface DecimateInput {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
  /** per triangle: a label whose borders are kept (colour, material and part combined) */
  label?: ArrayLike<number> | null;
  /** UV per corner (6 per triangle): seams are kept */
  uvs?: ArrayLike<number> | null;
}

export interface DecimateOptions {
  /** Vertices on faces outside the editable area. */
  fixed?: Uint8Array;
  /** triangles wanted */
  target: number;
  /** creases sharper than this (degrees) are kept; 0 or less for none */
  sharp?: number;
  /** most error allowed, mm (the square root of a quadric's cost); Infinity for none */
  maxError?: number;
  progress?: Progress;
}

export interface Decimated {
  positions: Float64Array;
  triangles: Uint32Array;
  /** each triangle's triangle of the input */
  source: Uint32Array;
  /** feature edges found (kept) */
  features: number;
}

/** A binary heap of edges by cost, in typed arrays (entries: cost, the two vertices, their stamps when costed). */
class Heap {
  private cost = new Float64Array(1024);
  private ab = new Int32Array(4096);
  size = 0;
  push(c: number, a: number, b: number, sa: number, sb: number) {
    if (this.size === this.cost.length) {
      const cost = new Float64Array(this.size * 2); cost.set(this.cost); this.cost = cost;
      const ab = new Int32Array(this.size * 8); ab.set(this.ab); this.ab = ab;
    }
    let i = this.size++;
    const C = this.cost, A = this.ab;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (C[p] <= c) break;
      C[i] = C[p]; A[i * 4] = A[p * 4]; A[i * 4 + 1] = A[p * 4 + 1]; A[i * 4 + 2] = A[p * 4 + 2]; A[i * 4 + 3] = A[p * 4 + 3];
      i = p;
    }
    C[i] = c; A[i * 4] = a; A[i * 4 + 1] = b; A[i * 4 + 2] = sa; A[i * 4 + 3] = sb;
  }
  /** takes the cheapest into `out` (cost, a, b, sa, sb) */
  pop(out: number[]): void {
    const C = this.cost, A = this.ab;
    out[0] = C[0]; out[1] = A[0]; out[2] = A[1]; out[3] = A[2]; out[4] = A[3];
    const n = --this.size;
    const c = C[n], a = A[n * 4], b = A[n * 4 + 1], sa = A[n * 4 + 2], sb = A[n * 4 + 3];
    let i = 0;
    for (;;) {
      const l = i * 2 + 1, r = l + 1;
      let m = -1, mc = c;
      if (l < n && C[l] < mc) { m = l; mc = C[l]; }
      if (r < n && C[r] < mc) { m = r; mc = C[r]; }
      if (m < 0) break;
      C[i] = C[m]; A[i * 4] = A[m * 4]; A[i * 4 + 1] = A[m * 4 + 1]; A[i * 4 + 2] = A[m * 4 + 2]; A[i * 4 + 3] = A[m * 4 + 3];
      i = m;
    }
    C[i] = c; A[i * 4] = a; A[i * 4 + 1] = b; A[i * 4 + 2] = sa; A[i * 4 + 3] = sb;
  }
}

export function decimate(input: DecimateInput, opts: DecimateOptions): Decimated {
  const P = Float64Array.from(input.positions);
  const T = Uint32Array.from(input.triangles);
  const nv = P.length / 3, nf = T.length / 3;
  const target = Math.max(4, Math.floor(opts.target));
  if (nf <= target) return { positions: P, triangles: T, source: Uint32Array.from({ length: nf }, (_, i) => i), features: 0 };
  const N = faceNormals(P, T);
  // ---------- feature edges ----------
  const { edges, faceEdge } = uniqueEdges(T, nv);
  const ne = edges.length / 2;
  const firstFace = new Int32Array(ne).fill(-1), secondFace = new Int32Array(ne).fill(-1), faces = new Uint8Array(ne);
  for (let i = 0; i < nf * 3; i++) {
    const e = faceEdge[i], f = (i / 3) | 0;
    faces[e] = Math.min(255, faces[e] + 1);
    if (firstFace[e] < 0) firstFace[e] = f; else secondFace[e] = f;
  }
  const sharpCos = opts.sharp !== undefined && opts.sharp > 0 ? Math.cos((opts.sharp * Math.PI) / 180) : -2;
  const L = input.label, UV = input.uvs;
  const key = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  const feature = new Set<number>();
  for (let e = 0; e < ne; e++) {
    const f = firstFace[e], g = secondFace[e];
    let is = faces[e] !== 2;
    if (!is && L && L[f] !== L[g]) is = true;
    if (!is && N[f * 3] * N[g * 3] + N[f * 3 + 1] * N[g * 3 + 1] + N[f * 3 + 2] * N[g * 3 + 2] < sharpCos) is = true;
    if (!is && UV) {
      // the UVs at the edge's two ends, as each triangle has them
      const a = edges[e * 2], b = edges[e * 2 + 1];
      const uvAt = (t: number, v: number, d: number) => { for (let k = 0; k < 3; k++) if (T[t * 3 + k] === v) return UV[t * 6 + k * 2 + d]; return NaN; };
      for (const v of [a, b]) for (const d of [0, 1]) if (Math.abs(uvAt(f, v, d) - uvAt(g, v, d)) > 1e-6) is = true;
    }
    if (is) feature.add(key(edges[e * 2], edges[e * 2 + 1]));
  }
  // ---------- quadrics ----------
  const Q = new Float64Array(nv * 10);
  const addPlane = (v: number, a: number, b: number, c: number, d: number, w: number) => {
    const q = v * 10;
    Q[q] += w * a * a; Q[q + 1] += w * a * b; Q[q + 2] += w * a * c; Q[q + 3] += w * a * d;
    Q[q + 4] += w * b * b; Q[q + 5] += w * b * c; Q[q + 6] += w * b * d;
    Q[q + 7] += w * c * c; Q[q + 8] += w * c * d; Q[q + 9] += w * d * d;
  };
  for (let f = 0; f < nf; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    const nx = N[f * 3], ny = N[f * 3 + 1], nz = N[f * 3 + 2];
    const d = -(nx * P[a] + ny * P[a + 1] + nz * P[a + 2]);
    for (let k = 0; k < 3; k++) addPlane(T[f * 3 + k], nx, ny, nz, d, area);
  }
  // planes square to the triangle through each feature edge, heavily weighted
  for (let e = 0; e < ne; e++) {
    const a = edges[e * 2], b = edges[e * 2 + 1];
    if (!feature.has(key(a, b))) continue;
    const f = firstFace[e];
    const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2];
    const len2 = ex * ex + ey * ey + ez * ez;
    let cx = ey * N[f * 3 + 2] - ez * N[f * 3 + 1], cy = ez * N[f * 3] - ex * N[f * 3 + 2], cz = ex * N[f * 3 + 1] - ey * N[f * 3];
    const l = Math.hypot(cx, cy, cz);
    if (!(l > 0)) continue;
    cx /= l; cy /= l; cz /= l;
    const d = -(cx * P[a * 3] + cy * P[a * 3 + 1] + cz * P[a * 3 + 2]);
    addPlane(a, cx, cy, cz, d, 100 * len2);
    addPlane(b, cx, cy, cz, d, 100 * len2);
  }
  // ---------- topology ----------
  const vfaces: number[][] = Array.from({ length: nv }, () => []);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) vfaces[T[f * 3 + k]].push(f);
  const aliveF = new Uint8Array(nf).fill(1), aliveV = new Uint8Array(nv).fill(1);
  const stamp = new Int32Array(nv);
  const mark = new Int32Array(nv);
  let markAt = 0;
  /** the vertices joined to `v` by an edge */
  const neighbours = (v: number): number[] => {
    const out: number[] = [];
    markAt++;
    for (const f of vfaces[v]) for (let k = 0; k < 3; k++) { const w = T[f * 3 + k]; if (w !== v && mark[w] !== markAt) { mark[w] = markAt; out.push(w); } }
    return out;
  };
  // how many feature edges each vertex is on
  const fdeg = new Int32Array(nv);
  for (const k of feature) { fdeg[Math.floor(k / nv)]++; fdeg[k % nv]++; }
  const featureDegree = (v: number) => fdeg[v];
  const evalQ = (q: Float64Array, x: number, y: number, z: number) =>
    q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
  const sum = new Float64Array(10);
  // the plan for an edge, in these (no objects made per edge)
  const plan = { cost: 0, x: 0, y: 0, z: 0, keep: 0, drop: 0 };
  const consider = (keep: number, drop: number, x: number, y: number, z: number) => {
    const c = Math.max(0, evalQ(sum, x, y, z));
    if (c < plan.cost) { plan.cost = c; plan.x = x; plan.y = y; plan.z = z; plan.keep = keep; plan.drop = drop; }
  };
  const best: [number, number, number] = [0, 0, 0];
  /** the cost and place of collapsing the edge a–b, into `plan`: false when it is not allowed */
  const planFor = (a: number, b: number): boolean => {
    if (opts.fixed?.[a] || opts.fixed?.[b]) return false;
    const ka = featureDegree(a), kb = featureDegree(b);
    for (let i = 0; i < 10; i++) sum[i] = Q[a * 10 + i] + Q[b * 10 + i];
    plan.cost = Infinity;
    if (ka && kb) {
      if (ka !== 2 || kb !== 2 || !feature.has(key(a, b))) return false;
      consider(a, b, P[a * 3], P[a * 3 + 1], P[a * 3 + 2]);
      consider(b, a, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
    } else if (ka) consider(a, b, P[a * 3], P[a * 3 + 1], P[a * 3 + 2]);
    else if (kb) consider(b, a, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
    else {
      if (solve(sum, best)) consider(a, b, best[0], best[1], best[2]);
      consider(a, b, P[a * 3], P[a * 3 + 1], P[a * 3 + 2]);
      consider(a, b, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
      consider(a, b, (P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2);
    }
    return plan.cost < Infinity;
  };
  const heap = new Heap();
  const push = (a: number, b: number) => {
    if (planFor(a, b)) heap.push(plan.cost, a, b, stamp[a], stamp[b]);
  };
  for (let e = 0; e < ne; e++) push(edges[e * 2], edges[e * 2 + 1]);
  // ---------- collapsing ----------
  let count = nf;
  const maxCost = opts.maxError !== undefined && Number.isFinite(opts.maxError) ? opts.maxError * opts.maxError : Infinity;
  let steps = 0;
  const top = [0, 0, 0, 0, 0];
  while (count > target && heap.size) {
    heap.pop(top);
    const cost = top[0], a = top[1], b = top[2], sa = top[3], sb = top[4];
    if (!aliveV[a] || !aliveV[b] || stamp[a] !== sa || stamp[b] !== sb) continue;
    if (cost > maxCost) break;
    if (!planFor(a, b)) continue;
    const { keep, drop, x, y, z } = plan;
    // the link condition: the two share only the vertices across the triangles on their edge
    const nd = neighbours(drop);
    const nk = neighbours(keep); // marks keep's neighbours
    if (mark[drop] !== markAt) continue;
    let shared = 0;
    for (const w of nd) if (mark[w] === markAt) shared++;
    const onEdge = vfaces[drop].filter((f) => T[f * 3] === keep || T[f * 3 + 1] === keep || T[f * 3 + 2] === keep);
    if (shared !== onEdge.length) continue;
    if (onEdge.length === 2 && nk.length <= 3 && nd.length <= 3) continue; // a tetrahedron would close up
    // no triangle turned over or crushed
    if (turns(P, T, vfaces[keep], keep, drop, x, y, z) || turns(P, T, vfaces[drop], drop, keep, x, y, z)) continue;
    // collapse
    for (const f of onEdge) { aliveF[f] = 0; count--; }
    for (const f of onEdge) for (let k = 0; k < 3; k++) { const w = T[f * 3 + k]; vfaces[w] = vfaces[w].filter((g) => g !== f); }
    for (const f of vfaces[drop]) {
      for (let k = 0; k < 3; k++) if (T[f * 3 + k] === drop) T[f * 3 + k] = keep;
      vfaces[keep].push(f);
    }
    vfaces[drop] = [];
    if (feature.size) {
      for (const w of nd) {
        if (w === keep || !feature.delete(key(drop, w))) continue;
        fdeg[w]--;
        if (!feature.has(key(keep, w))) { feature.add(key(keep, w)); fdeg[w]++; fdeg[keep]++; }
      }
      if (feature.delete(key(keep, drop))) fdeg[keep]--;
    }
    aliveV[drop] = 0;
    P[keep * 3] = x; P[keep * 3 + 1] = y; P[keep * 3 + 2] = z;
    for (let i = 0; i < 10; i++) Q[keep * 10 + i] += Q[drop * 10 + i];
    // only the kept vertex moved: its edges are costed again, the old entries for them left behind
    stamp[keep]++;
    for (const w of neighbours(keep)) push(keep, w);
    if (opts.progress && (++steps & 4095) === 0) opts.progress(Math.min(0.99, (nf - count) / Math.max(1, nf - target)), `Simplifying: ${count.toLocaleString('en')} triangles`);
  }
  // ---------- the result ----------
  const remap = new Int32Array(nv).fill(-1);
  const pos: number[] = [], tri: number[] = [], src: number[] = [];
  for (let f = 0; f < nf; f++) {
    if (!aliveF[f]) continue;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      if (remap[v] < 0) { remap[v] = pos.length / 3; pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); }
      tri.push(remap[v]);
    }
    src.push(f);
  }
  return { positions: Float64Array.from(pos), triangles: Uint32Array.from(tri), source: Uint32Array.from(src), features: feature.size };
}

/** The point where a quadric is least (into `out`), or false when it has no single one. */
function solve(q: Float64Array, out: [number, number, number]): boolean {
  const a = q[0], b = q[1], c = q[2], d = q[4], e = q[5], f = q[7];
  const det = a * (d * f - e * e) - b * (b * f - e * c) + c * (b * e - d * c);
  if (Math.abs(det) < 1e-12 * Math.max(1e-30, Math.abs(a * d * f))) return false;
  const r0 = -q[3], r1 = -q[6], r2 = -q[8];
  const x = (r0 * (d * f - e * e) - b * (r1 * f - e * r2) + c * (r1 * e - d * r2)) / det;
  const y = (a * (r1 * f - e * r2) - r0 * (b * f - e * c) + c * (b * r2 - r1 * c)) / det;
  const z = (a * (d * r2 - r1 * e) - b * (b * r2 - r1 * c) + r0 * (b * e - d * c)) / det;
  out[0] = x; out[1] = y; out[2] = z;
  return Number.isFinite(x + y + z);
}

/** Whether moving `v` to (x, y, z) turns a triangle round it over (or crushes it), not counting those on the edge to `other`. */
function turns(P: Float64Array, T: Uint32Array, around: number[], v: number, other: number, x: number, y: number, z: number): boolean {
  for (const f of around) {
    const i = T[f * 3], j = T[f * 3 + 1], k = T[f * 3 + 2];
    if (i === other || j === other || k === other) continue;
    // turned so v is the first corner
    const b = i === v ? j : j === v ? k : i, c = i === v ? k : j === v ? i : j;
    const bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2], cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
    const ox = P[v * 3], oy = P[v * 3 + 1], oz = P[v * 3 + 2];
    // before
    let ux = bx - ox, uy = by - oy, uz = bz - oz, wx = cx - ox, wy = cy - oy, wz = cz - oz;
    const n1x = uy * wz - uz * wy, n1y = uz * wx - ux * wz, n1z = ux * wy - uy * wx;
    // after
    ux = bx - x; uy = by - y; uz = bz - z; wx = cx - x; wy = cy - y; wz = cz - z;
    const n2x = uy * wz - uz * wy, n2y = uz * wx - ux * wz, n2z = ux * wy - uy * wx;
    const l1 = Math.sqrt(n1x * n1x + n1y * n1y + n1z * n1z), l2 = Math.sqrt(n2x * n2x + n2y * n2y + n2z * n2z);
    if (!(l2 > 1e-12 * (l1 + 1e-30))) return true;
    if ((n1x * n2x + n1y * n2y + n1z * n2z) / (l1 * l2 || 1) < 0.2) return true;
  }
  return false;
}

/**
 * UVs for the triangles left (6 each): each corner where its triangle's own
 * corner weights put it on the triangle it was (so the texture stays on as
 * it was, near enough).
 */
export function decimatedUvs(input: { positions: ArrayLike<number>; triangles: ArrayLike<number>; uvs: ArrayLike<number> }, out: Decimated): Float32Array {
  const P = input.positions, T = input.triangles, UV = input.uvs;
  const Q = out.positions, U = out.triangles, n = U.length / 3;
  const res = new Float32Array(n * 6);
  for (let t = 0; t < n; t++) {
    const s = out.source[t];
    const a = T[s * 3] * 3, b = T[s * 3 + 1] * 3, c = T[s * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const d00 = ux * ux + uy * uy + uz * uz, d01 = ux * vx + uy * vy + uz * vz, d11 = vx * vx + vy * vy + vz * vz;
    const den = d00 * d11 - d01 * d01;
    for (let k = 0; k < 3; k++) {
      const q = U[t * 3 + k] * 3;
      const px = Q[q] - P[a], py = Q[q + 1] - P[a + 1], pz = Q[q + 2] - P[a + 2];
      const d20 = px * ux + py * uy + pz * uz, d21 = px * vx + py * vy + pz * vz;
      const w1 = Math.abs(den) > 1e-30 ? (d11 * d20 - d01 * d21) / den : 1 / 3, w2 = Math.abs(den) > 1e-30 ? (d00 * d21 - d01 * d20) / den : 1 / 3;
      const w0 = 1 - w1 - w2;
      for (let d = 0; d < 2; d++) res[t * 6 + k * 2 + d] = w0 * UV[s * 6 + d] + w1 * UV[s * 6 + 2 + d] + w2 * UV[s * 6 + 4 + d];
    }
  }
  return res;
}
