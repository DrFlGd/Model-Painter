// A flat map of the surface round a point, so a stamp can be laid on a curved
// model like a decal, without stretching: a discrete exponential map, grown
// over the mesh from the point (as in Schmidt, Grimm and Wyvill's "Interactive
// decal compositing with discrete exponential maps", 2006, here by unfolding
// triangles rather than by the tangent planes of vertices). The triangle under
// the point is laid flat in its own plane; from there each triangle across a
// side of one already laid out is unfolded about that side, keeping its sides'
// lengths, and its third corner placed. Corners are taken nearest first (by
// their distance from the point on the map, which is their distance over the
// surface on a surface that unrolls flat, and close to it on others), each at
// the mean of the places the triangles reaching it so far gave it that agree
// with the nearest. A cylinder
// or a box unrolls exactly; a sphere, within a percent or two over a stamp.
//
// Each corner reached gets (u, v) in millimetres in the stamp's frame. Only
// the surface joined to the point within the radius is reached. Pure.

import type { IndexedMesh } from './mesh.ts';

export type Vec3 = [number, number, number];

/** The map: per vertex (u, v), NaN where not reached; the triangles with every corner on it. */
export interface SurfaceMap {
  uv: Float64Array;
  faces: Int32Array;
  /** for each triangle of the mesh: whether it is on the map */
  inMap: Uint8Array;
  /** the point mapped to (0, 0) */
  origin: Vec3;
  /** the frame at the point: right (+u), up (+v) and the surface's normal, unit vectors */
  right: Vec3;
  up: Vec3;
  normal: Vec3;
}

/** For each vertex, the triangles that use it (compressed rows). */
export interface VertexFaces { start: Int32Array; faces: Int32Array }

