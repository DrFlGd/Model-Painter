// A model mirrored, with everything it has: mirroring turns every triangle
// inside out, so each is turned round again (two corners swapped) and its
// UVs, vertex colours and paint follow. The slicers split paint by a
// triangle's corners in order, so the paint of a turned triangle is painted
// again from the paint over it (finish-map.ts), as finely as it was. Pure.

import type { IndexedMesh } from './mesh.ts';
import { mapFinished } from './finish-map.ts';

export interface MirrorInput {
  /** the vertices as they came (before the turn and size) */
  original: Float32Array;
  triangles: Uint32Array;
  uvs: Float32Array | null;
  vertexColours: Uint8Array | null;
  faceMaterial: ArrayLike<number>;
  faceGroup: ArrayLike<number>;
  paint: { colour: Uint8Array; codes: Map<number, string> } | null;
}

export interface Mirrored {
  original: Float32Array;
  mesh: IndexedMesh;
  uvs: Float32Array | null;
  vertexColours: Uint8Array | null;
  faceMaterial: Uint16Array;
  faceGroup: Uint32Array;
  paint: { colour: Uint8Array; codes: Map<number, string> } | null;
}

/** The model mirrored by `m` (3 × 3, row-major, in the frame of `original`; one with a negative determinant). */
export function mirrorModel(input: MirrorInput, m: number[]): Mirrored {
  const O = input.original;
  const P = new Float32Array(O.length);
  for (let v = 0; v < O.length; v += 3) {
    const x = O[v], y = O[v + 1], z = O[v + 2];
    P[v] = m[0] * x + m[1] * y + m[2] * z;
    P[v + 1] = m[3] * x + m[4] * y + m[5] * z;
    P[v + 2] = m[6] * x + m[7] * y + m[8] * z;
  }
  const T = input.triangles, n = T.length / 3;
  const turned = new Uint32Array(T.length);
  for (let f = 0; f < n; f++) { turned[f * 3] = T[f * 3]; turned[f * 3 + 1] = T[f * 3 + 2]; turned[f * 3 + 2] = T[f * 3 + 1]; }
  const out = mapFinished(
    { mesh: { positions: P, triangles: T }, uvs: input.uvs, vertexColours: input.vertexColours, faceMaterial: input.faceMaterial, faceGroup: input.faceGroup, paint: input.paint },
    { mesh: { positions: P, triangles: turned }, source: Int32Array.from({ length: n }, (_, i) => i) },
  );
  return { original: P, mesh: { positions: P.slice(), triangles: out.mesh.triangles }, uvs: out.uvs, vertexColours: out.vertexColours, faceMaterial: out.faceMaterial, faceGroup: out.faceGroup, paint: out.paint };
}
