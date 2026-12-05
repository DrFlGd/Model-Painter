// Adaptive subdivision to a maximum edge length, ported from Dark STL's
// geometry/subdivide.py so the two apps even out a mesh the same way. Every
// edge longer than the limit is split at its midpoint, again and again, until
// none is; big flat areas get as many vertices as small detailed ones, so the
// relief laid on afterwards has the same resolution everywhere. New vertices
// are edge midpoints, so per-corner UVs (and here the weights of the model's
// triangle each corner lies on) are interpolated exactly. With `smooth`, each
// midpoint is bent towards the curved surface the shading normals describe
// (Phong tessellation at the midpoint), so a 16-sided grip becomes round;
// flat-shaded parts stay flat. Each step keeps Dark STL's order of vertices
// and triangles, and its float32 per-corner attributes, so the same mesh in
// gives the same mesh out. Pure.

import { joinTriangles, pickTriangles, uniqueEdges, type Progress, type RMesh } from './rmesh.ts';

/** How far one end's normal may lean along an edge beyond what the other end's normal leans (Dark STL's). */
const TILT_RATIO = 1.0;
const TILT_SLACK = 0.02;

const f32 = Math.fround;
const len3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

/**
 * The offsets that move the midpoints of the split edges onto the surface
 * the shading normals describe (Dark STL's _curve_offsets), the end normals
 * first matched (_match_tilts: only the lean along the edge that both ends
 * share is kept, so a grip whose end cap shares averaged normals with its
 * sides doesn't swell into a barrel). Where the faces of an edge disagree (a
 * hard edge) the larger offset wins. Also the normal each split corner's
 * midpoint carries (the mean of the matched end normals).
 */
function curveOffsets(m: RMesh, faceEdge: Uint32Array, split: Uint8Array, splitIndex: Int32Array, nSplit: number, weight: number) {
  const P = m.positions, T = m.triangles, N = m.normals!;
  const off = new Float64Array(nSplit * 3);
  const best = new Float64Array(nSplit).fill(-1);
  const midNormal = new Float64Array(T.length * 3);
  const na = [0, 0, 0], nb = [0, 0, 0];
  for (let f = 0; f < T.length / 3; f++) for (let k = 0; k < 3; k++) {
    const e = faceEdge[f * 3 + k];
    if (!split[e]) continue;
    const k1 = (k + 1) % 3;
    const a = T[f * 3 + k] * 3, b = T[f * 3 + k1] * 3;
    const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2];
    const dl = Math.max(len3(dx, dy, dz), 1e-30);
    const ux = dx / dl, uy = dy / dl, uz = dz / dl;
    for (let d = 0; d < 3; d++) { na[d] = N[f * 9 + k * 3 + d]; nb[d] = N[f * 9 + k1 * 3 + d]; }
    const ta = na[0] * ux + na[1] * uy + na[2] * uz;
    const tb = nb[0] * ux + nb[1] * uy + nb[2] * uz;
    const ta2 = Math.sign(ta) * Math.min(Math.abs(ta), TILT_RATIO * Math.abs(tb) + TILT_SLACK);
    const tb2 = Math.sign(tb) * Math.min(Math.abs(tb), TILT_RATIO * Math.abs(ta) + TILT_SLACK);
    na[0] -= (ta - ta2) * ux; na[1] -= (ta - ta2) * uy; na[2] -= (ta - ta2) * uz;
    nb[0] -= (tb - tb2) * ux; nb[1] -= (tb - tb2) * uy; nb[2] -= (tb - tb2) * uz;
    const la = Math.max(len3(na[0], na[1], na[2]), 1e-30), lb = Math.max(len3(nb[0], nb[1], nb[2]), 1e-30);
    for (let d = 0; d < 3; d++) { na[d] /= la; nb[d] /= lb; }
    const db = dx * nb[0] + dy * nb[1] + dz * nb[2], da = dx * na[0] + dy * na[1] + dz * na[2];
    const s = 0.25 * weight;
    const ox = s * (db * nb[0] - da * na[0]), oy = s * (db * nb[1] - da * na[1]), oz = s * (db * nb[2] - da * na[2]);
    const o2 = ox * ox + oy * oy + oz * oz;
    const i = splitIndex[e];
    if (o2 > best[i]) { best[i] = o2; off[i * 3] = ox; off[i * 3 + 1] = oy; off[i * 3 + 2] = oz; }
    for (let d = 0; d < 3; d++) midNormal[(f * 3 + k) * 3 + d] = 0.5 * (na[d] + nb[d]);
  }
  return { off, midNormal };
}

