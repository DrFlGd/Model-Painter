import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, fromManifold } from '../src/core/solid.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { ModelBuilder, type ImportedModel } from '../src/core/model.ts';
import { join } from '../src/core/zip-write.ts';
import { unzip } from '../src/core/zip-read.ts';
import { JOINT_DEFAULTS } from '../src/core/cut.ts';
import { decodeCodes, encodeCodes, readProject, writeProject, PROJECT_VERSION, type Project } from '../src/core/project.ts';
import { HISTORY_LIMIT, matches, newId, parseTags, pushVersion, staleAutosaves, validMeta, type ProjectMeta } from '../src/core/library.ts';
import type { RGB } from '../src/core/colour.ts';
import { buildWorking, emptySource } from '../src/core/working.ts';

const PALETTE: RGB[] = [[240, 240, 240], [200, 30, 30], [30, 30, 200], [12, 200, 40]];

async function cube(): Promise<ImportedModel> {
  const { Manifold } = await manifold();
  const mesh = fromManifold(Manifold.cube([20, 20, 20], true));
  const b = new ModelBuilder();
  const skin = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const tex = b.addMaterial({ name: 'Body', texture: { name: 'skin.png', path: 'tex/skin.png', bytes: skin }, tint: [250, 240, 230] });
  const n = mesh.triangles.length / 3;
  b.add({
    positions: mesh.positions, indices: mesh.triangles,
    uvs: Array.from({ length: mesh.positions.length / 3 * 2 }, (_, i) => (i % 7) / 7),
    colours: Array.from({ length: mesh.positions.length / 3 * 3 }, (_, i) => (i * 37) % 256), colourScale: 255,
    material: Array.from({ length: n }, () => tex), group: 0,
  });
  b.addMaterial({ name: 'Plain', colour: [10, 20, 30], note: 'a note' });
  // relief maps (docs/INTERCHANGE.md §4.2–4.4), one picture shared with the colour texture
  b.addMaterial({
    name: 'Mapped', colour: [90, 90, 90], maps: {
      normal: { texture: { name: 'n.png', path: '', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]) }, repeat: [2, 3], offset: [0.1, 0], scale: 0.8 },
      height: { texture: { name: 'skin.png', path: 'tex/skin.png', bytes: skin }, midLevel: 1, depth: 0.6 },
      detailNormal: { texture: { name: 'd.png', path: '', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7]) }, repeat: [8, 8], strength: 0.5 },
    },
  });
  return b.build('cube', 'test', 'mm');
}

function painted(model: ImportedModel): PaintModel {
  const p = new PaintModel(model.mesh);
  p.brush({ x: 0, y: 0, z: 10 }, 4, 1);
  p.brush({ x: 10, y: 3, z: 3 }, 3, 2);
  p.brush({ x: -4, y: -10, z: 2 }, 2.5, 3);
  p.paintFaces([0], 2);
  return p;
}

async function project(): Promise<Project> {
  const model = await cube();
  const p = painted(model);
  const finishedMesh = { positions: model.mesh.positions.map((v) => v * 1.5), triangles: model.mesh.triangles.slice() };
  const fp = new PaintModel(finishedMesh);
  fp.brush({ x: 15, y: 0, z: 0 }, 5, 3);
  return {
    version: PROJECT_VERSION, name: 'A cube', saved: 1_700_000_000_000, app: 'test',
    original: { model, turn: [0, -1, 0, 1, 0, 0, 0, 0, 1], scale: 2.5, use: ['texture', 'colour'], paint: { faceMaterial: p.faceMaterial, codes: p.codes }, palette: PALETTE, names: PALETTE.map((_, i) => (i === 1 ? 'Galaxy black' : '')), look: 'painted' },
    finished: {
      model: { ...model, name: 'cube', format: 'test, made watertight', mesh: finishedMesh, materials: [...model.materials, { name: 'Base', colour: [205, 205, 205] }] },
      turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1, use: ['texture', 'colour', 'none'], paint: { faceMaterial: fp.faceMaterial, codes: fp.codes }, palette: PALETTE.slice(0, 3), look: 'original',
    },
    shown: 'finished',
    cut: {
      cuts: [
        { normal: [0, 0, 1], point: [0.1, -0.25, 3.0001], joint: { ...JOINT_DEFAULTS } },
        { normal: [0.6, 0, 0.8], point: [1 / 3, 2 / 7, Math.PI], joint: { ...JOINT_DEFAULTS, kind: 'magnets', clearance: 0.15, count: 3, flip: true } },
      ],
      selected: 1, showing: 'painted',
      result: {
        pieces: [{
          name: 'Piece 1', kind: 'piece', faces: [{ normal: [0, 0, 1], offset: 3, raised: true }], axis: [0, 0, 1], volume: 1234.5,
          model: { mesh: finishedMesh, uvs: null, vertexColours: null, faceMaterial: model.faceMaterial, faceGroup: model.faceGroup, paint: { colour: fp.faceMaterial, codes: fp.codes }, nearest: 7 },
        }],
        notes: ['a note'], joints: [{ cut: 0, crossed: 1, placed: 1, skipped: 0, kind: 'pegs' }], volume: 4000, request: '{"cuts":[]}', painted: true, watertight: true, stale: { shape: false, paint: true },
      },
    },
    page: { tool: 'text', inputs: { 'brush-num': '2.5', 'text-value': 'Hi', 'brush-facing': false }, plan: null },
    images: { stamp: { width: 2, height: 1, data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) } },
    thumbnail: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]),
  };
}

