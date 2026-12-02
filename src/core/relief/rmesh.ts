// The mesh the relief engine works on: welded vertices in double precision,
// and per triangle corner its UV, its shading normal and where it lies on the
// model's own triangle it came from (`parent`, `bary`), so the paint, UVs and
// materials can be carried from the model onto whatever the engine makes
// (subdivided, displaced, raised). As Dark STL's TriMesh (geometry/mesh.py),
// whose per-corner ("wedge") attributes keep a welded vertex on a UV seam or a
// hard edge without splitting the surface. Pure.

import type { IndexedMesh } from '../mesh.ts';

export interface RMesh {
  /** xyz per vertex */
  positions: Float64Array;
  /** 3 vertex indices per triangle */
  triangles: Uint32Array;
  /** UV per corner (6 per triangle), V down the picture; null when there are none */
  uvs: Float32Array | null;
  /** the shading normal per corner (9 per triangle); null when there are none */
  normals: Float32Array | null;
  /** material per triangle */
  material: Int32Array;
  /** part per triangle */
  group: Int32Array;
  /** the model's triangle each triangle is a piece of (−1: none) */
  parent: Int32Array | null;
  /** per corner, its weights of the parent triangle's corners (9 per triangle) */
  bary: Float64Array | null;
}

export const faceCountOf = (m: { triangles: ArrayLike<number> }) => m.triangles.length / 3;
export const vertexCountOf = (m: { positions: ArrayLike<number> }) => m.positions.length / 3;

/** An engine mesh of an app mesh: every triangle its own parent, at its own corners. */
export function fromIndexed(mesh: IndexedMesh, extra: { uvs?: Float32Array | null; material?: ArrayLike<number>; group?: ArrayLike<number>; normals?: Float32Array | null } = {}): RMesh {
  const n = mesh.triangles.length / 3;
  const bary = new Float64Array(n * 9);
  for (let f = 0; f < n; f++) { bary[f * 9] = 1; bary[f * 9 + 4] = 1; bary[f * 9 + 8] = 1; }
  return {
    positions: Float64Array.from(mesh.positions), triangles: Uint32Array.from(mesh.triangles),
    uvs: extra.uvs ? Float32Array.from(extra.uvs) : null,
    normals: extra.normals ?? null,
    material: extra.material ? Int32Array.from(extra.material) : new Int32Array(n),
    group: extra.group ? Int32Array.from(extra.group) : new Int32Array(n),
    parent: Int32Array.from({ length: n }, (_, i) => i), bary,
  };
}

export function toIndexed(m: RMesh): IndexedMesh {
  return { positions: Float32Array.from(m.positions), triangles: Uint32Array.from(m.triangles) };
}

export function copyMesh(m: RMesh): RMesh {
  return {
    positions: m.positions.slice(), triangles: m.triangles.slice(), uvs: m.uvs?.slice() ?? null, normals: m.normals?.slice() ?? null,
    material: m.material.slice(), group: m.group.slice(), parent: m.parent?.slice() ?? null, bary: m.bary?.slice() ?? null,
  };
}

/** Twice the area vector (the cross product of two sides) of every triangle. */
export function faceCross(P: ArrayLike<number>, T: ArrayLike<number>): Float64Array {
  const n = T.length / 3, out = new Float64Array(n * 3);
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    out[f * 3] = uy * vz - uz * vy; out[f * 3 + 1] = uz * vx - ux * vz; out[f * 3 + 2] = ux * vy - uy * vx;
  }
  return out;
}

export function faceAreas(P: ArrayLike<number>, T: ArrayLike<number>): Float64Array {
  const c = faceCross(P, T), n = T.length / 3, out = new Float64Array(n);
  for (let f = 0; f < n; f++) out[f] = 0.5 * Math.hypot(c[f * 3], c[f * 3 + 1], c[f * 3 + 2]);
  return out;
}

export function surfaceArea(P: ArrayLike<number>, T: ArrayLike<number>): number {
  let s = 0;
  for (const a of faceAreas(P, T)) s += a;
  return s;
}

export function faceNormals(P: ArrayLike<number>, T: ArrayLike<number>): Float64Array {
  const c = faceCross(P, T);
  for (let f = 0; f < c.length; f += 3) {
    const l = Math.hypot(c[f], c[f + 1], c[f + 2]);
    if (l > 0) { c[f] /= l; c[f + 1] /= l; c[f + 2] /= l; }
  }
  return c;
}

