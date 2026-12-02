// Nearest points and nearest triangles, for the clean-up's finders: a k-d
// tree over points (what scipy's cKDTree does for Dark STL), and the closest
// point on a triangle (Ericson, Real-Time Collision Detection 5.1.5). Pure.

const LEAF = 8;

/** A k-d tree over points (xyz), for the nearest k within a bound, and all within a radius. */
export class KdTree {
  readonly n: number;
  private P: Float64Array;
  private idx: Int32Array;
  private axis: Uint8Array;

  constructor(points: ArrayLike<number>, n = (points.length / 3) | 0) {
    this.n = n;
    this.P = points instanceof Float64Array ? points : Float64Array.from(points);
    this.idx = new Int32Array(n);
    for (let i = 0; i < n; i++) this.idx[i] = i;
    this.axis = new Uint8Array(n);
    this.build(0, n);
  }

  private build(lo: number, hi: number): void {
    const P = this.P, idx = this.idx;
    // an explicit stack, so a deep tree can't overflow
    const stack: number[] = [lo, hi];
    while (stack.length) {
      const h = stack.pop()!, l = stack.pop()!;
      if (h - l <= LEAF) continue;
      let ax = 0, best = -1;
      for (let d = 0; d < 3; d++) {
        let mn = Infinity, mx = -Infinity;
        for (let i = l; i < h; i++) { const x = P[idx[i] * 3 + d]; if (x < mn) mn = x; if (x > mx) mx = x; }
        if (mx - mn > best) { best = mx - mn; ax = d; }
      }
      const mid = (l + h) >> 1;
      this.select(l, h - 1, mid, ax);
      this.axis[mid] = ax;
      stack.push(l, mid, mid + 1, h);
    }
  }

  /** Quickselect: idx[k] gets the point that sorts there along `ax`, smaller before, larger after. */
  private select(left: number, right: number, k: number, ax: number): void {
    const P = this.P, idx = this.idx;
    while (right > left) {
      const pivot = P[idx[(left + right) >> 1] * 3 + ax];
      let i = left, j = right;
      while (i <= j) {
        while (P[idx[i] * 3 + ax] < pivot) i++;
        while (P[idx[j] * 3 + ax] > pivot) j--;
        if (i <= j) { const t = idx[i]; idx[i] = idx[j]; idx[j] = t; i++; j--; }
      }
      if (k <= j) right = j; else if (k >= i) left = i; else break;
    }
  }