test('paint codes pack and come back exactly, in pieces', () => {
  const codes = new Map<number, string>([[5, 'A'], [0, '1C'], [7, '0123456789ABCDEF0'], [1_000_000, 'FFF'], [12, 'zz-not-hex'], [13, 'abc'], [14, '']]);
  // many, so the packing goes out in more than one piece
  for (let i = 0; i < 40_000; i++) codes.set(20 + i * 3, 'D'.repeat(1 + (i % 9)) + '3');
  const pieces = [...encodeCodes(codes)];
  assert.ok(pieces.length > 2);
  const back = decodeCodes(join(pieces));
  assert.equal(back.size, codes.size);
  for (const [f, c] of codes) assert.equal(back.get(f), c, `face ${f}`);
  // slicer codes take half a byte a digit
  const big = new Map<number, string>();
  for (let i = 0; i < 1000; i++) big.set(i, '0123456789ABCDEF'.repeat(4));
  assert.ok(join([...encodeCodes(big)]).length < 1000 * 36);
});

test('a project comes back as it was saved: models, paint, palettes, cuts and the page', async () => {
  const p = await project();
  const bytes = join(await writeProject(p));
  const files = await unzip(bytes);
  assert.ok(files.has('project.json') && files.has('original/positions.f32') && files.has('finished/codes.bin') && files.has('pieces/0/paint.u8') && files.has('thumbnail.png'));
  // the texture both models use is kept once, and once more for a map of the same picture; the two other maps
  assert.equal([...files.keys()].filter((k) => k.startsWith('textures/')).length, 3);
  const q = await readProject(bytes);
  assert.equal(q.name, 'A cube');
  assert.equal(q.saved, p.saved);
  assert.equal(q.shown, 'finished');
  for (const which of ['original', 'finished'] as const) {
    const a = p[which]!, b = q[which]!;
    assert.deepEqual(b.model.mesh.positions, a.model.mesh.positions);
    assert.deepEqual(b.model.mesh.triangles, a.model.mesh.triangles);
    assert.deepEqual(b.model.uvs, a.model.uvs);
    assert.deepEqual(b.model.vertexColours, a.model.vertexColours);
    assert.deepEqual(b.model.faceMaterial, a.model.faceMaterial);
    assert.deepEqual(b.model.faceGroup, a.model.faceGroup);
    assert.deepEqual(b.model.materials, a.model.materials);
    assert.equal(b.model.name, a.model.name);
    assert.equal(b.model.format, a.model.format);
    assert.deepEqual(b.turn, a.turn);
    assert.equal(b.scale, a.scale);
    assert.deepEqual(b.use, a.use);
    assert.deepEqual(b.palette, a.palette);
    assert.deepEqual(b.names, a.names); // the second model has none: older files had none either
    assert.equal(b.look, a.look);
    assert.deepEqual(b.paint!.faceMaterial, a.paint!.faceMaterial);
    assert.deepEqual(b.paint!.codes, a.paint!.codes);
    assert.ok(a.paint!.codes.size > 0);
  }
  // the paint puts the same colours back on a model
  const again = new PaintModel(q.original.model.mesh);
  again.restore(q.original.paint!.faceMaterial, q.original.paint!.codes);
  assert.deepEqual(again.paintCodes(), painted(p.original.model).paintCodes());
  // the cuts, exactly
  assert.deepEqual(q.cut!.cuts, p.cut!.cuts);
  assert.equal(q.cut!.selected, 1);
  assert.equal(q.cut!.showing, 'painted');
  const r = q.cut!.result!, s = p.cut!.result!;
  assert.deepEqual({ ...r, pieces: [] }, { ...s, pieces: [] });
  assert.equal(r.pieces.length, 1);
  assert.deepEqual(r.pieces[0].model.paint!.codes, s.pieces[0].model.paint!.codes);
  assert.deepEqual(r.pieces[0].model.mesh.positions, s.pieces[0].model.mesh.positions);
  assert.deepEqual(r.pieces[0].faces, s.pieces[0].faces);
  assert.equal(r.pieces[0].model.nearest, 7);
  assert.equal(r.pieces[0].model.uvs, null);
  assert.deepEqual(q.page, p.page);
  assert.deepEqual(q.images.stamp, p.images.stamp);
  assert.deepEqual(q.thumbnail, p.thumbnail);
});