/** Area-weighted smooth normal of every vertex (Dark STL's vertex_normals). */
export function vertexNormals(P: ArrayLike<number>, T: ArrayLike<number>): Float64Array {
  const nv = P.length / 3, out = new Float64Array(nv * 3);
  const c = faceCross(P, T);
  for (let f = 0; f < T.length / 3; f++) for (let k = 0; k < 3; k++) {
    const v = T[f * 3 + k] * 3;
    out[v] += c[f * 3]; out[v + 1] += c[f * 3 + 1]; out[v + 2] += c[f * 3 + 2];
  }
  for (let v = 0; v < out.length; v += 3) {
    const l = Math.hypot(out[v], out[v + 1], out[v + 2]);
    if (l > 0) { out[v] /= l; out[v + 1] /= l; out[v + 2] /= l; }
  }
  return out;
}

/**
 * Shading normals per corner for a model that has none of its own: each
 * corner the area-weighted mean of the triangles round its vertex that bend
 * less than `crease` degrees from its own, so curved surfaces are smooth and
 * creases stay sharp (as the Look panel's smooth shading).
 */
export function cornerNormals(P: ArrayLike<number>, T: ArrayLike<number>, crease = 40): Float32Array {
  const n = T.length / 3, nv = P.length / 3;
  const c = faceCross(P, T), N = faceNormals(P, T);
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < T.length; i++) start[T[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const at = start.slice(0, nv), around = new Uint32Array(T.length);
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) around[at[T[f * 3 + k]]++] = f;
  const cos = Math.cos((crease * Math.PI) / 180);
  const out = new Float32Array(n * 9);
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const v = T[f * 3 + k];
    let x = 0, y = 0, z = 0;
    for (let i = start[v]; i < start[v + 1]; i++) {
      const g = around[i];
      if (N[g * 3] * N[f * 3] + N[g * 3 + 1] * N[f * 3 + 1] + N[g * 3 + 2] * N[f * 3 + 2] < cos) continue;
      x += c[g * 3]; y += c[g * 3 + 1]; z += c[g * 3 + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    out[f * 9 + k * 3] = x / l; out[f * 9 + k * 3 + 1] = y / l; out[f * 9 + k * 3 + 2] = z / l;
  }
  return out;
}

/**
 * The mesh's edges, each once, ordered by (lower vertex, higher vertex) as
 * numpy's unique over `lo * n + hi` orders them (Dark STL's edges_unique),
 * and for every triangle corner k the edge from corner k to k + 1. Two
 * counting-sort passes, so a few million edges take a moment, not seconds.
 */
export function uniqueEdges(T: ArrayLike<number>, nv: number): { edges: Uint32Array; faceEdge: Uint32Array } {
  const m = T.length;
  const lo = new Uint32Array(m), hi = new Uint32Array(m);
  for (let f = 0; f < m / 3; f++) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k], b = T[f * 3 + ((k + 1) % 3)];
    lo[f * 3 + k] = a < b ? a : b; hi[f * 3 + k] = a < b ? b : a;
  }
  const count = new Uint32Array(nv + 1);
  const pass = (key: Uint32Array, order: Uint32Array): Uint32Array => {
    count.fill(0);
    for (let i = 0; i < m; i++) count[key[order[i]] + 1]++;
    for (let v = 0; v < nv; v++) count[v + 1] += count[v];
    const out = new Uint32Array(m);
    for (let i = 0; i < m; i++) out[count[key[order[i]]]++] = order[i];
    return out;
  };
  let order: Uint32Array = new Uint32Array(m);
  for (let i = 0; i < m; i++) order[i] = i;
  order = pass(hi, order);
  order = pass(lo, order);
  const faceEdge = new Uint32Array(m);
  const edges: number[] = [];
  let e = -1, pl = -1, ph = -1;
  for (let i = 0; i < m; i++) {
    const c = order[i];
    if (lo[c] !== pl || hi[c] !== ph) { e++; pl = lo[c]; ph = hi[c]; edges.push(pl, ph); }
    faceEdge[c] = e;
  }
  return { edges: Uint32Array.from(edges), faceEdge };
}

export function edgeLengths(P: ArrayLike<number>, edges: ArrayLike<number>): Float64Array {
  const out = new Float64Array(edges.length / 2);
  for (let e = 0; e < out.length; e++) {
    const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3;
    out[e] = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
  }
  return out;
}

