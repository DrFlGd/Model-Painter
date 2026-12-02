import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, fromManifold } from '../src/core/solid.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { groups3mf, isMixPalette, layOut, mergeMeshes, mixing3mf, mixProjectSettings, mixSlots, objects3mf, painted3mf, parts3mf, stl } from '../src/core/export.ts';
import { DEFAULT_SPOOLS } from '../src/core/mixing/recipes.ts';
import { CORNERS, forEachLeaf } from '../src/core/paint-tree.ts';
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

// ---------- colour mixing (P3C) ----------

const MIX_PALETTE: RGB[] = [[0x7a, 0x7e, 0x82], [0, 0, 0], [0x70, 0xa8, 0x48], [0x7a, 0x7e, 0x82]];
const MIX_NAMES = ['K40-W60', 'K100', 'C40-Y45-W15', 'K40-W60'];

test('a mixing palette numbers its filaments: the spools 1 to 5, then each mix once', () => {
  const { slots, mixes } = mixSlots(MIX_PALETTE, MIX_NAMES);
  assert.deepEqual(slots, [6, 4, 7, 6]);
  assert.deepEqual(mixes.map((m) => m.id), ['K40-W60', 'C40-Y45-W15']);
  assert.ok(isMixPalette(MIX_PALETTE, MIX_NAMES));
  assert.ok(!isMixPalette(PALETTE, []));
  assert.throws(() => mixSlots(PALETTE, ['K40-W60', '', 'C100']), /Colour 2 \(#C81E1E\) is not a colour mix/);
});

test('the P3C project settings: five physical filaments, then the mixes, every array one per filament', () => {
  const { mixes } = mixSlots(MIX_PALETTE, MIX_NAMES);
  const s = mixProjectSettings(DEFAULT_SPOOLS, mixes, '0.16') as Record<string, unknown>;
  // the keys of the P3C reference projects
  assert.deepEqual(Object.keys(s), ['from', 'version', 'printer_model', 'printer_variant', 'printer_settings_id', 'print_settings_id', 'nozzle_diameter', 'layer_height',
    'enable_mixed_color_sublayer', 'different_settings_to_system', 'filament_settings_id', 'filament_ids', 'filament_self_index', 'filament_diameter', 'filament_diameter_map',
    'filament_extruder_variant', 'filament_colour', 'filament_is_mixed', 'filament_mixed_components', 'filament_mixed_sublayer_ratios', 'filament_mixed_gradient',
    'filament_mixed_gradient_range', 'filament_mixed_gradient_per_part', 'filament_mixed_gradient_curve']);
  assert.equal(s.print_settings_id, '0.16mm High Quality @BBL P3C');
  assert.equal(s.layer_height, '0.16');
  assert.equal(s.enable_mixed_color_sublayer, '1');
  assert.equal(mixProjectSettings(DEFAULT_SPOOLS, mixes, '0.20').print_settings_id, '0.20mm Standard @BBL P3C');
  for (const [k, v] of Object.entries(s)) if (k.startsWith('filament_')) assert.equal((v as string[]).length, 7, k);
  assert.equal((s.different_settings_to_system as string[]).length, 9);
  assert.deepEqual(s.filament_colour, ['#0090DA', '#E24585', '#FCE300', '#000000', '#FFFFFF', '#7A7E82', '#70A848']);
  assert.deepEqual(s.filament_is_mixed, ['0', '0', '0', '0', '0', '1', '1']);
  assert.deepEqual(s.filament_mixed_components, ['', '', '', '', '', '4,5', '1,3,5']);
  assert.deepEqual(s.filament_mixed_sublayer_ratios, ['', '', '', '', '', '0.4000,0.6000', '0.4000,0.4500,0.1500']);
  assert.deepEqual(s.filament_self_index, ['1', '2', '3', '4', '5', '6', '7']);
});

test('a mixing 3MF: Bambu Studio project, paint renumbered to the filaments with its splits kept, and read back', async () => {
  const model = await paintedCube();
  model.paintFaces([5, 6], 3); // colour 4 is the same mix as colour 1
  const codes = model.paintCodes();
  const bytes = join(await mixing3mf({ name: 'cube & co', mesh: model.mesh, codes, faceMaterial: model.faceMaterial, palette: MIX_PALETTE, names: MIX_NAMES, spools: DEFAULT_SPOOLS, layer: '0.20' }));
  const files = await unzip(bytes);
  assert.deepEqual([...files.keys()].sort(), ['3D/3dmodel.model', 'Metadata/model_settings.config', 'Metadata/project_settings.config', '[Content_Types].xml', '_rels/.rels']);
  const xml = new TextDecoder().decode(files.get('3D/3dmodel.model'));
  assert.ok(xml.includes('<metadata name="Application">BambuStudio-2.9.2.62</metadata>') && xml.includes('<metadata name="BambuStudio:3mfVersion">1</metadata>'));
  assert.ok(xml.includes('<metadata name="Title">cube &amp; co</metadata>'));
  // every triangle carries its paint, on the plate's middle
  assert.equal((xml.match(/paint_color="/g) ?? []).length, model.count);
  assert.match(xml, /<item objectid="1" transform="1 0 0 0 1 0 0 0 1 128 128 10" printable="1"\/>/);
  const settings = JSON.parse(new TextDecoder().decode(files.get('Metadata/project_settings.config')));
  assert.equal(settings.filament_colour.length, 7);
  assert.equal(settings.layer_height, '0.20');
  const cfg = new TextDecoder().decode(files.get('Metadata/model_settings.config'));
  assert.ok(cfg.includes('<part id="1" subtype="normal_part">') && cfg.includes('<metadata key="plater_id" value="1"/>'));
  // read back: the filaments are the project's, the paint each colour's filament
  const back = await import3mf(memorySource('cube.3mf', { 'cube.3mf': bytes }));
  assert.equal(back.paint!.palette.length, 7);
  assert.deepEqual(back.paint!.palette[6], [0x70, 0xa8, 0x48]);
  const again = new PaintModel(back.mesh);
  again.restore(back.paint!.faceMaterial, back.paint!.codes);
  const slot = [6, 4, 7, 6];
  const leaves = (m: PaintModel, map = (c: number) => c) => Array.from({ length: m.count }, (_, f) => { const t = m.treeOf(f) ?? { v: CORNERS, material: m.faceMaterial[f] }; const l: string[] = []; forEachLeaf(t, (x) => l.push(`${x.v.join('/')}:${map(x.material)}`)); return l.join(' '); });
  assert.deepEqual(leaves(again), leaves(model, (c) => slot[c] - 1));
});

test('a mixing 3MF refuses paint in a colour the palette no longer has, instead of printing it as colour 1', async () => {
  const model = await paintedCube();
  model.paintFaces([5, 6], 19); // colour 20, as a 20-mix palette paints it
  await assert.rejects(
    mixing3mf({ name: 'cube', mesh: model.mesh, codes: model.paintCodes(), faceMaterial: model.faceMaterial, palette: MIX_PALETTE, names: MIX_NAMES, spools: DEFAULT_SPOOLS, layer: '0.20' }),
    /Colour 20 is painted on the model but the palette has only 4 colours/,
  );
});
