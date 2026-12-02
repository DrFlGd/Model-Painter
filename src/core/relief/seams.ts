// Heights sampled per UV island made to agree along UV seams, ported from
// Dark STL's geometry/seams.py. A height field is known only up to a
// constant on each island and drifts along island borders, so where islands
// meet on the model the two sides disagree. (1) Each island is shifted by a
// constant so the islands agree along their seams as well as they can (least
// squares, damped as scipy's lsqr with damp 1e-3); (2) what still differs is
// spread smoothly into each island from the seam (a screened Laplace
// extension), so the surface meets without a step and the detail is kept.
// Everything works on nodes: one per (vertex, material, UV), so a seam
// vertex has one node per island touching it. Pure.

import { csr, conjugateGradient } from './sparse.ts';
import { KdTree } from './kdtree.ts';
import { median } from './maps.ts';
import { uniqueEdges, type RMesh } from './rmesh.ts';

const UV_EPS = 1e-5;

function cornerNodes(mesh: RMesh) {
  const T = mesh.triangles, m = T.length, nv = mesh.positions.length / 3;
  const UV = mesh.uvs!;
  const matOf = (c: number) => mesh.material[(c / 3) | 0];
  const first = new Int32Array(nv).fill(-1);
  for (let c = 0; c < m; c++) if (first[T[c]] < 0) first[T[c]] = c;
  const seamVertex = new Uint8Array(nv);
  for (let c = 0; c < m; c++) {
    const r = first[T[c]];
    if (matOf(c) !== matOf(r) || Math.max(Math.abs(UV[c * 2] - UV[r * 2]), Math.abs(UV[c * 2 + 1] - UV[r * 2 + 1])) > UV_EPS) seamVertex[T[c]] = 1;
  }
  const node = Int32Array.from(T);
  let nNodes = nv;
  const idx: number[] = [];
  for (let c = 0; c < m; c++) if (seamVertex[T[c]]) idx.push(c);
  if (idx.length) {
    const q0 = new Float64Array(m), q1 = new Float64Array(m);
    for (const c of idx) { q0[c] = Math.round(UV[c * 2] / UV_EPS); q1[c] = Math.round(UV[c * 2 + 1] / UV_EPS); }
    idx.sort((a, b) => T[a] - T[b] || matOf(a) - matOf(b) || q0[a] - q0[b] || q1[a] - q1[b] || a - b);
    let group = -1;
    for (let s = 0; s < idx.length; s++) {
      const c = idx[s], p = idx[s - 1];
      if (s === 0 || T[c] !== T[p] || matOf(c) !== matOf(p) || q0[c] !== q0[p] || q1[c] !== q1[p]) group++;
      node[c] = nv + group;
    }
    nNodes += group + 1;
  }
  return { node, seamVertex, nNodes };
}

/** The nodes joined by triangle edges (each pair once), as CSR rows of neighbours. */
function adjacency(node: Int32Array, nNodes: number) {
  const pairs = new Set<number>();
  const rows: number[] = [], cols: number[] = [];
  for (let f = 0; f < node.length / 3; f++) for (let k = 0; k < 3; k++) {
    const a = node[f * 3 + k], b = node[f * 3 + ((k + 1) % 3)];
    for (const [x, y] of [[a, b], [b, a]]) {
      const key = x * nNodes + y;
      if (pairs.has(key)) continue;
      pairs.add(key); rows.push(x); cols.push(y);
    }
  }
  return csr(nNodes, rows, cols, rows.map(() => 1));
}

/** Islands: the connected parts of the node graph. */
function components(adj: ReturnType<typeof csr>): { count: number; of: Int32Array } {
  const n = adj.n, of = new Int32Array(n).fill(-1);
  let count = 0;
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (of[s] >= 0) continue;
    of[s] = count; stack.push(s);
    while (stack.length) {
      const v = stack.pop()!;
      for (let k = adj.start[v]; k < adj.start[v + 1]; k++) { const w = adj.col[k]; if (of[w] < 0) { of[w] = count; stack.push(w); } }
    }
    count++;
  }
  return { count, of };
}

