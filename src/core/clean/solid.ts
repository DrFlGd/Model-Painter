// A closed surface to ask whether points are inside it, and how deep (Dark
// STL's clean.Solid). Inside is the winding number along a ray: each crossing
// of the surface above the point counts +1 or −1 by which way the surface
// faces there; a point inside a closed surface is wound once, outside the
// crossings cancel. The rays go up a slightly turned Z axis (so they don't
// run along the model's own axis-aligned edges), and the triangles are binned
// in a grid across the ray, so each point meets only the few above it. Pure.

import { KdTree, triangleDistance } from './spatial.ts';

/** A small fixed turn: Ry(0.0217) · Rx(0.0123), row-major. */
export const TURN: number[] = (() => {
  const a = 0.0123, b = 0.0217;
  const rx = [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
  const ry = [Math.cos(b), 0, Math.sin(b), 0, 1, 0, -Math.sin(b), 0, Math.cos(b)];
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += ry[r * 3 + k] * rx[k * 3 + c];
  return out;
})();

const MAX_PAIRS = 6_000_000;

export class Solid {
  readonly lo: [number, number, number];
  readonly hi: [number, number, number];
  private V: Float64Array;
  private F: Int32Array;
  /** the triangles turned, 9 numbers each */
  private tri: Float64Array;
  private origin: [number, number];
  private h: number;
  private shape: [number, number];
  private cellTris: Int32Array;
  private cellStart: Int32Array;
  private soup: Float64Array<ArrayBufferLike> | null = null;
  private soupTree: KdTree | null = null;
  private soupReach = 0;

  constructor(vertices: ArrayLike<number>, faces: ArrayLike<number>) {
    this.V = Float64Array.from(vertices);
    this.F = Int32Array.from(faces);
    const V = this.V, F = this.F, n = F.length / 3;
    this.lo = [Infinity, Infinity, Infinity]; this.hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < V.length; i += 3) for (let d = 0; d < 3; d++) { this.lo[d] = Math.min(this.lo[d], V[i + d]); this.hi[d] = Math.max(this.hi[d], V[i + d]); }
    const tri = new Float64Array(n * 9);
    const R = TURN;
    for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
      const v = F[f * 3 + k] * 3, x = V[v], y = V[v + 1], z = V[v + 2];
      for (let d = 0; d < 3; d++) tri[f * 9 + k * 3 + d] = R[d * 3] * x + R[d * 3 + 1] * y + R[d * 3 + 2] * z;
    }
    this.tri = tri;
    const lo2x = new Float64Array(n), lo2y = new Float64Array(n), hi2x = new Float64Array(n), hi2y = new Float64Array(n);
    let ox = Infinity, oy = Infinity, mx = -Infinity, my = -Infinity;
    for (let f = 0; f < n; f++) {
      const o = f * 9;
      lo2x[f] = Math.min(tri[o], tri[o + 3], tri[o + 6]); hi2x[f] = Math.max(tri[o], tri[o + 3], tri[o + 6]);
      lo2y[f] = Math.min(tri[o + 1], tri[o + 4], tri[o + 7]); hi2y[f] = Math.max(tri[o + 1], tri[o + 4], tri[o + 7]);
      ox = Math.min(ox, lo2x[f]); oy = Math.min(oy, lo2y[f]); mx = Math.max(mx, hi2x[f]); my = Math.max(my, hi2y[f]);
    }
    this.origin = [ox, oy];
    const sx = Math.max(mx - ox, 1e-12), sy = Math.max(my - oy, 1e-12);
    let h = Math.max(Math.sqrt((sx * sy) / Math.max(n, 1)), Math.max(sx, sy) / 256, 1e-12);
    const i0x = new Int32Array(n), i0y = new Int32Array(n), i1x = new Int32Array(n), i1y = new Int32Array(n);
    let pairs = 0;
    for (;;) {
      pairs = 0;
      for (let f = 0; f < n; f++) {
        i0x[f] = Math.floor((lo2x[f] - ox) / h); i0y[f] = Math.floor((lo2y[f] - oy) / h);
        i1x[f] = Math.floor((hi2x[f] - ox) / h); i1y[f] = Math.floor((hi2y[f] - oy) / h);
        pairs += (i1x[f] - i0x[f] + 1) * (i1y[f] - i0y[f] + 1);
      }
      if (pairs <= MAX_PAIRS) break;
      h *= 1.6;
    }
    this.h = h;
    let w = 0, ht = 0;
    for (let f = 0; f < n; f++) { w = Math.max(w, i1x[f] + 1); ht = Math.max(ht, i1y[f] + 1); }
    this.shape = [w, ht];
    // the triangles of each cell, cell by cell (a counting sort, which keeps their order)
    const cells = w * ht;
    const start = new Int32Array(cells + 1);
    for (let f = 0; f < n; f++) for (let cx = i0x[f]; cx <= i1x[f]; cx++) for (let cy = i0y[f]; cy <= i1y[f]; cy++) start[cx * ht + cy + 1]++;
    for (let c = 0; c < cells; c++) start[c + 1] += start[c];
    const at = start.slice(0, cells);
    const cellTris = new Int32Array(pairs);
    for (let f = 0; f < n; f++) for (let cy = i0y[f]; cy <= i1y[f]; cy++) for (let cx = i0x[f]; cx <= i1x[f]; cx++) cellTris[at[cx * ht + cy]++] = f;
    this.cellTris = cellTris;
    this.cellStart = start;
  }

  /** The winding number of the surface around each point (0 outside; ±1 inside, by its facing). */
  winding(points: ArrayLike<number>): Float64Array {
    const np = (points.length / 3) | 0;
    const out = new Float64Array(np);
    const R = TURN, tri = this.tri, [ox, oy] = this.origin, h = this.h, [w, ht] = this.shape;
    for (let i = 0; i < np; i++) {
      const px = points[i * 3], py = points[i * 3 + 1], pz = points[i * 3 + 2];
      if (!(px >= this.lo[0] && py >= this.lo[1] && pz >= this.lo[2] && px <= this.hi[0] && py <= this.hi[1] && pz <= this.hi[2])) continue;
      const qx = R[0] * px + R[1] * py + R[2] * pz, qy = R[3] * px + R[4] * py + R[5] * pz, qz = R[6] * px + R[7] * py + R[8] * pz;
      const cx = Math.floor((qx - ox) / h), cy = Math.floor((qy - oy) / h);
      if (cx < 0 || cy < 0 || cx >= w || cy >= ht) continue;
      const cell = cx * ht + cy;
      let s = 0;
      for (let j = this.cellStart[cell]; j < this.cellStart[cell + 1]; j++) {
        const o = this.cellTris[j] * 9;
        const ax = tri[o], ay = tri[o + 1], bx = tri[o + 3], by = tri[o + 4], ccx = tri[o + 6], ccy = tri[o + 7];
        const d = (bx - ax) * (ccy - ay) - (by - ay) * (ccx - ax);
        if (d === 0) continue;
        const w1 = ((qx - ax) * (ccy - ay) - (qy - ay) * (ccx - ax)) / d;
        const w2 = ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax)) / d;
        const w0 = 1 - w1 - w2;
        if (!(w0 >= 0 && w1 >= 0 && w2 >= 0)) continue;
        const z = w0 * tri[o + 2] + w1 * tri[o + 5] + w2 * tri[o + 8];
        if (z > qz) s += Math.sign(d);
      }
      out[i] = s;
    }
    return out;
  }

  /** Whether each point is inside. */
  contains(points: ArrayLike<number>): Uint8Array {
    const w = this.winding(points);
    return Uint8Array.from(w, (x) => (Math.abs(Math.round(x)) >= 1 ? 1 : 0));
  }

  /** How far each point is from the surface, where it is under `limit` (Infinity beyond it). */
  distance(points: ArrayLike<number>, limit = Infinity): Float64Array {
    if (!this.soup) {
      const F = this.F, V = this.V, n = F.length / 3;
      let tri: Float64Array<ArrayBufferLike> = new Float64Array(n * 9);
      const edges: number[] = [];
      for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
        const v = F[f * 3 + k] * 3;
        tri[f * 9 + k * 3] = V[v]; tri[f * 9 + k * 3 + 1] = V[v + 1]; tri[f * 9 + k * 3 + 2] = V[v + 2];
      }
      for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
        const a = f * 9 + k * 3, b = f * 9 + ((k + 2) % 3) * 3;
        edges.push(Math.hypot(tri[a] - tri[b], tri[a + 1] - tri[b + 1], tri[a + 2] - tri[b + 2]));
      }
      tri = soup(tri, Math.max(median(edges) * 2, 1e-9));
      this.soup = tri;
      const m = tri.length / 9;
      const centres = new Float64Array(m * 3);
      let reach = 0;
      for (let t = 0; t < m; t++) {
        const o = t * 9;
        for (let d = 0; d < 3; d++) centres[t * 3 + d] = (tri[o + d] + tri[o + 3 + d] + tri[o + 6 + d]) / 3;
        for (let k = 0; k < 3; k++) reach = Math.max(reach, Math.hypot(tri[o + k * 3] - centres[t * 3], tri[o + k * 3 + 1] - centres[t * 3 + 1], tri[o + k * 3 + 2] - centres[t * 3 + 2]));
      }
      this.soupTree = new KdTree(centres, m);
      this.soupReach = reach;
    }
    return closestDistance(points, this.soup, this.soupTree!, this.soupReach, limit);
  }
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Triangles (9 numbers each) with each longer than `longest` split in four
 * until none is (or `rounds` passes): small enough that the nearest centres
 * give the nearest triangles (for distances only: they don't join up).
 */
export function soup(tri: Float64Array<ArrayBufferLike>, longest: number, rounds = 6): Float64Array<ArrayBufferLike> {
  for (let r = 0; r < rounds; r++) {
    const n = tri.length / 9;
    const big = new Uint8Array(n);
    let count = 0;
    for (let t = 0; t < n; t++) {
      const o = t * 9;
      let e = 0;
      for (let k = 0; k < 3; k++) {
        const a = o + k * 3, b = o + ((k + 2) % 3) * 3;
        e = Math.max(e, Math.hypot(tri[a] - tri[b], tri[a + 1] - tri[b + 1], tri[a + 2] - tri[b + 2]));
      }
      if (e > longest) { big[t] = 1; count++; }
    }
    if (!count || n > 4_000_000) break;
    const out = new Float64Array((n - count + count * 4) * 9);
    let at = 0;
    for (let t = 0; t < n; t++) if (!big[t]) { out.set(tri.subarray(t * 9, t * 9 + 9), at); at += 9; }
    const put = (p: number[]) => { for (const x of p) out[at++] = x; };
    // the four children of every triangle split, a kind at a time (as numpy stacks them)
    for (let kind = 0; kind < 4; kind++) for (let t = 0; t < n; t++) {
      if (!big[t]) continue;
      const o = t * 9;
      const a = [tri[o], tri[o + 1], tri[o + 2]], b = [tri[o + 3], tri[o + 4], tri[o + 5]], c = [tri[o + 6], tri[o + 7], tri[o + 8]];
      const ab = a.map((x, i) => (x + b[i]) / 2), bc = b.map((x, i) => (x + c[i]) / 2), ca = c.map((x, i) => (x + a[i]) / 2);
      if (kind === 0) put([...a, ...ab, ...ca]);
      else if (kind === 1) put([...ab, ...b, ...bc]);
      else if (kind === 2) put([...ca, ...bc, ...c]);
      else put([...ab, ...bc, ...ca]);
    }
    tri = out;
  }
  return tri;
}

/**
 * Distance from each point to the nearest of the triangles, where it is under
 * `limit` (Infinity beyond it): the triangles of the nearest `k` centres
 * (within the limit and the triangles' reach), measured exactly.
 */
export function closestDistance(points: ArrayLike<number>, tri: Float64Array<ArrayBufferLike>, tree: KdTree, reach: number, limit = Infinity, k = 12): Float64Array {
  const np = (points.length / 3) | 0;
  const out = new Float64Array(np).fill(Infinity);
  const m = tri.length / 9;
  if (!m || !np) return out;
  const kk = Math.max(1, Math.min(k, m));
  const bound = Number.isFinite(limit) ? limit + reach : Infinity;
  const ids = new Int32Array(kk), ds = new Float64Array(kk);
  for (let i = 0; i < np; i++) {
    const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
    const got = tree.knn(x, y, z, kk, bound, ids, ds);
    let best = Infinity;
    for (let j = 0; j < got; j++) best = Math.min(best, triangleDistance(x, y, z, tri, ids[j] * 9));
    out[i] = best <= limit ? best : Infinity;
  }
  return out;
}
