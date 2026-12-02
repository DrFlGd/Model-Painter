import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atlasLayout, bakeAtlas, colouredGlb, encodePng, texturedGlb } from '../src/core/glb.ts';
import { decodePng } from '../src/core/images/png.ts';
import { importModel } from '../src/core/import/index.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { bounds } from '../src/core/mesh.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import type { RGB } from '../src/core/colour.ts';
import { memorySource } from './helpers/files.ts';

/** A flat 40 mm square in z = 0 made of two triangles, facing up. */
const square = (): IndexedMesh => ({
  positions: Float32Array.from([-20, -20, 0, 20, -20, 0, 20, 20, 0, -20, 20, 0]),
  triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]),
});
const PALETTE: RGB[] = [[240, 240, 240], [200, 30, 30], [30, 60, 200]];

test('a painted model as a GLB with vertex colours reads back with its colours, in metres and Y up', async () => {
  const paint = new PaintModel(square());
  paint.brush({ x: 5, y: 0, z: 0 }, 6, 1);
  paint.paintFaces([1], 2);
  const baked = paint.baked();
  const bytes = colouredGlb({ name: 'square', mesh: baked.mesh, faceMaterial: baked.faceMaterial, palette: PALETTE, names: ['', 'Cherry'] });
  const back = await importModel(memorySource('square.glb', { 'square.glb': bytes }));
  assert.equal(back.mesh.triangles.length / 3, baked.mesh.triangles.length / 3, 'every baked triangle');
  assert.equal(back.materials.length, 3, 'a material per colour used');
  assert.match(back.materials[1].name, /Filament 2 Cherry/);
  // the importer turns glTF's Y up back to Z up; the square lies flat, 40 mm = 0.04 m across
  const b = bounds(back.mesh);
  assert.ok(Math.abs(b.max[0] - b.min[0] - 0.04) < 1e-6 && Math.abs(b.max[1] - b.min[1] - 0.04) < 1e-6 && Math.abs(b.max[2] - b.min[2]) < 1e-9);
  // each triangle's corners carry its colour (sRGB once read back)
  const seen = new Set<string>();
  for (let f = 0; f < back.mesh.triangles.length / 3; f++) {
    const c = [...back.vertexColours!.subarray(f * 9, f * 9 + 3)];
    const want = PALETTE[back.faceMaterial[f]];
    assert.ok(c.every((v, i) => Math.abs(v - want[i]) <= 1), `triangle ${f}: ${c} against ${want}`);
    seen.add(c.join(','));
  }
  assert.equal(seen.size, 3);
});

test('the atlas: two triangles to a cell, the paint drawn into it, and a PNG that decodes', async () => {
  assert.deepEqual(atlasLayout(2), { size: 512, cell: 512, perRow: 1 });
  const big = atlasLayout(200_000);
  assert.ok(big.cell >= 4 && big.perRow * big.cell <= big.size && big.perRow ** 2 * 2 >= 200_000);
  assert.throws(() => atlasLayout(100_000_000), /too many for a texture/);
  const paint = new PaintModel(square());
  // a disc of colour 2 in the middle of the square, across both triangles
  paint.brush({ x: 0, y: 0, z: 0 }, 8, 1);
  const atlas = bakeAtlas({ name: 'sq', mesh: paint.mesh, faceMaterial: paint.faceMaterial, code: (f) => paint.codes.get(f), palette: PALETTE, size: 256 });
  assert.equal(atlas.size, 256);
  const at = (u: number, v: number) => { const i = (Math.floor(v * 256) * 256 + Math.floor(u * 256)) * 4; return [...atlas.pixels.subarray(i, i + 3)]; };
  // triangle 0's corners: (−20,−20), (20,−20), (20,20); its middle (6.7,−6.7) is 9.4 mm out, so colour 1; the point at
  // weights (0.45, 0.1, 0.45) is (0, −4) mm: inside the disc
  const uv = atlas.uvs.subarray(0, 6);
  const point = (w: number[]) => [w[0] * uv[0] + w[1] * uv[2] + w[2] * uv[4], w[0] * uv[1] + w[1] * uv[3] + w[2] * uv[5]];
  assert.deepEqual(at(...(point([1 / 3, 1 / 3, 1 / 3]) as [number, number])), [240, 240, 240]);
  assert.deepEqual(at(...(point([0.45, 0.1, 0.45]) as [number, number])), [200, 30, 30]);
  const png = await encodePng(atlas.pixels, atlas.size, atlas.size);
  const pic = await decodePng(png);
  assert.equal(pic.width, 256);
  assert.deepEqual([...pic.data.subarray(0, 0)], []);
  assert.equal(pic.data.length, atlas.pixels.length);
  assert.ok(pic.data.every((v, i) => v === atlas.pixels[i]), 'the PNG holds the pixels exactly');
});

test('a GLB with a baked texture reads back as the model\'s own triangles and its texture', async () => {
  const paint = new PaintModel(square());
  paint.brush({ x: 0, y: 0, z: 0 }, 8, 2);
  const { glb, size } = await texturedGlb({ name: 'sq', mesh: paint.mesh, faceMaterial: paint.faceMaterial, code: (f) => paint.codes.get(f), palette: PALETTE });
  assert.equal(size, 512);
  const back = await importModel(memorySource('sq.glb', { 'sq.glb': glb }));
  assert.equal(back.mesh.triangles.length, 6, 'no more triangles than the model has');
  assert.ok(back.uvs);
  const tex = back.materials[0].texture;
  assert.ok(tex?.bytes);
  const pic = await decodePng(tex!.bytes!);
  assert.equal(pic.width, 512);
  // some of the texture is colour 3
  let blue = 0;
  for (let i = 0; i < pic.data.length; i += 4) if (pic.data[i] === 30 && pic.data[i + 1] === 60 && pic.data[i + 2] === 200) blue++;
  assert.ok(blue > 1000, `${blue} pixels of colour 3`);
});