/**
 * Vertex heights from per-corner samples (3 per triangle), continuous across
 * UV seams (Dark STL's seam_consistent_heights). `fixed`: materials whose
 * heights must not shift (ones not displaced). `blend`: how far (model
 * units) what still differs at a seam fades out; 12 vertex spacings unless set.
 */
export function seamConsistentHeights(mesh: RMesh, corner: ArrayLike<number>, fixed: Set<number> = new Set(), blend?: number): Float64Array {
  const T = mesh.triangles, nv = mesh.positions.length / 3, m = T.length;
  if (!mesh.uvs || !m) {
    const sum = new Float64Array(nv), cnt = new Float64Array(nv);
    for (let c = 0; c < m; c++) { sum[T[c]] += corner[c]; cnt[T[c]]++; }
    return sum.map((s, v) => s / Math.max(cnt[v], 1));
  }
  const { node, seamVertex, nNodes } = cornerNodes(mesh);
  const cnt = new Float64Array(nNodes);
  let h = new Float64Array(nNodes);
  for (let c = 0; c < m; c++) { cnt[node[c]]++; h[node[c]] += corner[c]; }
  for (let i = 0; i < nNodes; i++) h[i] /= Math.max(cnt[i], 1);
  if (!seamVertex.some((x) => x)) return h.slice(0, nv);
  const nodeVertex = new Int32Array(nNodes);
  for (let v = 0; v < nv; v++) nodeVertex[v] = v;
  for (let c = 0; c < m; c++) nodeVertex[node[c]] = T[c];
  const used = Uint8Array.from(cnt, (x) => (x > 0 ? 1 : 0));
  const adj = adjacency(node, nNodes);
  const { count: nIslands, of: island } = components(adj);
  // the nodes of each seam vertex, in vertex order
  const seamNodes: number[] = [];
  for (let i = 0; i < nNodes; i++) if (used[i] && seamVertex[nodeVertex[i]]) seamNodes.push(i);
  seamNodes.sort((a, b) => nodeVertex[a] - nodeVertex[b] || a - b);
  const A: number[] = [], B: number[] = [];
  for (let s = 1; s < seamNodes.length; s++) if (nodeVertex[seamNodes[s]] === nodeVertex[seamNodes[s - 1]]) { A.push(seamNodes[s - 1]); B.push(seamNodes[s]); }
  // 1. one constant per island
  const rowsI: number[] = [], rowsJ: number[] = [], rhs: number[] = [];
  for (let k = 0; k < A.length; k++) if (island[A[k]] !== island[B[k]]) { rowsI.push(island[A[k]]); rowsJ.push(island[B[k]]); rhs.push(h[B[k]] - h[A[k]]); }
  const offset = new Float64Array(nIslands);
  if (rowsI.length) {
    const fixedIsland = new Uint8Array(nIslands);
    if (fixed.size) for (let c = 0; c < m; c++) if (fixed.has(mesh.material[(c / 3) | 0]) && used[node[c]]) fixedIsland[island[node[c]]] = 1;
    // the damped normal equations: (SᵀS + damp² I) x = Sᵀ rhs
    const nr: number[] = [], nc: number[] = [], nvv: number[] = [];
    const sb = new Float64Array(nIslands);
    for (let k = 0; k < rowsI.length; k++) {
      const i = rowsI[k], j = rowsJ[k];
      nr.push(i, j, i, j); nc.push(i, j, j, i); nvv.push(1, 1, -1, -1);
      sb[i] += rhs[k]; sb[j] -= rhs[k];
    }
    for (let i = 0; i < nIslands; i++) {
      nr.push(i); nc.push(i); nvv.push(1e-6 + (fixedIsland[i] ? 100 * 100 : 0));
    }
    const S = csr(nIslands, nr, nc, nvv);
    const x = conjugateGradient(S, sb, { rtol: 1e-12, maxIter: Math.max(1000, nIslands * 20) });
    offset.set(x);
  }
  for (let i = 0; i < nNodes; i++) h[i] += offset[island[i]];
  // 2. what still differs: the seam nodes take the vertex's mean, the difference fading into each island
  const target = new Float64Array(nv), count = new Float64Array(nv);
  for (const s of seamNodes) { target[nodeVertex[s]] += h[s]; count[nodeVertex[s]]++; }
  const residual = new Float64Array(nNodes);
  let any = 0;
  for (const s of seamNodes) { const v = nodeVertex[s]; residual[s] = target[v] / Math.max(count[v], 1) - h[s]; any = Math.max(any, Math.abs(residual[s])); }
  if (any > 0) {
    const fade = fadeResidual(mesh, adj, nodeVertex, used, seamNodes, residual, blend);
    h = h.map((x, i) => x + fade[i]);
  }
  const total = new Float64Array(nv), weight = new Float64Array(nv);
  for (let i = 0; i < nNodes; i++) if (used[i]) { total[nodeVertex[i]] += h[i] * cnt[i]; weight[nodeVertex[i]] += cnt[i]; }
  return total.map((t, v) => t / Math.max(weight[v], 1));
}

