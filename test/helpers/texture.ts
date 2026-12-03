// Models painted from textures in the tests: pictures made from a function
// and two flat squares, each its own material with its own texture.

import type { PaintInput, Picture } from '../../src/core/texpaint.ts';
import type { RGB } from '../../src/core/colour.ts';

/** A picture coloured by a function of its texel's middle (u, v in 0..1). */
export function picture(w: number, h: number, colour: (u: number, v: number) => RGB): Picture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = colour((x + 0.5) / w, (y + 0.5) / h), i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { width: w, height: h, data };
}

/**
 * Two flat 10 mm squares side by side, each two triangles with UVs over all
 * of its own texture: material 0 (faces 0, 1) and material 1 (faces 2, 3).
 */
export function twoSquares(a: Picture, b: Picture): PaintInput {
  return {
    mesh: {
      positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 20, 0, 0, 30, 0, 0, 30, 10, 0, 20, 10, 0]),
      triangles: Uint32Array.from([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
    },
    uvs: Float32Array.from([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]),
    faceMaterial: [0, 0, 1, 1],
    sources: new Map([[0, { kind: 'texture' as const, picture: a }], [1, { kind: 'texture' as const, picture: b }]]),
  };
}
