import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, fromManifold } from '../src/core/solid.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { groups3mf, layOut, mergeMeshes, objects3mf, painted3mf, parts3mf, stl } from '../src/core/export.ts';
import { colourName, filamentName } from '../src/core/colour-name.ts';
import { join } from '../src/core/zip-write.ts';
import { unzip } from '../src/core/zip-read.ts';
import { import3mf } from '../src/core/import/threemf.ts';
import { importStl } from '../src/core/import/stl.ts';
import { splitByMaterial } from '../src/core/split-colours.ts';
import { memorySource } from './helpers/files.ts';
import type { RGB } from '../src/core/colour.ts';

const PALETTE: RGB[] = [[240, 240, 240], [200, 30, 30], [30, 30, 200]];

async function paintedCube() {
  const { Manifold } = await manifold();
  const mesh = fromManifold(Manifold.cube([20, 20, 20], true));
  const model = new PaintModel(mesh);
  model.brush({ x: 0, y: 0, z: 10 }, 4, 1);
  model.brush({ x: 10, y: 3, z: 3 }, 3, 2);
  model.paintFaces([0], 2);
  return model;
}

test('a painted 3MF comes back in with the same paint and colours', async () => {
  const model = await paintedCube();
  const codes = model.paintCodes();
  const bytes = join(await painted3mf({ name: 'cube <1>', mesh: model.mesh, codes, palette: PALETTE, thumbnail: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }));
  const files = await unzip(bytes);
  assert.ok(files.has('3D/3dmodel.model'));
  assert.ok(files.has('Metadata/Slic3r_PE_model.config'));
  assert.ok(files.has('Metadata/thumbnail.png'));
  const xml = new TextDecoder().decode(files.get('3D/3dmodel.model'));
  assert.ok(xml.includes('<metadata name="ModelPainter:Palette">#F0F0F0;#C81E1E;#1E1EC8</metadata>'));
  assert.ok(xml.includes('name="cube &lt;1&gt;"'));
  const back = await import3mf(memorySource('cube.3mf', { 'cube.3mf': bytes }));
  assert.equal(back.mesh.triangles.length, model.mesh.triangles.length);
  assert.deepEqual(back.paint!.palette, PALETTE);
  const again = new PaintModel(back.mesh);
  again.restore(back.paint!.faceMaterial, back.paint!.codes);
  assert.deepEqual(again.paintCodes(), codes);
});

test('a 3MF split by colour has a solid part per colour, painted its filament', async () => {
  const model = await paintedCube();
  const b = model.baked();
  const split = await splitByMaterial(b.mesh, b.faceMaterial, 3);
  const parts = split.parts.map((p) => ({ name: `colour ${p.material + 1}`, mesh: p.mesh, colour: p.material }));
  assert.equal(parts.length, 3);
  const bytes = join(await parts3mf('cube', parts, PALETTE));
  const back = await import3mf(memorySource('cube.3mf', { 'cube.3mf': bytes }));
  const used = new Set(back.paint!.faceMaterial);
  assert.deepEqual([...used].sort(), [0, 1, 2]);
});

test('STL round trip', async () => {
  const model = await paintedCube();
  const back = await importStl(memorySource('cube.stl', { 'cube.stl': stl(model.mesh) }));
  assert.equal(back.mesh.triangles.length, 36);
  assert.equal(back.mesh.positions.length, 8 * 3);
});

const xmlOf = async (bytes: Uint8Array) => new TextDecoder().decode((await unzip(bytes)).get('3D/3dmodel.model'));