/** Each vertex's neighbours along edges, as CSR (start per vertex, then the neighbours). */
export function vertexNeighbours(edges: ArrayLike<number>, nv: number): { start: Uint32Array; other: Uint32Array } {
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < edges.length; i++) start[edges[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const at = start.slice(0, nv), other = new Uint32Array(edges.length);
  for (let e = 0; e < edges.length / 2; e++) {
    const a = edges[e * 2], b = edges[e * 2 + 1];
    other[at[a]++] = b; other[at[b]++] = a;
  }
  return { start, other };
}

/** The triangles round every vertex, as CSR. */
export function vertexFaceTable(T: ArrayLike<number>, nv: number): { start: Uint32Array; faces: Uint32Array } {
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < T.length; i++) start[T[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const at = start.slice(0, nv), faces = new Uint32Array(T.length);
  for (let f = 0; f < T.length / 3; f++) for (let k = 0; k < 3; k++) faces[at[T[f * 3 + k]]++] = f;
  return { start, faces };
}

/** Whether every edge has exactly two triangles, one each way (a closed, consistently wound surface). */
export function isClosed(T: ArrayLike<number>, nv: number): boolean {
  const { edges, faceEdge } = uniqueEdges(T, nv);
  const fwd = new Int32Array(edges.length / 2), back = new Int32Array(edges.length / 2);
  for (let i = 0; i < T.length; i++) {
    const f = Math.floor(i / 3), k = i % 3;
    const a = T[f * 3 + k];
    if (a === edges[faceEdge[i] * 2]) fwd[faceEdge[i]]++; else back[faceEdge[i]]++;
  }
  for (let e = 0; e < fwd.length; e++) if (fwd[e] !== 1 || back[e] !== 1) return false;
  return true;
}

export function signedVolume(P: ArrayLike<number>, T: ArrayLike<number>): number {
  let v = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/** The box round the vertices. */
export function boxOf(P: ArrayLike<number>): { min: number[]; max: number[]; size: number } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { const x = P[i + d]; if (x < min[d]) min[d] = x; if (x > max[d]) max[d] = x; }
  if (!P.length) return { min: [0, 0, 0], max: [0, 0, 0], size: 0 };
  return { min, max, size: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) };
}

/** The faces picked, over the same vertices (indices unchanged). */
export function pickTriangles(m: RMesh, keep: ArrayLike<number>): RMesh {
  const n = keep.length;
  const T = new Uint32Array(n * 3), mat = new Int32Array(n), grp = new Int32Array(n);
  const uv = m.uvs ? new Float32Array(n * 6) : null, nr = m.normals ? new Float32Array(n * 9) : null;
  const par = m.parent ? new Int32Array(n) : null, ba = m.bary ? new Float64Array(n * 9) : null;
  for (let i = 0; i < n; i++) {
    const f = keep[i];
    T[i * 3] = m.triangles[f * 3]; T[i * 3 + 1] = m.triangles[f * 3 + 1]; T[i * 3 + 2] = m.triangles[f * 3 + 2];
    mat[i] = m.material[f]; grp[i] = m.group[f];
    if (uv) for (let k = 0; k < 6; k++) uv[i * 6 + k] = m.uvs![f * 6 + k];
    if (nr) for (let k = 0; k < 9; k++) nr[i * 9 + k] = m.normals![f * 9 + k];
    if (par) par[i] = m.parent![f];
    if (ba) for (let k = 0; k < 9; k++) ba[i * 9 + k] = m.bary![f * 9 + k];
  }
  return { positions: m.positions, triangles: T, uvs: uv, normals: nr, material: mat, group: grp, parent: par, bary: ba };
}

/** Face sets over (a prefix of) the same vertices, joined. */
export function joinTriangles(parts: RMesh[], positions: Float64Array): RMesh {
  const n = parts.reduce((s, p) => s + p.triangles.length / 3, 0);
  const has = (k: keyof RMesh) => parts.every((p) => p[k] !== null);
  const out: RMesh = {
    positions, triangles: new Uint32Array(n * 3), material: new Int32Array(n), group: new Int32Array(n),
    uvs: has('uvs') ? new Float32Array(n * 6) : null, normals: has('normals') ? new Float32Array(n * 9) : null,
    parent: has('parent') ? new Int32Array(n) : null, bary: has('bary') ? new Float64Array(n * 9) : null,
  };
  let at = 0;
  for (const p of parts) {
    const k = p.triangles.length / 3;
    out.triangles.set(p.triangles, at * 3); out.material.set(p.material, at); out.group.set(p.group, at);
    if (out.uvs) out.uvs.set(p.uvs!, at * 6);
    if (out.normals) out.normals.set(p.normals!, at * 9);
    if (out.parent) out.parent.set(p.parent!, at);
    if (out.bary) out.bary.set(p.bary!, at * 9);
    at += k;
  }
  return out;
}

/** Edge length of an equilateral mesh with `vertices` vertices covering `area` (Dark STL's edge_length_for_vertex_count). */
export function edgeForVertexCount(area: number, vertices: number): number {
  return Math.sqrt((2 * area) / (Math.sqrt(3) * Math.max(vertices, 1)));
}

export type Progress = (fraction: number, text: string) => void;