export function vertexFaces(mesh: IndexedMesh): VertexFaces {
  const T = mesh.triangles, nv = mesh.positions.length / 3;
  const start = new Int32Array(nv + 1);
  for (let i = 0; i < T.length; i++) start[T[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const at = start.slice(0, nv);
  const faces = new Int32Array(T.length);
  for (let i = 0; i < T.length; i++) faces[at[T[i]]++] = (i / 3) | 0;
  return { start, faces };
}

const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** The unit normal of triangle `f` (by its winding). */
export function faceNormal(mesh: IndexedMesh, f: number): Vec3 {
  const P = mesh.positions, T = mesh.triangles;
  const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
  const pa = [P[a], P[a + 1], P[a + 2]], pb = [P[b], P[b + 1], P[b + 2]], pc = [P[c], P[c + 1], P[c + 2]];
  return norm(cross(sub(pb, pa), sub(pc, pa)));
}

/**
 * The frame of a stamp at a point of a surface with normal `normal`: `up` is
 * `upHint` laid into the surface (or, when that points along the normal, a
 * sideways direction), turned anticlockwise (as seen from outside) by
 * `angle` degrees with `right`; right × up = normal.
 */
export function stampFrame(normal: Vec3, upHint: Vec3, angle = 0): { right: Vec3; up: Vec3; normal: Vec3 } {
  const n = norm(normal);
  let up = sub(upHint, n.map((x) => x * dot(upHint, n)) as Vec3);
  if (Math.hypot(up[0], up[1], up[2]) < 1e-6) {
    const other: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
    up = sub(other, n.map((x) => x * dot(other, n)) as Vec3);
  }
  up = norm(up);
  const right = cross(up, n);
  const t = (angle * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return {
    right: [c * right[0] + s * up[0], c * right[1] + s * up[1], c * right[2] + s * up[2]],
    up: [-s * right[0] + c * up[0], -s * right[1] + c * up[1], -s * right[2] + c * up[2]],
    normal: n,
  };
}

/** A small binary heap of (key, value), smallest key first. */
class Heap {
  keys: number[] = [];
  vals: number[] = [];
  get size() { return this.keys.length; }
  push(k: number, v: number) {
    const K = this.keys, V = this.vals;
    let i = K.length;
    K.push(k); V.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= k) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = k; V[i] = v;
  }
  pop(): [number, number] {
    const K = this.keys, V = this.vals;
    const top: [number, number] = [K[0], V[0]];
    const k = K.pop()!, v = V.pop()!;
    if (K.length) {
      let i = 0;
      const n = K.length;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= k) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = k; V[i] = v;
    }
    return top;
  }
}

export interface MapOptions {
  /** how far over the surface to go, mm */
  radius: number;
  /** the stamp's up (laid into the surface at the point) */
  upHint: Vec3;
  /** degrees anticlockwise */
  angle?: number;
  /** the mesh's vertex → triangles table, when the caller keeps one */
  vertexFaces?: VertexFaces;
  /** the mesh's triangle adjacency (paint-fill.ts `faceAdjacency`), when the caller keeps one */
  adjacency?: Int32Array;
}

/**
 * The map of the surface round the point `w` (corner weights) of triangle
 * `face`, out to `radius` over the surface.
 */
export function surfaceMap(mesh: IndexedMesh, face: number, w: ArrayLike<number>, opts: MapOptions): SurfaceMap {
  const P = mesh.positions, T = mesh.triangles;
  const nv = P.length / 3, nf = T.length / 3;
  const vf = opts.vertexFaces ?? vertexFaces(mesh);
  const uv = new Float64Array(nv * 2).fill(NaN);
  // the places proposed for each corner: a list per vertex (its first proposal, then each one's next)
  const firstOf = new Int32Array(nv).fill(-1);
  const propX: number[] = [], propY: number[] = [], propNext: number[] = [], propVertex: number[] = [];
  const done = new Uint8Array(nv);
  const inMap = new Uint8Array(nf);
  const faces: number[] = [];
  const pos = (v: number): Vec3 => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
  const a0 = T[face * 3], b0 = T[face * 3 + 1], c0 = T[face * 3 + 2];
  const pa = pos(a0), pb = pos(b0), pc = pos(c0);
  const origin: Vec3 = [0, 1, 2].map((d) => pa[d] * w[0] + pb[d] * w[1] + pc[d] * w[2]) as Vec3;
  const frame = stampFrame(faceNormal(mesh, face), opts.upHint, opts.angle ?? 0);
  const R = Math.max(0, opts.radius);
  const heap = new Heap();
  const lay = (v: number, x: number, y: number) => { uv[v * 2] = x; uv[v * 2 + 1] = y; done[v] = 1; };
  for (const v of [a0, b0, c0]) {
    const d = sub(pos(v), origin);
    lay(v, dot(d, frame.right), dot(d, frame.up));
  }
  const sideOf = (ax: number, ay: number, bx: number, by: number, px: number, py: number) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const len = (p: number, q: number) => Math.hypot(P[p * 3] - P[q * 3], P[p * 3 + 1] - P[q * 3 + 1], P[p * 3 + 2] - P[q * 3 + 2]);
  // each triangle laid out passes its unfolding on across its sides
  const adj = opts.adjacency;
  const across = (f: number, k: number): number => {
    if (adj) return adj[f * 3 + k];
    // without the adjacency table: the triangle sharing both ends of side k
    const p = T[f * 3 + k], q = T[f * 3 + ((k + 1) % 3)];
    for (let i = vf.start[p]; i < vf.start[p + 1]; i++) {
      const g = vf.faces[i];
      if (g === f) continue;
      const t0 = T[g * 3], t1 = T[g * 3 + 1], t2 = T[g * 3 + 2];
      if (t0 === q || t1 === q || t2 === q) return g;
    }
    return -1;
  };
  const place = (f: number) => {
    inMap[f] = 1;
    faces.push(f);
    for (let k = 0; k < 3; k++) {
      const g = across(f, k);
      if (g < 0 || inMap[g]) continue;
      const p = T[f * 3 + k], q = T[f * 3 + ((k + 1) % 3)], o = T[f * 3 + ((k + 2) % 3)];
      // g's corner off the shared side
      let c = -1;
      for (let j = 0; j < 3; j++) { const t = T[g * 3 + j]; if (t !== p && t !== q) c = t; }
      if (c < 0 || done[c]) continue;
      const px = uv[p * 2], py = uv[p * 2 + 1], qx = uv[q * 2], qy = uv[q * 2 + 1];
      let ex = qx - px, ey = qy - py;
      const L2 = Math.hypot(ex, ey);
      if (!(L2 > 1e-12)) continue;
      // only across a side that comes within the radius: the triangle beyond reaches into the disc, however far
      // its corner lies (on a box of two triangles a face, every corner is far from the point)
      const t = Math.max(0, Math.min(1, -(px * ex + py * ey) / (L2 * L2)));
      if (Math.hypot(px + ex * t, py + ey * t) > R) continue;
      ex /= L2; ey /= L2;
      // lengths in 3D: the new corner's distance along the side and off it
      const lpq = len(p, q), lpc = len(p, c), lqc = len(q, c);
      if (!(lpq > 1e-12)) continue;
      const along = (lpc * lpc - lqc * lqc + lpq * lpq) / (2 * lpq);
      const off = Math.sqrt(Math.max(0, lpc * lpc - along * along));
      // across the side from f's own third corner
      const s = sideOf(px, py, qx, qy, uv[o * 2], uv[o * 2 + 1]) > 0 ? -1 : 1;
      const k2 = along * (L2 / lpq); // the side may have come out a little long or short: keep the point's share of it
      const x = px + ex * k2 - ey * off * s, y = py + ey * k2 + ex * off * s;
      const id = propX.length;
      propX.push(x); propY.push(y); propNext.push(firstOf[c]); propVertex.push(c);
      firstOf[c] = id;
      heap.push(Math.hypot(x, y), id);
    }
  };
  const ready = (f: number) => done[T[f * 3]] && done[T[f * 3 + 1]] && done[T[f * 3 + 2]];
  place(face);
  while (heap.size) {
    const [key, id] = heap.pop();
    // the vertex of this proposal (the one whose list holds it)
    const v = propVertex[id];
    if (done[v]) continue;
    // the mean of the places proposed so far that agree with the nearest (round a cone, such as a box's corner, the
    // ways round disagree: the nearest way wins)
    const bx = propX[id], by = propY[id], tol = Math.max(1e-6, key * 0.03);
    let sx = 0, sy = 0, k = 0;
    for (let q = firstOf[v]; q >= 0; q = propNext[q]) if (Math.hypot(propX[q] - bx, propY[q] - by) <= tol) { sx += propX[q]; sy += propY[q]; k++; }
    lay(v, sx / k, sy / k);
    for (let i = vf.start[v]; i < vf.start[v + 1]; i++) {
      const f = vf.faces[i];
      if (!inMap[f] && ready(f)) place(f);
    }
  }
  return { uv, faces: Int32Array.from(faces), inMap, origin, right: frame.right, up: frame.up, normal: frame.normal };
}

/** A point of triangle `f` (corner weights) on the map. */
export function mapPoint(m: SurfaceMap, mesh: IndexedMesh, f: number, w: ArrayLike<number>, out: [number, number] = [0, 0]): [number, number] {
  const T = mesh.triangles, uv = m.uv;
  const a = T[f * 3] * 2, b = T[f * 3 + 1] * 2, c = T[f * 3 + 2] * 2;
  out[0] = uv[a] * w[0] + uv[b] * w[1] + uv[c] * w[2];
  out[1] = uv[a + 1] * w[0] + uv[b + 1] * w[1] + uv[c + 1] * w[2];
  return out;
}

/** Finds where points of the map lie on the surface: a grid over the map's triangles. */
export class MapLocator {
  private cell: number;
  private x0: number;
  private y0: number;
  private nx: number;
  private ny: number;
  private start: Int32Array;
  private items: Int32Array;
  private m: SurfaceMap;
  private mesh: IndexedMesh;

  constructor(m: SurfaceMap, mesh: IndexedMesh) {
    this.m = m;
    this.mesh = mesh;
    const T = mesh.triangles, uv = m.uv;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of m.faces) for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      x0 = Math.min(x0, uv[v * 2]); x1 = Math.max(x1, uv[v * 2]);
      y0 = Math.min(y0, uv[v * 2 + 1]); y1 = Math.max(y1, uv[v * 2 + 1]);
    }
    if (!m.faces.length) { x0 = y0 = 0; x1 = y1 = 1; }
    const n = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(m.faces.length / 2))));
    this.cell = Math.max(x1 - x0, y1 - y0, 1e-9) / n;
    this.x0 = x0; this.y0 = y0;
    this.nx = Math.max(1, Math.ceil((x1 - x0) / this.cell) + 1);
    this.ny = Math.max(1, Math.ceil((y1 - y0) / this.cell) + 1);
    const counts = new Int32Array(this.nx * this.ny + 1);
    const span = (f: number, fn: (i: number) => void) => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (let k = 0; k < 3; k++) {
        const v = T[f * 3 + k];
        a = Math.min(a, uv[v * 2]); c = Math.max(c, uv[v * 2]);
        b = Math.min(b, uv[v * 2 + 1]); d = Math.max(d, uv[v * 2 + 1]);
      }
      const i0 = this.ix(a), i1 = this.ix(c), j0 = this.iy(b), j1 = this.iy(d);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * this.nx + i);
    };
    for (const f of m.faces) span(f, (i) => counts[i + 1]++);
    for (let i = 0; i < this.nx * this.ny; i++) counts[i + 1] += counts[i];
    this.start = counts;
    this.items = new Int32Array(counts[this.nx * this.ny]);
    const at = counts.slice(0, this.nx * this.ny);
    for (const f of m.faces) span(f, (i) => { this.items[at[i]++] = f; });
  }

  private ix(x: number) { return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cell))); }
  private iy(y: number) { return Math.max(0, Math.min(this.ny - 1, Math.floor((y - this.y0) / this.cell))); }

  /** The triangle and corner weights at (u, v) of the map, or null off it. */
  locate(u: number, v: number): { face: number; weights: [number, number, number] } | null {
    if (u < this.x0 - this.cell || v < this.y0 - this.cell || u > this.x0 + this.nx * this.cell || v > this.y0 + this.ny * this.cell) return null;
    const T = this.mesh.triangles, uv = this.m.uv;
    const c = this.iy(v) * this.nx + this.ix(u);
    let best: { face: number; weights: [number, number, number] } | null = null, bestIn = -Infinity;
    for (let i = this.start[c]; i < this.start[c + 1]; i++) {
      const f = this.items[i];
      const a = T[f * 3] * 2, b = T[f * 3 + 1] * 2, d = T[f * 3 + 2] * 2;
      const x0 = uv[a], y0 = uv[a + 1], x1 = uv[b], y1 = uv[b + 1], x2 = uv[d], y2 = uv[d + 1];
      const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(det) < 1e-18) continue;
      const l1 = ((u - x0) * (y2 - y0) - (x2 - x0) * (v - y0)) / det;
      const l2 = ((x1 - x0) * (v - y0) - (u - x0) * (y1 - y0)) / det;
      const l0 = 1 - l1 - l2;
      const inside = Math.min(l0, l1, l2);
      if (inside > bestIn) { bestIn = inside; best = { face: f, weights: [l0, l1, l2] }; }
      if (inside >= 0) break;
    }
    // a point a hair outside every triangle (on a seam of the map) still counts
    return best && bestIn > -1e-3 ? best : null;
  }

  /** The surface point at (u, v), or null off the map. */
  point(u: number, v: number): Vec3 | null {
    const hit = this.locate(u, v);
    if (!hit) return null;
    const P = this.mesh.positions, T = this.mesh.triangles, f = hit.face, w = hit.weights;
    const out: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) { const v3 = T[f * 3 + k] * 3; for (let d = 0; d < 3; d++) out[d] += P[v3 + d] * w[k]; }
    return out;
  }
}

