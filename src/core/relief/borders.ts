// Straighter colour borders (C6): paint cut into triangles (bakePaint) has
// borders that step along the paint's finest pieces, which raised as relief
// shows as jagged walls. Each vertex on a border between two colours (with
// exactly two border neighbours, so not where three colours meet) is moved
// towards the middle of its two neighbours along the border, a few rounds of
// Taubin smoothing (a step in, a slightly bigger step out, so curves don't
// shrink). Only vertices whose triangles all lie in one plane move, and only
// in that plane, so the surface's shape is kept exactly; a move that would
// turn a triangle over is not made. Pure.

import type { IndexedMesh } from '../mesh.ts';
import { faceNormals, uniqueEdges, vertexFaceTable } from './rmesh.ts';

export interface StraightenOptions {
  /** rounds of smoothing (each a step in and a step out) */
  rounds?: number;
  /** the triangles round a vertex count as one plane within this many degrees */
  flatness?: number;
}

export function straightenBorders(mesh: IndexedMesh, colour: ArrayLike<number>, opts: StraightenOptions = {}): { mesh: IndexedMesh; moved: number } {
  const T = mesh.triangles, nv = mesh.positions.length / 3, nf = T.length / 3;
  const P = Float64Array.from(mesh.positions);
  const { edges, faceEdge } = uniqueEdges(T, nv);
  const ne = edges.length / 2;
  // the colours either side of each edge
  const sideA = new Int32Array(ne).fill(-1), sideB = new Int32Array(ne).fill(-1);
  for (let i = 0; i < nf * 3; i++) {
    const e = faceEdge[i], c = colour[(i / 3) | 0];
    if (sideA[e] < 0) sideA[e] = c; else sideB[e] = c;
  }
  const nb: number[][] = [];
  const border = new Uint8Array(nv);
  for (let e = 0; e < ne; e++) {
    if (sideB[e] < 0 || sideA[e] === sideB[e]) continue;
    const a = edges[e * 2], b = edges[e * 2 + 1];
    (nb[a] ??= []).push(b); (nb[b] ??= []).push(a);
    border[a] = border[b] = 1;
  }
  const vf = vertexFaceTable(T, nv);
  const N0 = faceNormals(P, T);
  const cos = Math.cos(((opts.flatness ?? 0.5) * Math.PI) / 180);
  // the vertices free to move: two border neighbours, flat round them
  const free: number[] = [];
  const plane = new Float64Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    if (!border[v] || nb[v].length !== 2) continue;
    const f0 = vf.faces[vf.start[v]];
    let flat = true;
    for (let i = vf.start[v]; i < vf.start[v + 1] && flat; i++) {
      const f = vf.faces[i];
      if (N0[f * 3] * N0[f0 * 3] + N0[f * 3 + 1] * N0[f0 * 3 + 1] + N0[f * 3 + 2] * N0[f0 * 3 + 2] < cos) flat = false;
    }
    if (!flat) continue;
    free.push(v);
    plane[v * 3] = N0[f0 * 3]; plane[v * 3 + 1] = N0[f0 * 3 + 1]; plane[v * 3 + 2] = N0[f0 * 3 + 2];
  }
  const rounds = Math.max(0, Math.round(opts.rounds ?? 3));
  const moved = new Uint8Array(nv);
  const target = new Float64Array(nv * 3);
  const step = (w: number) => {
    for (const v of free) {
      const [a, b] = nb[v];
      for (let d = 0; d < 3; d++) target[v * 3 + d] = w * ((P[a * 3 + d] + P[b * 3 + d]) / 2 - P[v * 3 + d]);
      // in the plane only
      const dn = target[v * 3] * plane[v * 3] + target[v * 3 + 1] * plane[v * 3 + 1] + target[v * 3 + 2] * plane[v * 3 + 2];
      for (let d = 0; d < 3; d++) target[v * 3 + d] -= dn * plane[v * 3 + d];
    }
    for (const v of free) {
      const was = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
      for (let d = 0; d < 3; d++) P[v * 3 + d] += target[v * 3 + d];
      if (turnsOver(P, T, vf, v, plane)) { for (let d = 0; d < 3; d++) P[v * 3 + d] = was[d]; continue; }
      if (target[v * 3] || target[v * 3 + 1] || target[v * 3 + 2]) moved[v] = 1;
    }
  };
  for (let r = 0; r < rounds; r++) { step(0.5); step(-0.53); }
  let count = 0;
  for (let v = 0; v < nv; v++) count += moved[v];
  return { mesh: { positions: Float32Array.from(P), triangles: T }, moved: count };
}

/** Whether a triangle round `v` now faces against the plane (turned over) or has next to no area. */
function turnsOver(P: Float64Array, T: ArrayLike<number>, vf: { start: Uint32Array; faces: Uint32Array }, v: number, plane: Float64Array): boolean {
  for (let i = vf.start[v]; i < vf.start[v + 1]; i++) {
    const f = vf.faces[i];
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const along = x * plane[v * 3] + y * plane[v * 3 + 1] + z * plane[v * 3 + 2];
    if (along <= 1e-12 * (ux * ux + uy * uy + uz * uz + vx * vx + vy * vy + vz * vz)) return true;
  }
  return false;
}
