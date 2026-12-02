// Checks before printing: walls thinner than the nozzle prints (a ray from
// each face straight into the model, to the surface on the other side), and
// painted details too narrow for it (each patch of one colour measured from
// its edge inwards: half its widest width is the deepest point's distance to
// the edge). A small bounding-volume tree makes the rays quick. Pure.

import type { IndexedMesh } from './mesh.ts';

/** A tree of boxes over the triangles, for the nearest hit along a ray. */
export class RayIndex {
  private P: ArrayLike<number>;
  private T: ArrayLike<number>;
  /** per node: min xyz, max xyz */
  private box: Float32Array;
  /** per node: first child (or −1 − first item for a leaf), and the item count of a leaf */
  private left: Int32Array;
  private right: Int32Array;
  private count: Int32Array;
  private items: Uint32Array;
  private nodes = 0;

  constructor(mesh: IndexedMesh) {
    this.P = mesh.positions; this.T = mesh.triangles;
    const n = mesh.triangles.length / 3;
    this.items = Uint32Array.from({ length: n }, (_, i) => i);
    const cap = 2 * n + 2;
    this.box = new Float32Array(cap * 6);
    this.left = new Int32Array(cap);
    this.right = new Int32Array(cap);
    this.count = new Int32Array(cap);
    const mid = new Float32Array(n * 3);
    const P = this.P, T = this.T;
    for (let f = 0; f < n; f++) for (let d = 0; d < 3; d++) mid[f * 3 + d] = (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3;
    if (n) this.build(0, n, mid);
  }

  private build(start: number, end: number, mid: Float32Array): number {
    const node = this.nodes++;
    const P = this.P, T = this.T, it = this.items, b = node * 6;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = start; i < end; i++) {
      const f = it[i];
      for (let k = 0; k < 3; k++) {
        const v = T[f * 3 + k] * 3;
        const x = P[v], y = P[v + 1], z = P[v + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    }
    this.box[b] = x0; this.box[b + 1] = y0; this.box[b + 2] = z0; this.box[b + 3] = x1; this.box[b + 4] = y1; this.box[b + 5] = z1;
    if (end - start <= 4) { this.left[node] = -1 - start; this.count[node] = end - start; return node; }
    // split at the middle of the longest side of the faces' middles
    let c0 = [Infinity, Infinity, Infinity], c1 = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) for (let d = 0; d < 3; d++) { const v = mid[it[i] * 3 + d]; if (v < c0[d]) c0[d] = v; if (v > c1[d]) c1[d] = v; }
    const axis = c1[0] - c0[0] >= c1[1] - c0[1] && c1[0] - c0[0] >= c1[2] - c0[2] ? 0 : c1[1] - c0[1] >= c1[2] - c0[2] ? 1 : 2;
    const at = (c0[axis] + c1[axis]) / 2;
    let i = start, j = end - 1;
    while (i <= j) {
      if (mid[it[i] * 3 + axis] < at) i++;
      else { const t = it[i]; it[i] = it[j]; it[j] = t; j--; }
    }
    let split = i;
    if (split === start || split === end) split = (start + end) >> 1;
    const l = this.build(start, split, mid);
    const r = this.build(split, end, mid);
    this.left[node] = l;
    this.right[node] = r;
    this.count[node] = 0;
    return node;
  }

  /** The distance to the nearest triangle (other than `skip`) the ray from `o` along unit `d` meets, and which, or null. */
  hit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, skip = -1, far = Infinity): { t: number; face: number } | null {
    if (!this.nodes) return null;
    const P = this.P, T = this.T, B = this.box;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = far, face = -1;
    const stack = [0];
    while (stack.length) {
      const node = stack.pop()!, b = node * 6;
      // the slab test
      let t0 = (B[b] - ox) * ix, t1 = (B[b + 3] - ox) * ix;
      let tmin = Math.min(t0, t1), tmax = Math.max(t0, t1);
      t0 = (B[b + 1] - oy) * iy; t1 = (B[b + 4] - oy) * iy;
      tmin = Math.max(tmin, Math.min(t0, t1)); tmax = Math.min(tmax, Math.max(t0, t1));
      t0 = (B[b + 2] - oz) * iz; t1 = (B[b + 5] - oz) * iz;
      tmin = Math.max(tmin, Math.min(t0, t1)); tmax = Math.min(tmax, Math.max(t0, t1));
      if (!(tmax >= Math.max(tmin, 0)) || tmin > best) continue;
      const l = this.left[node];
      if (l >= 0) { stack.push(l, this.right[node]); continue; }
      const start = -1 - l, end = start + this.count[node];
      for (let i = start; i < end; i++) {
        const f = this.items[i];
        if (f === skip) continue;
        const a = T[f * 3] * 3, bb = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
        const e1x = P[bb] - P[a], e1y = P[bb + 1] - P[a + 1], e1z = P[bb + 2] - P[a + 2];
        const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-14) continue;
        const inv = 1 / det;
        const sx = ox - P[a], sy = oy - P[a + 1], sz = oz - P[a + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > 1e-6 && t < best) { best = t; face = f; }
      }
    }
    return face < 0 ? null : { t: best, face };
  }
}

/**
 * Each face's wall thickness: how far a ray from its middle straight into the
 * model goes before it leaves it again, mm (Infinity where it never meets the
 * other side: an open surface). `progress` is told the share done.
 */