test('the parts\' names and the textures listed with a model (INTERCHANGE.md §3.1, §4.5) come back, the model as imported\'s too', async () => {
  const p = await project();
  const model = p.original.model;
  const skin = model.materials[0].texture!;
  const other = { name: 'skin2', path: '', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5]) };
  const normal = model.materials[2].maps!.normal!.texture;
  model.groupNames = ['Body'];
  model.textures = [{ texture: skin, role: 'colour' }, { texture: other, role: 'colour' }, { texture: normal, role: 'normal' }];
  const state = emptySource();
  const work = buildWorking(model, state);
  assert.deepEqual(work.model.groupNames, ['Body'], 'the working model keeps them');
  assert.equal(work.model.textures, model.textures);
  p.original = { ...p.original, model: work.model, source: { base: model, state, faces: work.faces, vsrc: work.vsrc, stash: new Map() } };
  p.finished!.model = { ...p.finished!.model, groupNames: ['Body', ''], textures: model.textures };
  const bytes = join(await writeProject(p));
  // each picture once: the listed ones a material uses are the material's
  assert.equal([...(await unzip(bytes)).keys()].filter((k) => k.startsWith('textures/')).length, 4);
  const q = await readProject(bytes);
  for (const m of [q.original.model, q.original.source!.base, q.finished!.model]) {
    assert.deepEqual(m.textures?.map((t) => [t.texture.name, t.role, [...t.texture.bytes!]]), [['skin.png', 'colour', [...skin.bytes!]], ['skin2', 'colour', [...other.bytes]], ['n.png', 'normal', [...normal.bytes!]]]);
  }
  assert.deepEqual(q.original.model.groupNames, ['Body']);
  assert.deepEqual(q.original.source!.base.groupNames, ['Body']);
  assert.deepEqual(q.finished!.model.groupNames, ['Body', '']);
  // a model without them has none
  const plain = await readProject(join(await writeProject(await project())));
  assert.equal(plain.original.model.groupNames, undefined);
  assert.equal(plain.original.model.textures, undefined);
});

test('a project without paint, a watertight model or cuts', async () => {
  const p = await project();
  p.finished = null;
  p.cut = null;
  p.original.paint = null;
  p.original.model.uvs = null;
  p.thumbnail = null;
  p.images = {};
  const q = await readProject(join(await writeProject(p)));
  assert.equal(q.finished, null);
  assert.equal(q.shown, 'original');
  assert.equal(q.cut, null);
  assert.equal(q.original.paint, null);
  assert.equal(q.original.model.uvs, null);
  assert.equal(q.thumbnail, null);
});