/**
 * One refinement pass (Dark STL's split_long_edges): every edge longer than
 * `maxEdge` split at its middle, or with `maxSplits` only that many of the
 * longest. Returns the new mesh and how many edges were split; with `limit`,
 * nothing is made (null) when more edges than that would be split.
 */
export function splitLongEdges(m: RMesh, maxEdge: number, smooth = 0, maxSplits?: number, limit?: number, allowed?: (a: number, b: number) => boolean): { mesh: RMesh | null; count: number } {
  const P = m.positions, T = m.triangles, nv = P.length / 3, nf = T.length / 3;
  const { edges, faceEdge } = uniqueEdges(T, nv);
  const ne = edges.length / 2;
  const lengths = new Float64Array(ne);
  const split = new Uint8Array(ne);
  let nSplit = 0;
  for (let e = 0; e < ne; e++) {
    const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3;
    lengths[e] = len3(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
    if (lengths[e] > maxEdge && (!allowed || allowed(edges[e * 2], edges[e * 2 + 1]))) { split[e] = 1; nSplit++; }
  }
  if (maxSplits !== undefined && nSplit > maxSplits) {
    const idx: number[] = [];
    for (let e = 0; e < ne; e++) if (split[e]) idx.push(e);
    idx.sort((a, b) => lengths[b] - lengths[a] || a - b);
    split.fill(0);
    for (let i = 0; i < Math.max(maxSplits, 0); i++) split[idx[i]] = 1;
    nSplit = Math.max(maxSplits, 0);
  }
  if (nSplit === 0) return { mesh: m, count: 0 };
  if (limit !== undefined && nSplit > limit) return { mesh: null, count: nSplit };
  // the new vertex of each split edge, in edge order
  const splitIndex = new Int32Array(ne).fill(-1);
  const positions = new Float64Array((nv + nSplit) * 3);
  positions.set(P);
  let s = 0;
  for (let e = 0; e < ne; e++) {
    if (!split[e]) continue;
    splitIndex[e] = s;
    const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3, o = (nv + s) * 3;
    positions[o] = 0.5 * (P[a] + P[b]); positions[o + 1] = 0.5 * (P[a + 1] + P[b + 1]); positions[o + 2] = 0.5 * (P[a + 2] + P[b + 2]);
    s++;
  }
  let curve: ReturnType<typeof curveOffsets> | null = null;
  if (smooth > 0 && m.normals) {
    curve = curveOffsets(m, faceEdge, split, splitIndex, nSplit, smooth);
    for (let i = 0; i < nSplit; i++) for (let d = 0; d < 3; d++) positions[(nv + i) * 3 + d] += curve.off[i * 3 + d];
  }
  const hasUv = !!m.uvs, hasN = !!m.normals, hasB = !!m.bary, hasP = !!m.parent;
  // per corner: the vertex on its edge (k → k + 1), or −1
  const mid = new Int32Array(nf * 3);
  const count = new Uint8Array(nf);
  for (let i = 0; i < nf * 3; i++) {
    const e = faceEdge[i];
    mid[i] = split[e] ? nv + splitIndex[e] : -1;
    if (mid[i] >= 0) count[(i / 3) | 0]++;
  }
  // per corner attributes at the corner and at the middle of its edge: uv (2), normal (3), weights (3)
  const UV = m.uvs, NR = m.normals, BA = m.bary;
  const midUv = (f: number, k: number, d: number) => f32(UV![f * 6 + k * 2 + d] + UV![f * 6 + ((k + 1) % 3) * 2 + d]) * 0.5;
  const midN = (f: number, k: number, d: number) => (curve ? f32(curve.midNormal[(f * 3 + k) * 3 + d]) : f32(NR![f * 9 + k * 3 + d] + NR![f * 9 + ((k + 1) % 3) * 3 + d]) * 0.5);
  const midB = (f: number, k: number, d: number) => 0.5 * (BA![f * 9 + k * 3 + d] + BA![f * 9 + ((k + 1) % 3) * 3 + d]);
  // the output, in Dark STL's order: unsplit faces, then one, two and three split edges
  const outT: number[] = [], outF: number[] = [];
  /** a corner: ≥ 0 a face's own corner (f * 3 + k), < 0 the middle of face f's edge k as −(f * 3 + k) − 1 */
  const outC: number[] = [];
  const emit = (f: number, a: number, b: number, c: number, ca: number, cb: number, cc: number) => {
    outT.push(a, b, c); outF.push(f); outC.push(ca, cb, cc);
  };
  const corner = (f: number, k: number) => [T[f * 3 + (k % 3)], f * 3 + (k % 3)] as const;
  const middle = (f: number, k: number) => [mid[f * 3 + (k % 3)], -(f * 3 + (k % 3)) - 1] as const;
  for (let f = 0; f < nf; f++) if (count[f] === 0) emit(f, T[f * 3], T[f * 3 + 1], T[f * 3 + 2], f * 3, f * 3 + 1, f * 3 + 2);
  const s1: number[] = [], s2: number[] = [], s3: number[] = [];
  for (let f = 0; f < nf; f++) { if (count[f] === 1) s1.push(f); else if (count[f] === 2) s2.push(f); else if (count[f] === 3) s3.push(f); }
  const r1 = s1.map((f) => (mid[f * 3] >= 0 ? 0 : mid[f * 3 + 1] >= 0 ? 1 : 2));
  for (const half of [0, 1]) s1.forEach((f, i) => {
    const r = r1[i];
    const c0 = corner(f, r), c1 = corner(f, r + 1), c2 = corner(f, r + 2), m0 = middle(f, r);
    if (half === 0) emit(f, c0[0], m0[0], c2[0], c0[1], m0[1], c2[1]);
    else emit(f, m0[0], c1[0], c2[0], m0[1], c1[1], c2[1]);
  });
  const r2 = s2.map((f) => ((mid[f * 3] < 0 ? 0 : mid[f * 3 + 1] < 0 ? 1 : 2) + 1) % 3);
  const useA = s2.map((f, i) => {
    const r = r2[i];
    const c0 = T[f * 3 + r] * 3, c2 = T[f * 3 + ((r + 2) % 3)] * 3, m0 = mid[f * 3 + r] * 3, m1 = mid[f * 3 + ((r + 1) % 3)] * 3;
    const dA = len3(positions[c0] - positions[m1], positions[c0 + 1] - positions[m1 + 1], positions[c0 + 2] - positions[m1 + 2]);
    const dB = len3(positions[m0] - positions[c2], positions[m0 + 1] - positions[c2 + 1], positions[m0 + 2] - positions[c2 + 2]);
    return dA <= dB;
  });
  for (const part of [0, 1, 2]) s2.forEach((f, i) => {
    const r = r2[i];
    const c0 = corner(f, r), c1 = corner(f, r + 1), c2 = corner(f, r + 2), m0 = middle(f, r), m1 = middle(f, r + 1);
    if (part === 0) emit(f, m0[0], c1[0], m1[0], m0[1], c1[1], m1[1]);
    else if (part === 1) { if (useA[i]) emit(f, c0[0], m0[0], m1[0], c0[1], m0[1], m1[1]); else emit(f, c0[0], m0[0], c2[0], c0[1], m0[1], c2[1]); }
    else if (useA[i]) emit(f, c0[0], m1[0], c2[0], c0[1], m1[1], c2[1]); else emit(f, m0[0], m1[0], c2[0], m0[1], m1[1], c2[1]);
  });
  for (const part of [0, 1, 2, 3]) for (const f of s3) {
    const c0 = corner(f, 0), c1 = corner(f, 1), c2 = corner(f, 2), m0 = middle(f, 0), m1 = middle(f, 1), m2 = middle(f, 2);
    if (part === 0) emit(f, c0[0], m0[0], m2[0], c0[1], m0[1], m2[1]);
    else if (part === 1) emit(f, m0[0], c1[0], m1[0], m0[1], c1[1], m1[1]);
    else if (part === 2) emit(f, m2[0], m1[0], c2[0], m2[1], m1[1], c2[1]);
    else emit(f, m0[0], m1[0], m2[0], m0[1], m1[1], m2[1]);
  }
  const n = outF.length;
  const out: RMesh = {
    positions, triangles: Uint32Array.from(outT), material: new Int32Array(n), group: new Int32Array(n),
    uvs: hasUv ? new Float32Array(n * 6) : null, normals: hasN ? new Float32Array(n * 9) : null,
    parent: hasP ? new Int32Array(n) : null, bary: hasB ? new Float64Array(n * 9) : null,
  };
  for (let t = 0; t < n; t++) {
    const f = outF[t];
    out.material[t] = m.material[f]; out.group[t] = m.group[f];
    if (out.parent) out.parent[t] = m.parent![f];
    for (let c = 0; c < 3; c++) {
      const code = outC[t * 3 + c];
      const isMid = code < 0, ck = isMid ? -code - 1 : code, cf = (ck / 3) | 0, k = ck % 3;
      if (out.uvs) for (let d = 0; d < 2; d++) out.uvs[t * 6 + c * 2 + d] = isMid ? midUv(cf, k, d) : UV![cf * 6 + k * 2 + d];
      if (out.normals) {
        const x = isMid ? midN(cf, k, 0) : NR![cf * 9 + k * 3], y = isMid ? midN(cf, k, 1) : NR![cf * 9 + k * 3 + 1], z = isMid ? midN(cf, k, 2) : NR![cf * 9 + k * 3 + 2];
        // renormalised in float32, as numpy does
        const l = f32(Math.sqrt(f32(f32(f32(x * x) + f32(y * y)) + f32(z * z))));
        const q = l > 0 ? l : 1;
        out.normals[t * 9 + c * 3] = f32(x / q); out.normals[t * 9 + c * 3 + 1] = f32(y / q); out.normals[t * 9 + c * 3 + 2] = f32(z / q);
      }
      if (out.bary) for (let d = 0; d < 3; d++) out.bary[t * 9 + c * 3 + d] = isMid ? midB(cf, k, d) : BA![cf * 9 + k * 3 + d];
    }
  }
  return { mesh: out, count: nSplit };
}

/**
 * Splits edges until none is longer than `maxEdge` (Dark STL's _refine):
 * triangles already small enough are set aside each pass, as only long
 * edges are split and those are never theirs. `complete` is false when the
 * `budget` of vertices ran out first.
 */
function refine(m: RMesh, maxEdge: number, smooth: number, budget?: number, progress?: Progress): { mesh: RMesh; complete: boolean } {
  const finished: RMesh[] = [];
  let current = m;
  let complete = true;
  for (let it = 0; it < 64; it++) {
    const P = current.positions, T = current.triangles, nf = T.length / 3;
    const on: number[] = [], off: number[] = [];
    for (let f = 0; f < nf; f++) {
      let long = false;
      for (let k = 0; k < 3 && !long; k++) {
        const a = T[f * 3 + k] * 3, b = T[f * 3 + ((k + 1) % 3)] * 3;
        if (len3(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]) > maxEdge) long = true;
      }
      (long ? on : off).push(f);
    }
    if (on.length < nf) {
      finished.push(pickTriangles(current, off));
      current = pickTriangles(current, on);
    }
    if (!on.length) break;
    const next = splitLongEdges(current, maxEdge, smooth, undefined, budget === undefined ? undefined : budget - current.positions.length / 3);
    if (!next.mesh) { complete = false; break; }
    current = next.mesh;
    progress?.(Math.min(0.95, 0.15 * (it + 1)), `Subdividing: ${(current.positions.length / 3).toLocaleString('en')} vertices`);
  }
  if (current.triangles.length) finished.push(current);
  if (finished.length === 1 && finished[0] === m) return { mesh: m, complete };
  return { mesh: joinTriangles(finished, current.positions), complete };
}

