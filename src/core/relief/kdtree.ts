// A k-d tree over points for nearest-neighbour questions (as scipy's cKDTree
// answers them for Dark STL): the k nearest points to a place, within a
// distance or not. Built once by median splits into flat arrays. Pure.

export class KdTree {
  readonly n: number;
  private P: Float64Array;
  /** the points' order in the tree */
  private idx: Uint32Array;
  /** per node (implicit, over idx ranges): split axis, or 3 for a leaf */
  private lo: Int32Array; private hi: Int32Array; private axis: Uint8Array; private split: Float64Array;
  private left: Int32Array; private right: Int32Array;
  private nodes = 0;
  private static LEAF = 8;

  constructor(points: ArrayLike<number>) {
    this.P = Float64Array.from(points);
    this.n = this.P.length / 3;
    this.idx = Uint32Array.from({ length: this.n }, (_, i) => i);
    // leaves hold at least LEAF / 2 points, so there are at most n / 2 nodes
    const cap = Math.ceil(this.n / 2) + 8;
    this.lo = new Int32Array(cap); this.hi = new Int32Array(cap); this.axis = new Uint8Array(cap); this.split = new Float64Array(cap);
    this.left = new Int32Array(cap); this.right = new Int32Array(cap);
    if (this.n) this.build(0, this.n);
  }

  private build(from: number, to: number): number {
    const node = this.nodes++;
    this.lo[node] = from; this.hi[node] = to;
    if (to - from <= KdTree.LEAF) { this.axis[node] = 3; return node; }
    const P = this.P, I = this.idx;
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) for (let d = 0; d < 3; d++) { const x = P[I[i] * 3 + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; }
    let ax = 0;
    for (let d = 1; d < 3; d++) if (mx[d] - mn[d] > mx[ax] - mn[ax]) ax = d;
    mn = mx = [];
    const mid = (from + to) >> 1;
    this.select(from, to - 1, mid, ax);
    this.axis[node] = ax;
    this.split[node] = P[I[mid] * 3 + ax];
    this.left[node] = this.build(from, mid);
    this.right[node] = this.build(mid, to);
    return node;
  }

  /** Quickselect so idx[k] has the k-th smallest coordinate on `ax` in [l, r]. */
  private select(l: number, r: number, k: number, ax: number) {
    const P = this.P, I = this.idx;
    while (r > l) {
      const pivot = P[I[(l + r) >> 1] * 3 + ax];
      let i = l, j = r;
      while (i <= j) {
        while (P[I[i] * 3 + ax] < pivot) i++;
        while (P[I[j] * 3 + ax] > pivot) j--;
        if (i <= j) { const t = I[i]; I[i] = I[j]; I[j] = t; i++; j--; }
      }
      if (k <= j) r = j; else if (k >= i) l = i; else return;
    }
  }

  /**
   * The k nearest points to (x, y, z) within `bound` (exclusive, as scipy's
   * distance_upper_bound), nearest first, into `outIdx` and `outDist`;
   * missing ones get index n and distance Infinity. Returns how many found.
   */
  query(x: number, y: number, z: number, k: number, outIdx: Int32Array | number[], outDist: Float64Array | number[], bound = Infinity): number {
    let found = 0;
    let worst = bound * bound;
    for (let i = 0; i < k; i++) { outIdx[i] = this.n; outDist[i] = Infinity; }
    if (!this.n) return 0;
    const P = this.P, I = this.idx;
    const stack: number[] = [0];
    const stackD: number[] = [0];
    while (stack.length) {
      const node = stack.pop()!, nd = stackD.pop()!;
      if (nd >= worst) continue;
      const ax = this.axis[node];
      if (ax === 3) {
        for (let i = this.lo[node]; i < this.hi[node]; i++) {
          const p = I[i] * 3;
          const d2 = (P[p] - x) ** 2 + (P[p + 1] - y) ** 2 + (P[p + 2] - z) ** 2;
          if (d2 >= worst) continue;
          // insert, keeping order
          let j = Math.min(found, k - 1);
          while (j > 0 && (outDist[j - 1] as number) > d2) { outDist[j] = outDist[j - 1]; outIdx[j] = outIdx[j - 1]; j--; }
          outDist[j] = d2; outIdx[j] = I[i];
          if (found < k) found++;
          if (found === k) worst = Math.min(worst, outDist[k - 1] as number);
        }
        continue;
      }
      const q = ax === 0 ? x : ax === 1 ? y : z;
      const diff = q - this.split[node];
      const near = diff < 0 ? this.left[node] : this.right[node], far = diff < 0 ? this.right[node] : this.left[node];
      const fd = Math.max(nd, diff * diff);
      if (fd < worst) { stack.push(far); stackD.push(fd); }
      stack.push(near); stackD.push(nd);
    }
    for (let i = 0; i < found; i++) outDist[i] = Math.sqrt(outDist[i] as number);
    return found;
  }

  /** The nearest point's index and distance (n and Infinity for none within `bound`). */
  nearest(x: number, y: number, z: number, bound = Infinity): [number, number] {
    const i = [0], d = [0];
    this.query(x, y, z, 1, i, d, bound);
    return [i[0], d[0]];
  }
}
