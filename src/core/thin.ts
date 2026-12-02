// What a nozzle cannot draw: the parts of a picture of the paint (a palette
// index per pixel) narrower than a given width. Two Euclidean distance
// transforms (Felzenszwalb and Huttenlocher's, exact, linear time): the
// distance from each pixel to the nearest edge between two colours, then the
// distance from each pixel to the nearest middle of a disc of that width that
// fits inside one colour. What no such disc covers is too thin, as an opening
// in mathematical morphology would leave it out. Pure.

const FAR = 1e20;

/** Squared distance to the nearest seed (0 at seeds, FAR or more where there is none), in place. */
export function edt(grid: Float32Array | Float64Array, w: number, h: number): typeof grid {
  const n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const line = (len: number) => {
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++;
      v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let i = 0; i < grid.length; i++) if (!(grid[i] < FAR)) grid[i] = FAR;
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    line(h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    line(w);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
  return grid;
}

/**
 * The pixels of a label picture (−1 for nothing) that no disc `width`
 * pixels across, lying inside one colour, covers: 1 where too thin. Edges
 * against nothing (the model's outline in a view) do not count: a colour
 * running on round the back is not thin for it.
 */
export function thinPixels(labels: Int16Array, w: number, h: number, width: number): Uint8Array {
  const half = width / 2;
  const dist = new Float64Array(w * h).fill(FAR);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i];
    if (l < 0) continue;
    if ((x > 0 && labels[i - 1] >= 0 && labels[i - 1] !== l) || (x + 1 < w && labels[i + 1] >= 0 && labels[i + 1] !== l)
      || (y > 0 && labels[i - w] >= 0 && labels[i - w] !== l) || (y + 1 < h && labels[i + w] >= 0 && labels[i + w] !== l)) dist[i] = 0;
  }
  edt(dist, w, h);
  // where a disc's middle can be: far enough from any edge (on whole pixels, to within a pixel); what lies
  // within the same distance of such a middle is covered, and that never reaches across an edge into
  // another colour
  const rho = Math.max(1, half - 1);
  const core = new Float64Array(w * h).fill(FAR);
  for (let i = 0; i < w * h; i++) if (labels[i] >= 0 && dist[i] >= rho * rho) core[i] = 0;
  edt(core, w, h);
  const out = new Uint8Array(w * h);
  const reach = rho * rho;
  for (let i = 0; i < w * h; i++) if (labels[i] >= 0 && core[i] > reach) out[i] = 1;
  return out;
}