/**
 * How far it is over the surface from a point of triangle `fa` (weights `wa`)
 * to one of `fb` (`wb`): their distance on the map grown from the first, so
 * the length of the shortest way over a surface that unrolls flat, and close
 * to it on others; at least the straight distance. Null when the second is
 * not joined to the first within `limit` mm.
 */
export function surfaceDistance(mesh: IndexedMesh, fa: number, wa: ArrayLike<number>, fb: number, wb: ArrayLike<number>, limit: number, tables: { vertexFaces?: VertexFaces; adjacency?: Int32Array } = {}): number | null {
  const P = mesh.positions, T = mesh.triangles;
  const at = (f: number, w: ArrayLike<number>): Vec3 => [0, 1, 2].map((d) => P[T[f * 3] * 3 + d] * w[0] + P[T[f * 3 + 1] * 3 + d] * w[1] + P[T[f * 3 + 2] * 3 + d] * w[2]) as Vec3;
  const a = at(fa, wa), b = at(fb, wb);
  const straight = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  if (fa === fb) return straight;
  const m = surfaceMap(mesh, fa, wa, { radius: limit, upHint: [0, 0, 1], ...tables });
  if (!m.inMap[fb]) return null;
  const [u, v] = mapPoint(m, mesh, fb, wb);
  return Math.max(straight, Math.hypot(u, v));
}
