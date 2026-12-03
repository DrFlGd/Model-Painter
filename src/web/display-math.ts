// The sums behind the view's display aids (display-aids.ts), kept apart so
// the tests can run them. Pure.

/** The edge pairs of every triangle (three per triangle, shared edges twice: cheaper than finding them once). */
export function edgeIndex(triangles: ArrayLike<number>): Uint32Array {
  const n = triangles.length / 3;
  const out = new Uint32Array(n * 6);
  for (let f = 0, o = 0; f < n; f++, o += 6) {
    const a = triangles[f * 3], b = triangles[f * 3 + 1], c = triangles[f * 3 + 2];
    out[o] = a; out[o + 1] = b; out[o + 2] = b; out[o + 3] = c; out[o + 4] = c; out[o + 5] = a;
  }
  return out;
}