test('a painted 3MF carries the palette as a named colour list, each triangle tagged with its main colour', async () => {
  const model = await paintedCube();
  const bytes = join(await painted3mf({ name: 'cube', mesh: model.mesh, codes: model.paintCodes(), faceMaterial: model.faceMaterial, palette: PALETTE, names: ['', 'Signal red', ''] }));
  const xml = await xmlOf(bytes);
  assert.match(xml, /<basematerials id="1">\s*<base name="White" displaycolor="#F0F0F0FF"\/>\s*<base name="Signal red" displaycolor="#C81E1EFF"\/>\s*<base name="Blue" displaycolor="#1E1EC8FF"\/>\s*<\/basematerials>/);
  assert.match(xml, /<object id="2" name="cube" type="model" pid="1" pindex="0">/);
  const tris = [...xml.matchAll(/<triangle [^>]*\/>/g)].map((m) => m[0]);
  assert.equal(tris.length, model.count);
  tris.forEach((t, f) => {
    const p1 = /p1="(\d+)"/.exec(t)?.[1];
    assert.equal(p1 === undefined ? 0 : Number(p1), model.faceMaterial[f], `triangle ${f}: ${t}`);
    if (p1 !== undefined) assert.ok(t.includes('pid="1"'));
  });
  // the slicers' paint is still there, and the main colour of a painted triangle is taken from its code when not given
  assert.ok(tris.some((t) => /p1="\d+"[^>]*paint_color=/.test(t)));
  const fromCodes = await xmlOf(join(await painted3mf({ name: 'cube', mesh: model.mesh, codes: model.paintCodes(), palette: PALETTE })));
  assert.deepEqual([...fromCodes.matchAll(/<triangle [^>]*\/>/g)].map((m) => m[0]), tris);
  // the names come back; one that only says its colour is left to follow the colour
  const back = await import3mf(memorySource('cube.3mf', { 'cube.3mf': bytes }));
  assert.deepEqual(back.paint!.names, ['', 'Signal red', '']);
  assert.deepEqual(back.paint!.palette, PALETTE);
});

test('colour names', () => {
  assert.equal(colourName([10, 10, 12]), 'black');
  assert.equal(colourName([250, 250, 250]), 'white');
  assert.equal(colourName([200, 30, 30]), 'red');
  assert.equal(colourName([20, 40, 120]), 'dark blue');
  assert.equal(colourName([120, 80, 50]), 'brown');
  assert.equal(filamentName([40, 160, 70]), 'Green');
  assert.equal(filamentName([40, 160, 70], '  Moss  '), 'Moss');
});

test('paint baked into triangles: no slicer paint, every triangle its colour in the colour list, and it reads back', async () => {
  const model = await paintedCube();
  const b = model.baked();
  assert.ok(b.mesh.triangles.length > model.mesh.triangles.length);
  const bytes = join(await painted3mf({ name: 'cube', mesh: b.mesh, codes: [], faceMaterial: b.faceMaterial, palette: PALETTE }));
  const xml = await xmlOf(bytes);
  assert.ok(!xml.includes('paint_color'));
  const tris = [...xml.matchAll(/<triangle [^>]*\/>/g)].map((m) => Number(/p1="(\d+)"/.exec(m[0])?.[1] ?? 0));
  assert.deepEqual(tris, [...b.faceMaterial]);
  const back = await import3mf(memorySource('cube.3mf', { 'cube.3mf': bytes }));
  assert.equal(back.mesh.triangles.length, b.mesh.triangles.length);
  assert.deepEqual([...back.paint!.faceMaterial], [...b.faceMaterial]);
  assert.equal(back.paint!.codes.size, 0);
  // each colour covers as much as in the paint it was baked from
  const area = (mesh: typeof b.mesh, fm: ArrayLike<number>) => {
    const out = [0, 0, 0], P = mesh.positions, T = mesh.triangles;
    for (let t = 0; t < T.length / 3; t++) {
      const p = [0, 1, 2].map((k) => [P[T[t * 3 + k] * 3], P[T[t * 3 + k] * 3 + 1], P[T[t * 3 + k] * 3 + 2]]);
      const u = p[1].map((x, d) => x - p[0][d]), v = p[2].map((x, d) => x - p[0][d]);
      out[fm[t]] += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    }
    return out;
  };
  const want = model.colourAreas(3), got = area(back.mesh, back.paint!.faceMaterial);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(want[c] - got[c]) < 2.4, `colour ${c + 1}: ${want[c]} vs ${got[c]}`);
});

