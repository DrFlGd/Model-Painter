import { uniqueEdges, vertexNeighbours, type RMesh } from './rmesh.ts';

/** How much of the relief each vertex takes: 1 inside the area, fading to 0 at its border over `blend` (along the surface). */
export function regionWeights(m: RMesh, inArea: (face: number) => boolean, blend: number): Float64Array {
  const n = m.positions.length / 3, nf = m.triangles.length / 3, T = m.triangles, P = m.positions;
  const inside = new Uint8Array(n), outside = new Uint8Array(n);
  for (let f = 0; f < nf; f++) { const a = inArea(f); for (let k = 0; k < 3; k++) (a ? inside : outside)[T[f * 3 + k]] = 1; }
  const w = new Float64Array(n);
  if (!(blend > 0)) { for (let v = 0; v < n; v++) w[v] = inside[v] && !outside[v] ? 1 : 0; return w; }
  // distances from the border over the edges (Dijkstra with a plain binary heap)
  const dist = new Float64Array(n).fill(Infinity);
  const { edges, faceEdge } = uniqueEdges(T, n);
  const nb = vertexNeighbours(edges, n);
  const heap: number[] = [], key: number[] = [];
  const push = (v: number, d: number) => {
    heap.push(v); key.push(d);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (key[p] <= key[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; [key[p], key[i]] = [key[i], key[p]]; i = p; }
  };
  const pop = (): [number, number] => {
    const v = heap[0], d = key[0], lv = heap.pop()!, ld = key.pop()!;
    if (heap.length) {
      heap[0] = lv; key[0] = ld;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && key[l] < key[s]) s = l;
        if (r < heap.length && key[r] < key[s]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]]; [key[s], key[i]] = [key[i], key[s]]; i = s;
      }
    }
    return [v, d];
  };
  for (let v = 0; v < n; v++) if (inside[v] && outside[v]) { dist[v] = 0; push(v, 0); }
  // A fixed border can be much longer than the triangles beside it. Seed
  // the distance to the edge itself as well as distances to its endpoints.
  const outsideEdge = new Uint8Array(edges.length / 2);
  for (let f = 0; f < nf; f++) if (!inArea(f)) {
    for (let k = 0; k < 3; k++) outsideEdge[faceEdge[3 * f + k]] = 1;
  }
  for (let f = 0; f < nf; f++) if (inArea(f)) {
    for (let k = 0; k < 3; k++) {
      if (!outsideEdge[faceEdge[3 * f + k]]) continue;
      const a = 3 * T[3 * f + k], b = 3 * T[3 * f + (k + 1) % 3], v = T[3 * f + (k + 2) % 3];
      const x = P[b] - P[a], y = P[b + 1] - P[a + 1], z = P[b + 2] - P[a + 2];
      const dx = P[3*v] - P[a], dy = P[3*v+1] - P[a+1], dz = P[3*v+2] - P[a+2];
      const t = Math.max(0, Math.min(1, (dx*x + dy*y + dz*z) / (x*x + y*y + z*z || 1)));
      const d = Math.hypot(dx-t*x, dy-t*y, dz-t*z);
      if (d < dist[v]) { dist[v] = d; push(v, d); }
    }
  }
  while (heap.length) {
    const [v, d] = pop();
    if (d > dist[v] || d > blend) continue;
    for (let i = nb.start[v]; i < nb.start[v + 1]; i++) {
      const u = nb.other[i];
      if (!inside[u]) continue;
      const nd = d + Math.hypot(P[u * 3] - P[v * 3], P[u * 3 + 1] - P[v * 3 + 1], P[u * 3 + 2] - P[v * 3 + 2]);
      if (nd < dist[u]) { dist[u] = nd; push(u, nd); }
    }
  }
  for (let v = 0; v < n; v++) {
    if (!inside[v]) continue;
    const t = Math.min(1, dist[v] / blend);
    w[v] = t * t * (3 - 2 * t);
  }
  return w;
}
