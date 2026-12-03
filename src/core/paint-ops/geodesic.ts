// Paths over the surface, for lines drawn from point to point: the shortest
// way along the mesh between two points of it, over a graph of the corners
// and the middles of the edges (so a path can cut across a triangle rather
// than zigzag along its sides), searched outward from the start with A*.
// And the nearest point of the mesh to a point, for a symmetric tool to find
// where its mirrored click lands. Pure.

import type { PaintModel } from '../paint-model.ts';
import type { IndexedMesh, V3 } from '../mesh.ts';

export interface SurfacePoint { face: number; point: V3 }

/** For each vertex, the triangles round it (compressed rows). */
export function vertexFaces(mesh: IndexedMesh): { start: Uint32Array; faces: Uint32Array } {
  const T = mesh.triangles, nv = mesh.positions.length / 3;
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < T.length; i++) start[T[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nv);
  const faces = new Uint32Array(T.length);
  for (let i = 0; i < T.length; i++) faces[fill[T[i]]++] = (i / 3) | 0;
  return { start, faces };
}

const cache = new WeakMap<IndexedMesh, { start: Uint32Array; faces: Uint32Array }>();
const around = (mesh: IndexedMesh) => { let c = cache.get(mesh); if (!c) cache.set(mesh, (c = vertexFaces(mesh))); return c; };

/** A binary min-heap of (key, item). */
class Heap {
  keys: number[] = [];
  items: number[] = [];
  get size() { return this.keys.length; }
  push(k: number, item: number) {
    const K = this.keys, I = this.items;
    let i = K.length;
    K.push(k); I.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= k) break;
      K[i] = K[p]; I[i] = I[p]; i = p;
    }
    K[i] = k; I[i] = item;
  }
  pop(): number {
    const K = this.keys, I = this.items, top = I[0];
    const k = K.pop()!, item = I.pop()!;
    if (K.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = -1;
        if (l < K.length && K[l] < k) s = l;
        if (r < K.length && K[r] < (s < 0 ? k : K[l])) s = r;
        if (s < 0) break;
        K[i] = K[s]; I[i] = I[s]; i = s;
      }
      K[i] = k; I[i] = item;
    }
    return top;
  }
}
export { Heap };

/**
 * The shortest way over the surface from `a` to `b`, as flat xyz points
 * (starting at a, ending at b). Null when they are on parts that do not
 * join. `limit` caps the graph nodes looked at.
 */
export function surfacePath(model: PaintModel, a: SurfacePoint, b: SurfacePoint, limit = 2_000_000): number[] | null {
  const mesh = model.mesh, P = mesh.positions, T = mesh.triangles, nv = P.length / 3;
  if (a.face === b.face) return [...a.point, ...b.point];
  const adj = model.faceAdjacency;
  const { start, faces } = around(mesh);
  // nodes: vertex v is v; the middle of a triangle's side k is nv + (the lower triangle across it) * 3 + its side there
  const sideNode = (f: number, k: number): number => {
    const g = adj[f * 3 + k];
    if (g < 0 || f < g) return nv + f * 3 + k;
    const back = adj[g * 3] === f ? 0 : adj[g * 3 + 1] === f ? 1 : 2;
    return nv + g * 3 + back;
  };
  const pos = (node: number, out: number[]) => {
    if (node < nv) { out[0] = P[node * 3]; out[1] = P[node * 3 + 1]; out[2] = P[node * 3 + 2]; return out; }
    const e = node - nv, f = (e / 3) | 0, k = e % 3;
    const i = T[f * 3 + k] * 3, j = T[f * 3 + ((k + 1) % 3)] * 3;
    for (let d = 0; d < 3; d++) out[d] = (P[i + d] + P[j + d]) / 2;
    return out;
  };
  const nodesOf = (f: number, out: number[]) => {
    out.length = 0;
    for (let k = 0; k < 3; k++) out.push(T[f * 3 + k], sideNode(f, k));
    return out;
  };
  const target = new Set(nodesOf(b.face, []));
  const dist = new Map<number, number>(), prev = new Map<number, number>();
  const heap = new Heap();
  const p = [0, 0, 0], q = [0, 0, 0];
  const h = (x: number[]) => Math.hypot(x[0] - b.point[0], x[1] - b.point[1], x[2] - b.point[2]);
  const START = -1, GOAL = -2;
  for (const n of nodesOf(a.face, [])) {
    pos(n, p);
    const d = Math.hypot(p[0] - a.point[0], p[1] - a.point[1], p[2] - a.point[2]);
    if (d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, START); heap.push(d + h(p), n); }
  }
  let best = Infinity, last = -1, seen = 0;
  const ring: number[] = [];
  while (heap.size) {
    const n = heap.pop();
    const dn = dist.get(n)!;
    pos(n, p);
    if (dn + h(p) >= best) break;
    if (++seen > limit) break;
    if (target.has(n)) {
      const total = dn + h(p);
      if (total < best) { best = total; last = n; }
    }
    // the triangles this node is on
    const tris = n < nv ? faces.subarray(start[n], start[n + 1]) : (() => { const e = n - nv, f = (e / 3) | 0, g = adj[e]; return g >= 0 ? [f, g] : [f]; })();
    for (const f of tris) {
      for (const m of nodesOf(f, ring)) {
        if (m === n) continue;
        pos(m, q);
        const dm = dn + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        if (dm < (dist.get(m) ?? Infinity)) { dist.set(m, dm); prev.set(m, n); heap.push(dm + h(q), m); }
      }
    }
  }
  if (last < 0) return null;
  const chain: number[] = [];
  for (let n = last; n !== START && n !== GOAL; n = prev.get(n)!) chain.push(n);
  chain.reverse();
  const out = [...a.point];
  for (const n of chain) out.push(...pos(n, p));
  out.push(...b.point);
  return straighten(out);
}