/** Splits edges until none is longer than `maxEdge`; an error past `maxVertices`. */
export function subdivideMaxEdge(m: RMesh, maxEdge: number, opts: { maxVertices?: number; smooth?: number; progress?: Progress } = {}): RMesh {
  if (!(maxEdge > 0)) throw new Error('the longest edge must be more than 0');
  const r = refine(m, maxEdge, opts.smooth ?? 0, opts.maxVertices, opts.progress);
  if (!r.complete) throw new Error(`subdividing would make more than ${opts.maxVertices?.toLocaleString('en')} vertices`);
  return r.mesh;
}

/**
 * Adaptive subdivision to exactly `target` vertices (Dark STL's
 * subdivide_to_vertex_count): the edge limit lowered by √2 at a time while a
 * whole level fits, then the longest edges split, longest first, until the
 * count is reached. Every split adds one vertex, so the count is exact.
 */
export function subdivideToVertexCount(m: RMesh, target: number, opts: { smooth?: number; progress?: Progress } = {}): RMesh {
  const nv = () => current.positions.length / 3;
  let current = m;
  if (target <= nv() || !m.triangles.length) return m;
  const smooth = opts.smooth ?? 0;
  const { edges } = uniqueEdges(m.triangles, m.positions.length / 3);
  let level = 0;
  const P = m.positions;
  for (let e = 0; e < edges.length / 2; e++) {
    const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3;
    level = Math.max(level, len3(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]));
  }
  while (nv() < target) {
    level /= Math.SQRT2;
    opts.progress?.(Math.min(0.9, nv() / Math.max(target, 1)), `Subdividing: ${nv().toLocaleString('en')} of ${target.toLocaleString('en')} vertices`);
    const r = refine(current, level, smooth, target);
    current = r.mesh;
    if (!r.complete) break;
  }
  while (nv() < target) {
    const r = splitLongEdges(current, 0, smooth, target - nv());
    if (r.count === 0 || !r.mesh) break;
    current = r.mesh;
  }
  return current;
}
