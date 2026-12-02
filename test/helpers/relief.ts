// Shapes the relief tests build.

import { subdivideMaxEdge } from '../../src/core/relief/subdivide.ts';
import { fromIndexed } from '../../src/core/relief/rmesh.ts';
import type { IndexedMesh } from '../../src/core/mesh.ts';

/** A box from (0,0,0) to (sx, sy, sz), split into triangles no longer than `edge`. */
export function box(sx: number, sy: number, sz: number, edge: number): IndexedMesh {
  const P: number[] = [];
  for (let i = 0; i < 8; i++) P.push(i & 1 ? sx : 0, i & 2 ? sy : 0, i & 4 ? sz : 0);
  const T: number[] = [];
  for (const [a, c, d, e] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) T.push(a, c, d, a, d, e);
  const m = subdivideMaxEdge(fromIndexed({ positions: Float32Array.from(P), triangles: Uint32Array.from(T) }), edge);
  return { positions: Float32Array.from(m.positions), triangles: m.triangles };
}