/** Drops points a path passes straight through (within a hair), so a line along a flat face is a few long segments. */
function straighten(pts: number[]): number[] {
  const n = pts.length / 3;
  if (n < 3) return pts;
  const keep = [0];
  for (let i = 1; i < n - 1; i++) {
    const a = keep[keep.length - 1];
    const ax = pts[a * 3], ay = pts[a * 3 + 1], az = pts[a * 3 + 2];
    const bx = pts[(i + 1) * 3] - ax, by = pts[(i + 1) * 3 + 1] - ay, bz = pts[(i + 1) * 3 + 2] - az;
    const px = pts[i * 3] - ax, py = pts[i * 3 + 1] - ay, pz = pts[i * 3 + 2] - az;
    const cx = py * bz - pz * by, cy = pz * bx - px * bz, cz = px * by - py * bx;
    const len = Math.hypot(bx, by, bz);
    if (len > 0 && Math.hypot(cx, cy, cz) / len < 1e-4 && px * bx + py * by + pz * bz > 0) continue;
    keep.push(i);
  }
  keep.push(n - 1);
  return keep.flatMap((i) => [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]]);
}

/** The nearest point of the mesh to `p` (optionally only on triangles facing like `normal`), with its triangle and corner weights. */
export function closestPoint(model: PaintModel, p: ArrayLike<number>, normal?: ArrayLike<number>): { face: number; point: V3; weights: [number, number, number]; dist: number } | null {
  const P = model.mesh.positions, T = model.mesh.triangles, C = model.centroids, R = model.radii, N = model.faceNormals;
  let best = Infinity, face = -1;
  let w: [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
  for (let f = 0; f < model.count; f++) {
    const dx = C[f * 3] - p[0], dy = C[f * 3 + 1] - p[1], dz = C[f * 3 + 2] - p[2];
    const lower = Math.sqrt(dx * dx + dy * dy + dz * dz) - R[f];
    if (lower > 0 && lower * lower >= best) continue;
    if (normal && N[f * 3] * normal[0] + N[f * 3 + 1] * normal[1] + N[f * 3 + 2] * normal[2] < 0.3) continue;
    const r = closestOnTriangle(p, P, T[f * 3] * 3, T[f * 3 + 1] * 3, T[f * 3 + 2] * 3);
    if (r.d2 < best) { best = r.d2; face = f; w = r.w; }
  }
  if (face < 0) return null;
  const point = model.point(face, w) as V3;
  return { face, point, weights: w, dist: Math.sqrt(best) };
}

/** Ericson's closest point on a triangle (Real-Time Collision Detection 5.1.5), as corner weights. */
export function closestOnTriangle(p: ArrayLike<number>, P: ArrayLike<number>, ia: number, ib: number, ic: number): { d2: number; w: [number, number, number] } {
  const ax = P[ia], ay = P[ia + 1], az = P[ia + 2];
  const abx = P[ib] - ax, aby = P[ib + 1] - ay, abz = P[ib + 2] - az, acx = P[ic] - ax, acy = P[ic + 1] - ay, acz = P[ic + 2] - az;
  const apx = p[0] - ax, apy = p[1] - ay, apz = p[2] - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let s = 0, t = 0;
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = p[0] - P[ib], bpy = p[1] - P[ib + 1], bpz = p[2] - P[ib + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = p[0] - P[ic], cpy = p[1] - P[ic + 1], cpz = p[2] - P[ic + 2];
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { s = 1; t = 0; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { s = d1 / (d1 - d3); t = 0; }
    else if (d6 >= 0 && d5 <= d6) { s = 0; t = 1; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { s = 0; t = d2 / (d2 - d6); }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const k = (d4 - d3) / ((d4 - d3) + (d5 - d6)); s = 1 - k; t = k; }
    else { const den = 1 / (va + vb + vc); s = vb * den; t = vc * den; }
  }
  const qx = ax + abx * s + acx * t - p[0], qy = ay + aby * s + acy * t - p[1], qz = az + abz * s + acz * t - p[2];
  return { d2: qx * qx + qy * qy + qz * qz, w: [1 - s - t, s, t] };
}

/**
 * The triangles joined to `seeds` (across edges) that come within `reach` of
 * what `dist` measures (a path, a shape): the stretch of surface a tool can
 * reach without jumping through a thin wall to its other side.
 */
export function facesNear(model: PaintModel, seeds: Iterable<number>, reach: number, dist: (x: number, y: number, z: number, within: number) => number, cap = 5_000_000): number[] {
  const C = model.centroids, R = model.radii, adj = model.faceAdjacency;
  const seen = new Uint8Array(model.count);
  const out: number[] = [];
  const stack: number[] = [];
  for (const f of seeds) if (f >= 0 && f < model.count && !seen[f]) { seen[f] = 1; stack.push(f); }
  while (stack.length && out.length < cap) {
    const f = stack.pop()!;
    out.push(f);
    for (let k = 0; k < 3; k++) {
      const g = adj[f * 3 + k];
      if (g < 0 || seen[g]) continue;
      seen[g] = 1;
      if (dist(C[g * 3], C[g * 3 + 1], C[g * 3 + 2], reach + R[g]) - R[g] <= reach) stack.push(g);
    }
  }
  return out;
}