  /**
   * The nearest `k` points to (x, y, z) closer than `bound`, nearest first:
   * their indices and distances in `outIdx` and `outDist`. Returns how many.
   */
  knn(x: number, y: number, z: number, k: number, bound: number, outIdx: Int32Array, outDist: Float64Array): number {
    const P = this.P, idx = this.idx, axis = this.axis;
    // a max-heap of the best so far, by squared distance
    const hd = new Float64Array(k), hi = new Int32Array(k);
    let size = 0;
    let worst = bound * bound;
    const push = (d2: number, i: number) => {
      if (size < k) {
        let c = size++;
        while (c > 0) { const p = (c - 1) >> 1; if (hd[p] >= d2) break; hd[c] = hd[p]; hi[c] = hi[p]; c = p; }
        hd[c] = d2; hi[c] = i;
      } else {
        if (d2 >= hd[0]) return;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c, md = d2;
          if (l < size && hd[l] > md) { m = l; md = hd[l]; }
          if (r < size && hd[r] > md) { m = r; }
          if (m === c) break;
          hd[c] = hd[m]; hi[c] = hi[m]; c = m;
        }
        hd[c] = d2; hi[c] = i;
      }
      if (size === k) worst = Math.min(worst, hd[0]);
    };
    const visit = (lo: number, h: number) => {
      if (h - lo <= LEAF) {
        for (let j = lo; j < h; j++) {
          const p = idx[j] * 3;
          const dx = P[p] - x, dy = P[p + 1] - y, dz = P[p + 2] - z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < worst) push(d2, idx[j]);
        }
        return;
      }
      const mid = (lo + h) >> 1, ax = axis[mid];
      const p = idx[mid] * 3;
      const q = ax === 0 ? x : ax === 1 ? y : z;
      const diff = q - P[p + ax];
      const dx = P[p] - x, dy = P[p + 1] - y, dz = P[p + 2] - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < worst) push(d2, idx[mid]);
      if (diff < 0) { visit(lo, mid); if (diff * diff < worst) visit(mid + 1, h); }
      else { visit(mid + 1, h); if (diff * diff < worst) visit(lo, mid); }
    };
    visit(0, this.n);
    // nearest first
    const pairs: [number, number][] = [];
    for (let i = 0; i < size; i++) pairs.push([hd[i], hi[i]]);
    pairs.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    for (let i = 0; i < pairs.length; i++) { outIdx[i] = pairs[i][1]; outDist[i] = Math.sqrt(pairs[i][0]); }
    return pairs.length;
  }

  /** Calls `fn` with every point within `r` of (x, y, z) (distance ≤ r). */
  within(x: number, y: number, z: number, r: number, fn: (i: number) => void): void {
    const P = this.P, idx = this.idx, axis = this.axis, r2 = r * r;
    const visit = (lo: number, h: number) => {
      if (h - lo <= LEAF) {
        for (let j = lo; j < h; j++) {
          const p = idx[j] * 3;
          const dx = P[p] - x, dy = P[p + 1] - y, dz = P[p + 2] - z;
          if (dx * dx + dy * dy + dz * dz <= r2) fn(idx[j]);
        }
        return;
      }
      const mid = (lo + h) >> 1, ax = axis[mid];
      const p = idx[mid] * 3;
      const q = ax === 0 ? x : ax === 1 ? y : z;
      const diff = q - P[p + ax];
      const dx = P[p] - x, dy = P[p + 1] - y, dz = P[p + 2] - z;
      if (dx * dx + dy * dy + dz * dz <= r2) fn(idx[mid]);
      if (diff <= r) visit(lo, mid);
      if (diff >= -r) visit(mid + 1, h);
    };
    visit(0, this.n);
  }
}

/** The weights of triangle (a, b, c)'s corners at its point closest to p, written to `out`. */
export function closestBary(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
  out: Float64Array,
): void {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = 1; out[1] = 0; out[2] = 0; return; }
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = 0; out[1] = 1; out[2] = 0; return; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = 1 - v; out[1] = v; out[2] = 0; return; }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = 0; out[1] = 0; out[2] = 1; return; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = 1 - w; out[1] = 0; out[2] = w; return; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); out[0] = 0; out[1] = 1 - w; out[2] = w; return; }
  const denom = va + vb + vc;
  if (denom === 0 || !Number.isFinite(denom)) { out[0] = out[1] = out[2] = 1 / 3; return; }
  const v = vb / denom, w = vc / denom;
  out[0] = 1 - v - w; out[1] = v; out[2] = w;
}

const B = new Float64Array(3);
/** The distance from p to the triangle with corners at T[o..o+9] (xyz × 3). */
export function triangleDistance(px: number, py: number, pz: number, T: ArrayLike<number>, o: number): number {
  closestBary(px, py, pz, T[o], T[o + 1], T[o + 2], T[o + 3], T[o + 4], T[o + 5], T[o + 6], T[o + 7], T[o + 8], B);
  const x = B[0] * T[o] + B[1] * T[o + 3] + B[2] * T[o + 6];
  const y = B[0] * T[o + 1] + B[1] * T[o + 4] + B[2] * T[o + 7];
  const z = B[0] * T[o + 2] + B[1] * T[o + 5] + B[2] * T[o + 8];
  return Math.hypot(x - px, y - py, z - pz);
}