/** The seam residual extended into the islands by a screened Laplace solve: exact at seams, decaying over `blend`. */
function fadeResidual(mesh: RMesh, adj: ReturnType<typeof csr>, nodeVertex: Int32Array, used: Uint8Array, seamNodes: number[], residual: Float64Array, blend?: number): Float64Array {
  const P = mesh.positions;
  const { edges } = uniqueEdges(mesh.triangles, P.length / 3);
  const lengths: number[] = [];
  for (let e = 0; e < edges.length / 2; e++) {
    const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3;
    lengths.push(Math.sqrt((P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2));
  }
  const spacing = median(lengths) || 1;
  const reach = blend && blend > 0 ? blend : 12 * spacing;
  const rings = Math.max(reach / spacing, 2);
  const seamVerts = [...new Set(seamNodes.map((s) => nodeVertex[s]))].sort((a, b) => a - b);
  const tree = new KdTree(seamVerts.flatMap((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]));
  const n = adj.n;
  const band = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!used[i]) continue;
    const v = nodeVertex[i];
    const [, d] = tree.nearest(P[v * 3], P[v * 3 + 1], P[v * 3 + 2], 4 * reach);
    if (Number.isFinite(d)) band[i] = 1;
  }
  const boundary = new Uint8Array(n);
  for (const s of seamNodes) boundary[s] = 1;
  const out = new Float64Array(residual);
  const free: number[] = [];
  const at = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (band[i] && !boundary[i]) { at[i] = free.length; free.push(i); }
  if (!free.length) return out;
  const rows: number[] = [], cols: number[] = [], vals: number[] = [];
  const rhs = new Float64Array(free.length), diag = new Float64Array(free.length);
  free.forEach((i, r) => {
    let deg = 0;
    for (let k = adj.start[i]; k < adj.start[i + 1]; k++) {
      const j = adj.col[k], w = adj.val[k];
      deg += w;
      if (at[j] >= 0) { rows.push(r); cols.push(at[j]); vals.push(-w); }
      if (boundary[j]) rhs[r] += w * residual[j];
    }
    diag[r] = deg + deg / (4 * rings * rings);
    rows.push(r); cols.push(r); vals.push(diag[r]);
  });
  const sol = conjugateGradient(csr(free.length, rows, cols, vals), rhs, { rtol: 1e-6, maxIter: 2000, precond: Float64Array.from(diag, (d) => 1 / d) });
  free.forEach((i, r) => { out[i] = sol[r]; });
  return out;
}