test('pieces laid out side by side on the plate, apart', async () => {
  const { Manifold } = await manifold();
  const meshes = [fromManifold(Manifold.cube([30, 10, 10])), fromManifold(Manifold.cube([10, 40, 5]).translate([100, 100, 50])), fromManifold(Manifold.cube([12, 12, 12], true))];
  const at = layOut(meshes, 5);
  const boxes = meshes.map((m, i) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < m.positions.length; v += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], m.positions[v + d] + at[i][d]); hi[d] = Math.max(hi[d], m.positions[v + d] + at[i][d]); }
    return { lo, hi };
  });
  for (const b of boxes) assert.ok(Math.abs(b.lo[2]) < 1e-6, 'on the plate');
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], c = boxes[j];
    const apart = a.hi[0] + 5 - 1e-6 <= c.lo[0] || c.hi[0] + 5 - 1e-6 <= a.lo[0] || a.hi[1] + 5 - 1e-6 <= c.lo[1] || c.hi[1] + 5 - 1e-6 <= a.lo[1];
    assert.ok(apart, `pieces ${i} and ${j} are at least 5 mm apart: ${JSON.stringify([a, c])}`);
  }
  // the whole lot round the middle
  const lo = Math.min(...boxes.map((b) => b.lo[0])), hi = Math.max(...boxes.map((b) => b.hi[0]));
  assert.ok(Math.abs(lo + hi) < 1e-6);
});

test('pieces as separate objects in one 3MF, each with its paint, placed apart', async () => {
  const a = await paintedCube();
  const { Manifold } = await manifold();
  const b = new PaintModel(fromManifold(Manifold.cube([10, 10, 10])));
  b.fillAll(2);
  const at = layOut([a.mesh, b.mesh]);
  const objects = [a, b].map((m, i) => ({ name: `piece ${i + 1}`, mesh: m.mesh, codes: m.paintCodes(), faceMaterial: m.faceMaterial, offset: at[i] }));
  const bytes = join(await objects3mf('cut', objects, PALETTE));
  const files = await unzip(bytes);
  const xml = new TextDecoder().decode(files.get('3D/3dmodel.model'));
  assert.equal((xml.match(/<object /g) ?? []).length, 2);
  const items = [...xml.matchAll(/<item objectid="(\d+)" transform="([^"]+)" printable="1"\/>/g)];
  assert.deepEqual(items.map((m) => m[1]), ['2', '3']);
  items.forEach((m, i) => assert.deepEqual(m[2].split(' ').slice(9).map(Number), at[i].map((v) => Math.round(v * 1e5) / 1e5)));
  const prusa = new TextDecoder().decode(files.get('Metadata/Slic3r_PE_model.config'));
  assert.match(prusa, /<object id="2"[\s\S]*lastid="11"[\s\S]*<object id="3"[\s\S]*lastid="11"/);
  // read back as one model: both pieces, with their paint
  const back = await import3mf(memorySource('cut.3mf', { 'cut.3mf': bytes }));
  assert.equal(back.mesh.triangles.length, a.mesh.triangles.length + b.mesh.triangles.length);
  const again = new PaintModel(back.mesh);
  again.restore(back.paint!.faceMaterial, back.paint!.codes);
  assert.deepEqual(again.paintCodes(), [...a.paintCodes(), ...b.paintCodes()]);
  // and as one STL
  const merged = mergeMeshes(objects);
  assert.equal(merged.triangles.length, back.mesh.triangles.length);
  assert.equal(merged.positions[0], a.mesh.positions[0] + at[0][0]);
});

test('pieces split by colour in one 3MF: an object of colour parts per piece', async () => {
  const model = await paintedCube();
  const baked = model.baked();
  const split = await splitByMaterial(baked.mesh, baked.faceMaterial, 3);
  const parts = split.parts.map((p) => ({ name: `colour ${p.material + 1}`, mesh: p.mesh, colour: p.material }));
  const bytes = join(await groups3mf('cut', [{ name: 'piece 1', parts }, { name: 'piece 2', parts, offset: [40, 0, 0] }], PALETTE));
  const xml = await xmlOf(bytes);
  assert.equal((xml.match(/<components>/g) ?? []).length, 2);
  assert.equal((xml.match(/<item /g) ?? []).length, 2);
  assert.ok(xml.includes('pindex="1"') && xml.includes('pindex="2"'));
  const back = await import3mf(memorySource('cut.3mf', { 'cut.3mf': bytes }));
  assert.deepEqual([...new Set(back.paint!.faceMaterial)].sort(), [0, 1, 2]);
});