test('relief steps come back with the model before them and the inlays they made', async () => {
  const p = await project();
  const f = p.finished!;
  const before = { ...f, model: { ...f.model, mesh: { positions: f.model.mesh.positions.map((v) => v / 1.5), triangles: f.model.mesh.triangles.slice() } }, paint: null };
  const inlay = { colour: 2, volume: 12.5, mesh: { positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), triangles: Uint32Array.from([0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2]) } };
  f.relief = { steps: ['Raised and sunk colours', 'Simplified'], before, inlays: [inlay] };
  const q = await readProject(join(await writeProject(p)));
  const r = q.finished!.relief!;
  assert.deepEqual(r.steps, ['Raised and sunk colours', 'Simplified']);
  assert.deepEqual(Array.from(r.before!.model.mesh.positions), Array.from(before.model.mesh.positions));
  assert.equal(r.before!.paint, null);
  assert.deepEqual(r.before!.palette, f.palette);
  assert.equal(r.inlays!.length, 1);
  assert.equal(r.inlays![0].colour, 2);
  assert.equal(r.inlays![0].volume, 12.5);
  assert.deepEqual(Array.from(r.inlays![0].mesh.triangles), Array.from(inlay.mesh.triangles));
  assert.deepEqual(Array.from(r.inlays![0].mesh.positions), Array.from(inlay.mesh.positions));
  // none made: none kept
  assert.equal(q.original.relief, undefined);
});

test('repairs made on the edited model are kept among its steps, told from the remesh steps', async () => {
  const p = await project();
  const f = p.finished!;
  f.relief = { steps: ['Narrow gaps closed, up to 1 mm', 'Simplified', 'Hollowed, 2 mm wall, 1 drain hole 3 mm wide'], repairs: [0, 2] };
  const q = await readProject(join(await writeProject(p)));
  assert.deepEqual(q.finished!.relief!.steps, f.relief.steps);
  assert.deepEqual(q.finished!.relief!.repairs, [0, 2]);
  // remesh steps only (and a file of before): none are repairs
  f.relief = { steps: ['Simplified'] };
  const r = await readProject(join(await writeProject(p)));
  assert.equal(r.finished!.relief!.repairs, undefined);
});

test('a project from a later version, or something else, is refused', async () => {
  const p = await project();
  const files = await unzip(join(await writeProject(p)));
  const head = JSON.parse(new TextDecoder().decode(files.get('project.json')));
  const { ZipWriter } = await import('../src/core/zip-write.ts');
  const z = new ZipWriter();
  await z.add('project.json', [JSON.stringify({ ...head, version: PROJECT_VERSION + 1 })]);
  await assert.rejects(readProject(join(z.finish())), /newer Model Workshop/);
  await assert.rejects(readProject(new Uint8Array([1, 2, 3])), /not a Model Workshop project/);
  const other = new ZipWriter();
  await other.add('3D/3dmodel.model', ['<model/>']);
  await assert.rejects(readProject(join(other.finish())), /no project.json/);
});

test('stamps not yet baked come back with the paint under them; a version 1 file still opens', async () => {
  const { StampStack, makeStamp } = await import('../src/core/stamps.ts');
  const p = await project();
  const paint = new PaintModel(p.original.model.mesh);
  paint.restore(p.original.paint!.faceMaterial, p.original.paint!.codes);
  const stack = new StampStack(paint);
  const square = [-5, -5, 5, -5, 5, 5, -5, 5];
  // on the cube's top (z = 10)
  const top = Array.from({ length: paint.count }, (_, f) => f).find((f) => paint.faceNormals[f * 3 + 2] > 0.9)!;
  stack.add(makeStamp(paint, { name: 'Square', kind: 'icon', layers: [{ contours: [square], rule: 'nonzero', colour: 3 }], width: 8, angle: 15, mode: 'wrap', face: top, weights: [1 / 3, 1 / 3, 1 / 3], up: [0, 1, 0] }));
  stack.records[0] = { ...stack.records[0], relief: [-0.4] };
  p.original = { ...p.original, paint: { faceMaterial: paint.faceMaterial, codes: paint.codes }, stamps: { records: stack.records, under: stack.under } };
  const q = await readProject(join(await writeProject(p)));
  assert.equal(q.version, PROJECT_VERSION);
  assert.deepEqual(q.original.stamps!.records, JSON.parse(JSON.stringify(stack.records)));
  assert.deepEqual([...q.original.stamps!.under].sort((a, b) => a[0] - b[0]), [...stack.under].sort((a, b) => a[0] - b[0]));
  assert.equal(q.finished!.stamps, undefined);
  // the stamps go on where they left off: hidden, the paint under them shows
  const again = new PaintModel(q.original.model.mesh);
  again.restore(q.original.paint!.faceMaterial, q.original.paint!.codes);
  const s2 = new StampStack(again);
  s2.restore(q.original.stamps!.records, q.original.stamps!.under);
  s2.update({ ...s2.records[0], hidden: true });
  const was = painted(await cube());
  assert.deepEqual([...again.codes].sort(), [...was.codes].sort(), 'hiding the stamp gives back the paint under it');
  assert.deepEqual(again.faceMaterial, was.faceMaterial);
  // a file of version 1 (no stamps) reads as before
  const files = await unzip(join(await writeProject({ ...p, original: { ...p.original, stamps: undefined } })));
  const head = JSON.parse(new TextDecoder().decode(files.get('project.json')));
  const { ZipWriter } = await import('../src/core/zip-write.ts');
  const z = new ZipWriter();
  for (const [name, bytes] of files) if (name !== 'project.json') await z.add(name, [bytes]);
  await z.add('project.json', [JSON.stringify({ ...head, version: 1 })]);
  const old = await readProject(join(z.finish()));
  assert.equal(old.version, 1);
  assert.equal(old.original.stamps, undefined);
  assert.deepEqual(old.original.paint!.codes, p.original.paint!.codes);
});

