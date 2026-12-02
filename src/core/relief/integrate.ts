// Normal-map slopes integrated into vertex heights on the mesh itself, ported
// from Dark STL's geometry/integrate.py. Every triangle edge gets a target
// height difference, read from the normal map at the edge's middle and its UV
// extent in texels; one sparse least-squares solve finds the vertex heights
// that best match them all. A UV seam is just another edge, so the surface is
// continuous by construction. A light screening term (heights pulled weakly
// towards zero) keeps shapes much larger than `screen` to the mesh. With
// `edgeKeeping`, the solve is repeated with re-weighted least squares, edges
// that disagree with the surface round them losing weight. Pure.

import { csr, addDiagonal, conjugateGradient } from './sparse.ts';
import { median, sampleBicubic, type Grid } from './maps.ts';
import type { RMesh, Progress } from './rmesh.ts';

/** One material's normal-map slopes, ready to be read along the mesh's edges. */
export interface SlopeLayer {
  /** dh/dx per texel (x right) */
  p: Grid;
  /** dh/dy per texel (y down the picture) */
  q: Grid;
  /** model units per texel (the UV scale counted) */
  texel: number;
  /** how many times the map repeats across the UVs */
  uvScale?: [number, number];
  /** where the map starts (KHR_texture_transform's offset), after the repeat */
  uvOffset?: [number, number];
}

/** Each triangle edge (corner k to k + 1): its two vertices, the height difference wanted, its weight, and whether a layer knew it. */
export function edgeTargets(mesh: RMesh, layers: Map<number, SlopeLayer>) {
  const T = mesh.triangles, m = T.length;
  const i = new Uint32Array(m), j = new Uint32Array(m), d = new Float64Array(m), w = new Float64Array(m).fill(1), known = new Uint8Array(m);
  for (let f = 0; f < m / 3; f++) for (let k = 0; k < 3; k++) { i[f * 3 + k] = T[f * 3 + k]; j[f * 3 + k] = T[f * 3 + ((k + 1) % 3)]; }
  const UV = mesh.uvs;
  if (!UV) return { i, j, d, w, known };
  for (let c = 0; c < m; c++) {
    const f = (c / 3) | 0, k = c % 3, k1 = (k + 1) % 3;
    const layer = layers.get(mesh.material[f]);
    if (!layer) continue;
    const [su, sv] = layer.uvScale ?? [1, 1], [ou, ov] = layer.uvOffset ?? [0, 0];
    const au = UV[f * 6 + k * 2] * su, av = UV[f * 6 + k * 2 + 1] * sv, bu = UV[f * 6 + k1 * 2] * su, bv = UV[f * 6 + k1 * 2 + 1] * sv;
    const mu = 0.5 * (au + bu) + ou, mv = 0.5 * (av + bv) + ov;
    const dx = (bu - au) * layer.p.width, dy = (bv - av) * layer.p.height;
    d[c] = (sampleBicubic(layer.p, mu, mv) * dx + sampleBicubic(layer.q, mu, mv) * dy) * layer.texel;
    known[c] = 1;
  }
  return { i, j, d, w, known };
}

/**
 * Vertex heights (model units) whose differences along the mesh's edges best
 * match the slopes (Dark STL's integrate_on_mesh). `screen` (model units) is
 * how far a height can wander from zero before the screening pulls it back;
 * vertices no layer covers are held near zero.
 */
export function integrateOnMesh(mesh: RMesh, layers: Map<number, SlopeLayer>, screen: number, opts: { edgeKeeping?: number; iterations?: number; progress?: Progress } = {}): Float64Array {
  const P = mesh.positions, n = P.length / 3;
  if (!n || !layers.size) return new Float64Array(n);
  const t = edgeTargets(mesh, layers);
  // edges with length only
  const keep: number[] = [];
  const lengths: number[] = [];
  for (let c = 0; c < t.i.length; c++) {
    const a = t.i[c] * 3, b = t.j[c] * 3;
    const l = Math.sqrt((P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2);
    if (l > 0) { keep.push(c); lengths.push(l); }
  }
  const m = keep.length;
  const I = new Uint32Array(m), J = new Uint32Array(m), D = new Float64Array(m), W0 = new Float64Array(m), K = new Uint8Array(m);
  keep.forEach((c, x) => { I[x] = t.i[c]; J[x] = t.j[c]; D[x] = t.d[c]; W0[x] = t.w[c]; K[x] = t.known[c]; });
  const spacing = m ? median(lengths) : 1;
  const rings = screen > 0 ? Math.max(screen / spacing, 2) : 1e6;
  const covered = new Uint8Array(n);
  for (let x = 0; x < m; x++) if (K[x]) { covered[I[x]] = 1; covered[J[x]] = 1; }
  const deg = new Float64Array(n);
  for (let x = 0; x < m; x++) { deg[I[x]] += W0[x]; deg[J[x]] += W0[x]; }
  const scr = Float64Array.from(deg, (g, v) => (covered[v] ? g / (4 * rings * rings) : g));
  let h: Float64Array | null = null;
  let w = Float64Array.from(W0);
  const ek = opts.edgeKeeping ?? 0;
  const rounds = 1 + (ek > 0 ? Math.max(Math.trunc(opts.iterations ?? 3), 1) : 0);
  for (let k = 0; k < rounds; k++) {
    opts.progress?.(k / rounds, k === 0 ? 'Integrating slopes on the mesh' : 'Keeping edges sharp');
    const rows = new Uint32Array(m * 4), cols = new Uint32Array(m * 4), vals = new Float64Array(m * 4);
    for (let x = 0; x < m; x++) {
      rows[x] = I[x]; cols[x] = I[x]; vals[x] = w[x];
      rows[m + x] = J[x]; cols[m + x] = J[x]; vals[m + x] = w[x];
      rows[2 * m + x] = I[x]; cols[2 * m + x] = J[x]; vals[2 * m + x] = -w[x];
      rows[3 * m + x] = J[x]; cols[3 * m + x] = I[x]; vals[3 * m + x] = -w[x];
    }
    const A = addDiagonal(csr(n, rows, cols, vals), scr);
    const b = new Float64Array(n);
    for (let x = 0; x < m; x++) { b[J[x]] += w[x] * D[x]; b[I[x]] -= w[x] * D[x]; }
    h = conjugateGradient(A, b, { x0: h, rtol: 1e-7, maxIter: 4000 });
    if (k + 1 < rounds) {
      const r = new Float64Array(m);
      const kr: number[] = [];
      for (let x = 0; x < m; x++) { r[x] = h[J[x]] - h[I[x]] - D[x]; if (K[x]) kr.push(Math.abs(r[x])); }
      const scale = Math.max(kr.length ? 1.4826 * median(kr) : 0, 1e-12);
      w = Float64Array.from(W0, (w0, x) => w0 * ((1 - ek) + ek / (1 + (r[x] / (2 * scale)) ** 2)));
    }
  }
  return h!;
}