export function wallThickness(mesh: IndexedMesh, progress?: (fraction: number) => void): Float32Array {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const index = new RayIndex(mesh);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    if (progress && (f & 16383) === 0) progress(f / n);
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 0)) { out[f] = Infinity; continue; }
    nx /= l; ny /= l; nz /= l;
    const mx = (P[a] + P[b] + P[c]) / 3, my = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, mz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const hit = index.hit(mx, my, mz, -nx, -ny, -nz, f);
    out[f] = hit ? hit.t : Infinity;
  }
  return out;
}

export interface ThinSummary { faces: number; area: number; thinnest: number }

/** The faces thinner than `limit`, their area and the thinnest. */
export function thinFaces(mesh: IndexedMesh, thickness: Float32Array, limit: number): ThinSummary {
  const P = mesh.positions, T = mesh.triangles;
  let faces = 0, area = 0, thinnest = Infinity;
  for (let f = 0; f < thickness.length; f++) {
    if (!(thickness[f] < limit)) continue;
    faces++;
    thinnest = Math.min(thinnest, thickness[f]);
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return { faces, area, thinnest };
}

export interface Detail {
  colour: number;
  /** about how wide it is at its widest, mm */
  width: number;
  /** mm² */
  area: number;
  /** its triangles (of the mesh given) */
  faces: number[];
}

/**
 * Patches of one colour narrower than `limit` mm, on a mesh whose triangles
 * are each one colour (the paint baked, T-junctions closed). A patch's width
 * is twice the distance from its edge to its deepest point, measured along
 * the mesh's edges. Patches with no edge to another colour (a whole part) are
 * never too narrow.
 */
export function narrowDetails(mesh: IndexedMesh, faceMaterial: ArrayLike<number>, limit: number): Detail[] {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3, nv = P.length / 3;
  // faces across each edge
  const edgeFace = new Map<number, number>();
  const adj = new Int32Array(n * 3).fill(-1);
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k], b = T[f * 3 + ((k + 1) % 3)];
    const key = a < b ? a * nv + b : b * nv + a;
    const g = edgeFace.get(key);
    if (g === undefined) edgeFace.set(key, f * 3 + k);
    else { adj[f * 3 + k] = Math.floor(g / 3); adj[g] = f; edgeFace.delete(key); }
  }
  // patches: faces of one colour joined across edges
  const patch = new Int32Array(n).fill(-1);
  const patches: number[][] = [];
  for (let f = 0; f < n; f++) {
    if (patch[f] >= 0) continue;
    const id = patches.length, list: number[] = [], stack = [f];
    patch[f] = id;
    while (stack.length) {
      const g = stack.pop()!;
      list.push(g);
      for (let k = 0; k < 3; k++) { const h = adj[g * 3 + k]; if (h >= 0 && patch[h] < 0 && faceMaterial[h] === faceMaterial[g]) { patch[h] = id; stack.push(h); } }
    }
    patches.push(list);
  }
  // distance from every vertex to the nearest edge between colours, along the mesh's edges (Dijkstra)
  const dist = new Float64Array(nv).fill(Infinity);
  const heap: number[] = [];
  const push = (v: number, d: number) => {
    if (d >= dist[v]) return;
    dist[v] = d;
    heap.push(v);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (dist[heap[p]] <= dist[heap[i]]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = (): number => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && dist[heap[l]] < dist[heap[m]]) m = l;
        if (r < heap.length && dist[heap[r]] < dist[heap[m]]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const g = adj[f * 3 + k];
    if (g >= 0 && faceMaterial[g] !== faceMaterial[f]) { push(T[f * 3 + k], 0); push(T[f * 3 + ((k + 1) % 3)], 0); }
  }
  // the vertices' neighbours
  const nbStart = new Int32Array(nv + 1);
  for (let i = 0; i < T.length; i++) nbStart[T[i] + 1] += 2;
  for (let v = 0; v < nv; v++) nbStart[v + 1] += nbStart[v];
  const nb = new Int32Array(nbStart[nv]);
  const fill = nbStart.slice(0, nv);
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k], b = T[f * 3 + ((k + 1) % 3)], c = T[f * 3 + ((k + 2) % 3)];
    nb[fill[a]++] = b; nb[fill[a]++] = c;
  }
  const settled = new Uint8Array(nv);
  while (heap.length) {
    const v = pop();
    if (settled[v]) continue;
    settled[v] = 1;
    for (let i = nbStart[v]; i < nbStart[v + 1]; i++) {
      const w = nb[i];
      if (settled[w]) continue;
      push(w, dist[v] + Math.hypot(P[w * 3] - P[v * 3], P[w * 3 + 1] - P[v * 3 + 1], P[w * 3 + 2] - P[v * 3 + 2]));
    }
  }
  const out: Detail[] = [];
  for (const list of patches) {
    let deepest = 0, area = 0, bounded = false;
    for (const f of list) {
      const a = T[f * 3], b = T[f * 3 + 1], c = T[f * 3 + 2];
      const mx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, my = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, mz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
      let d = Infinity;
      for (const v of [a, b, c]) d = Math.min(d, dist[v] + Math.hypot(P[v * 3] - mx, P[v * 3 + 1] - my, P[v * 3 + 2] - mz));
      if (Number.isFinite(d)) bounded = true;
      deepest = Math.max(deepest, d);
      const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
      const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    if (!bounded || !Number.isFinite(deepest)) continue;
    const width = 2 * deepest;
    if (width < limit) out.push({ colour: faceMaterial[list[0]], width, area, faces: list });
  }
  return out.sort((a, b) => a.width - b.width);
}