const meta = (over: Partial<ProjectMeta> = {}): ProjectMeta => ({
  version: 1, id: 'a-1', name: 'Dragon', description: 'red and gold', tags: ['fantasy', 'Big'], sourceName: 'dragon.fbx',
  created: 1, updated: 100, auto: false, named: true, triangles: 10, colours: ['#ff0000'], watertight: false, pieces: 0, size: 5,
  files: ['meta.json', 'project.mpaint', 'thumb.png'], history: [], ...over,
});

test('saving over a project keeps the save before it, but not an autosave over an autosave', () => {
  let m = meta();
  const a = pushVersion(m, true);
  assert.equal(a.keep, true);
  assert.deepEqual(a.history.map((v) => [v.at, v.auto]), [[100, false]]);
  m = { ...m, auto: true, updated: 200, history: a.history };
  const b = pushVersion(m, true);
  assert.equal(b.keep, false);
  assert.equal(b.history.length, 1);
  const c = pushVersion(m, false);
  assert.equal(c.keep, true);
  assert.deepEqual(c.history.map((v) => [v.at, v.auto]), [[100, false], [200, true]]);
  // the oldest go past the limit
  const full = meta({ history: Array.from({ length: HISTORY_LIMIT }, (_, i) => ({ at: i + 1, auto: false, triangles: 1, colours: [], size: 1 })) });
  const d = pushVersion(full, false);
  assert.equal(d.history.length, HISTORY_LIMIT);
  assert.deepEqual(d.dropped, ['history/1']);
  assert.equal(d.history[HISTORY_LIMIT - 1].at, 100);
  // nothing saved yet: nothing to keep
  assert.equal(pushVersion(meta({ files: ['meta.json'] }), false).keep, false);
});

test('only the oldest projects autosave alone made are dropped', () => {
  const list = Array.from({ length: 25 }, (_, i) => meta({ id: `p-${i}`, updated: i, named: i >= 20 }));
  const gone = staleAutosaves(list, 'p-0', 5);
  // 20 unnamed, the one open kept: 19 others, the newest 5 kept
  assert.deepEqual(gone.map((m) => m.id).sort(), Array.from({ length: 14 }, (_, i) => `p-${i + 1}`).sort());
});

test('library search, tags and ids', () => {
  assert.deepEqual(parseTags(' red,  big  hat ,Red, ,blue'), ['red', 'big hat', 'blue']);
  const m = meta();
  assert.ok(matches(m, 'drag GOLD'));
  assert.ok(matches(m, 'fantasy fbx'));
  assert.ok(!matches(m, 'dragon blue'));
  assert.ok(matches(m, '  '));
  const id = newId(1_700_000_000_000, () => 0.5);
  assert.match(id, /^[a-z0-9]+-8{8}$/);
  assert.ok(validMeta(m));
  assert.ok(!validMeta({ ...m, id: '../x' }));
  assert.ok(!validMeta(null));
});
