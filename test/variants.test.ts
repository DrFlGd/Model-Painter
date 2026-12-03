import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelBuilder, type ImportedModel } from '../src/core/model.ts';
import { join } from '../src/core/zip-write.ts';
import { unzip } from '../src/core/zip-read.ts';
import { projectFiles, projectFromFiles, readProject, writeProject, PROJECT_VERSION, type Project } from '../src/core/project.ts';
import {
  BlobPool, checkNumbers, cleanName, compareRows, defaultName, meshNumbers, sameBytes, samePieces, uniqueName, variantBytes,
  type ProjectVariant, type VariantNumbers,
} from '../src/core/variants.ts';
import type { RGB } from '../src/core/colour.ts';

const PALETTE: RGB[] = [[240, 240, 240], [200, 30, 30]];

/** A box of n × n quads a side, 20 mm across, with a texture and two parts. */
function box(n: number): ImportedModel {
  const pos: number[] = [], idx: number[] = [];
  const sides: [number[], number[], number[]][] = [
    [[-10, -10, 10], [20, 0, 0], [0, 20, 0]], [[10, -10, -10], [-20, 0, 0], [0, 20, 0]],
    [[-10, -10, -10], [0, 0, 20], [0, 20, 0]], [[10, -10, 10], [0, 0, -20], [0, 20, 0]],
    [[-10, -10, -10], [20, 0, 0], [0, 0, 20]], [[-10, 10, 10], [20, 0, 0], [0, 0, -20]],
  ];
  for (const [c, du, dv] of sides) {
    const at: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { at.push(pos.length / 3); pos.push(...[0, 1, 2].map((d) => c[d] + (du[d] * i) / n + (dv[d] * j) / n)); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = at[j * (n + 1) + i], b = at[j * (n + 1) + i + 1], cc = at[(j + 1) * (n + 1) + i + 1], d = at[(j + 1) * (n + 1) + i];
      idx.push(a, b, cc, a, cc, d);
    }
  }
  const b = new ModelBuilder();
  const tex = b.addMaterial({ name: 'Body', texture: { name: 'skin.png', path: 'skin.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) } });
  const nt = idx.length / 3;
  b.add({ positions: pos, indices: idx, material: Array.from({ length: nt }, () => tex), group: 0 });
  return b.build('box', 'test', 'mm');
}

function project(model: ImportedModel, painted: number): Project {
  const n = model.mesh.triangles.length / 3;
  const faceMaterial = new Uint8Array(n);
  for (let f = 0; f < painted; f++) faceMaterial[f] = 1;
  return {
    version: PROJECT_VERSION, name: 'A box', saved: 1_700_000_000_000, app: 'test',
    original: { model, turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1, use: ['texture'], paint: { faceMaterial, codes: new Map([[0, '1C']]) }, palette: PALETTE, look: 'painted' },
    finished: null, shown: 'original', cut: null, page: { tab: 'model' }, images: {}, thumbnail: new Uint8Array([0x89, 0x50, 0x4e, 0x47, painted]),
  };
}

const NUMBERS = (over: Partial<VariantNumbers> = {}): VariantNumbers => ({
  triangles: 1000, size: [20, 20, 20], parts: 1, pieces: 0, closed: { open: 0, overused: 0 }, walls: null,
  overhang: { area: 120, limit: 45 }, volume: 8000, edited: false, ...over,
});

async function variant(id: string, name: string, p: Project, pool: BlobPool): Promise<ProjectVariant> {
  const files = await projectFiles(p);
  for (const [k, b] of files) files.set(k, pool.intern(b));
  return { id, name, kept: 1_700_000_000_000 + id.length, numbers: NUMBERS({ triangles: p.original.model.mesh.triangles.length / 3 }), files };
}

test('bytes: compared a word at a time, in pieces, and pooled once', () => {
  const a = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
  assert.ok(sameBytes(a, a.slice()));
  assert.ok(!sameBytes(a, Uint8Array.from([1, 2, 3, 4, 5, 6, 8])));
  assert.ok(!sameBytes(a, a.subarray(1)));
  // not aligned to a word: still compared right
  const big = new Uint8Array(41);
  big.set(a, 3);
  assert.ok(sameBytes(big.subarray(3, 10), a));
  assert.ok(samePieces(a, [a.subarray(0, 3), a.subarray(3)]));
  assert.ok(!samePieces(a, [a.subarray(0, 3)]));
  assert.ok(!samePieces(a, [a, a.subarray(0, 1)]));
  const pool = new BlobPool();
  const x = pool.intern(a), y = pool.intern(a.slice()), z = pool.intern(Uint8Array.from([9, 9, 9, 9, 9, 9, 9]));
  assert.equal(x, y);
  assert.notEqual(x, z);
  assert.equal(pool.size, 14);
  pool.retain(new Set([z]));
  assert.equal(pool.size, 7);
  assert.equal(variantBytes([{ files: new Map([['a', x], ['b', x]]) }, { files: new Map([['c', z]]) }]), 14);
});

test('names: typed names cleaned, a default from the last step, kept unique', () => {
  assert.equal(cleanName('  Full\n detail  '), 'Full detail');
  assert.equal(cleanName('x'.repeat(80)).length, 60);
  assert.equal(uniqueName('Full detail', ['full detail']), 'Full detail (2)');
  assert.equal(uniqueName('Full detail', ['Full detail', 'Full detail (2)']), 'Full detail (3)');
  assert.equal(defaultName([], ''), 'As opened');
  assert.equal(defaultName(['As opened'], ''), 'Variant 2');
  assert.equal(defaultName(['As opened', 'Variant 3'], ''), 'Variant 4');
  assert.equal(defaultName(['As opened'], 'Simplified to 200,000 triangles'), 'Simplified to 200,000 triangles');
  assert.equal(defaultName(['Simplified to 200,000 triangles'], 'Simplified to 200,000 triangles'), 'Simplified to 200,000 triangles (2)');
});

test('variants: kept in the project file, written once each, and back as they were', async () => {
  const full = project(box(6), 10);
  const fewer = project(box(3), 4);
  const pool = new BlobPool();
  const a = await variant('a', 'Full detail', full, pool);
  const b = await variant('b', 'Simplified', fewer, pool);
  // the texture is the same buffer in both
  assert.equal(a.files.get('textures/0-skin.png'), b.files.get('textures/0-skin.png'));
  // the work open is the full one, as kept in `a`
  const p: Project = { ...full, variants: { current: 'a', list: [a, b] } };
  const bytes = join(await writeProject(p));
  const files = await unzip(bytes);
  const head = JSON.parse(new TextDecoder().decode(files.get('project.json')));
  assert.equal(head.version, PROJECT_VERSION, 'the version is not raised: an older app opens it');
  // `a` is the project's own files, so it adds nothing but its project.json (saved at another time: it differs in no other way)
  const ofA = Object.values(head.variants.list[0].files as Record<string, string>);
  assert.ok(ofA.filter((at) => at.startsWith('variants/')).length <= 1, `a's files: ${ofA.join(', ')}`);
  assert.equal(head.variants.list[0].files['original/positions.f32'], 'original/positions.f32');
  // `b` shares the texture with the project, and has its own model
  assert.equal(head.variants.list[1].files['textures/0-skin.png'], 'textures/0-skin.png');
  assert.match(head.variants.list[1].files['original/positions.f32'], /^variants\//);
  // what it costs: b's own files, and a's project.json at most
  const plain = join(await writeProject(full));
  assert.ok(bytes.length < plain.length * 2.2, `${bytes.length} vs ${plain.length}`);

  const q = await readProject(bytes);
  assert.equal(q.variants?.current, 'a');
  assert.deepEqual(q.variants?.list.map((v) => v.name), ['Full detail', 'Simplified']);
  assert.deepEqual(q.variants?.list[1].numbers, b.numbers);
  for (const [i, v] of [a, b].entries()) {
    const back: ProjectVariant = q.variants!.list[i];
    assert.deepEqual([...back.files.keys()].sort(), [...v.files.keys()].sort());
    for (const [k, bb] of v.files) assert.ok(sameBytes(back.files.get(k)!, bb), `${v.name}: ${k}`);
  }
  // a variant opens as the work it was
  const pb = projectFromFiles(q.variants!.list[1].files);
  assert.deepEqual(pb.original.model.mesh.triangles, fewer.original.model.mesh.triangles);
  assert.deepEqual(pb.original.paint!.faceMaterial, fewer.original.paint!.faceMaterial);
  assert.equal(pb.variants, undefined, 'a variant keeps no variants of its own');
  // saved again: the same variants, still written once
  const again = join(await writeProject(q));
  const q2 = await readProject(again);
  assert.deepEqual(q2.variants?.list.map((v) => v.id), ['a', 'b']);
  assert.ok(Math.abs(again.length - bytes.length) < 2000, `${again.length} vs ${bytes.length}`);
});

test('an older project, with no variants, opens with none', async () => {
  const p = project(box(2), 3);
  const q = await readProject(join(await writeProject(p)));
  assert.equal(q.variants, undefined);
  assert.equal(q.original.model.mesh.triangles.length, p.original.model.mesh.triangles.length);
});

test('a project with variants, read by code that ignores them (an older app), is the project as ever', async () => {
  const full = project(box(4), 5);
  const pool = new BlobPool();
  const p: Project = { ...full, variants: { current: null, changed: true, list: [await variant('x', 'Other', project(box(2), 1), pool)] } };
  const files = await unzip(join(await writeProject(p)));
  const plain = await unzip(join(await writeProject(full)));
  // every file the older app reads is there, the same; the rest is under variants/
  for (const [k, b] of plain) if (k !== 'project.json') assert.ok(files.has(k) && sameBytes(files.get(k)!, b), k);
  for (const k of files.keys()) assert.ok(plain.has(k) || k.startsWith('variants/'), k);
  // the older reader (the project's own files, nothing of variants) opens it
  const old = projectFromFiles(files);
  assert.deepEqual(old.original.model.mesh.positions, full.original.model.mesh.positions);
  assert.equal(old.name, 'A box');
  // a list that is broken or points at missing files is left out, never a crash
  const head = JSON.parse(new TextDecoder().decode(files.get('project.json')));
  head.variants.list[0].files['original/positions.f32'] = 'variants/missing';
  files.set('project.json', new TextEncoder().encode(JSON.stringify(head)));
  assert.equal((await readProject(await rezip(files))).variants, undefined);
  head.variants = 'nonsense';
  files.set('project.json', new TextEncoder().encode(JSON.stringify(head)));
  const q = await readProject(await rezip(files));
  assert.equal(q.variants, undefined);
  assert.equal(q.name, 'A box');
});

async function rezip(files: Map<string, Uint8Array>): Promise<Uint8Array> {
  const { ZipWriter } = await import('../src/core/zip-write.ts');
  const z = new ZipWriter();
  for (const [k, b] of files) await z.add(k, [b]);
  return join(z.finish());
}

test('numbers read from a file: what is missing is not known', () => {
  const n = checkNumbers({ triangles: 12, size: [1, 2, 3], closed: { open: 2 }, volume: 'x' });
  assert.equal(n.triangles, 12);
  assert.deepEqual(n.size, [1, 2, 3]);
  assert.deepEqual(n.closed, { open: 2, overused: 0 });
  assert.equal(n.walls, null);
  assert.equal(n.volume, null);
  assert.deepEqual(checkNumbers(null).size, [0, 0, 0]);
});

test('the comparison: each number in words, and which side is better where that means something', () => {
  const a = NUMBERS({ triangles: 1_986_490, walls: { red: 12, amber: 40, nozzle: 0.4 }, overhang: { area: 1520, limit: 45 }, volume: 250_000 });
  const b = NUMBERS({ triangles: 200_000, size: [20, 20, 19.5], walls: { red: 0, amber: 3, nozzle: 0.4 }, overhang: { area: 1520.2, limit: 45 }, volume: 90_000, pieces: 2 });
  const rows = compareRows(a, b);
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(rows.map((r) => r.key), ['triangles', 'size', 'parts', 'pieces', 'watertight', 'walls', 'overhang', 'volume']);
  assert.equal(by.triangles.a, '1,986,490');
  assert.ok(by.triangles.differs && by.triangles.better === null, 'fewer triangles is not better or worse');
  assert.ok(by.size.differs && by.size.better === null);
  assert.ok(!by.parts.differs);
  assert.deepEqual([by.pieces.a, by.pieces.b], ['Not cut', '2']);
  assert.ok(!by.watertight.differs && by.watertight.a === 'Yes');
  assert.deepEqual([by.walls.a, by.walls.b, by.walls.better], ['12 too thin', '3 under 2 lines', 'b']);
  assert.ok(!by.overhang.differs, 'the same area to the square centimetre');
  assert.equal(by.overhang.a, '15.2 cm²');
  assert.deepEqual([by.volume.a, by.volume.b, by.volume.better], ['250.0 cm³, ~310 g', '90.0 cm³, ~112 g', 'b']);
  // closed beats open; walls not compared across nozzles; unknowns never better
  const c = compareRows(NUMBERS({ closed: { open: 4, overused: 0 }, volume: null, walls: { red: 0, amber: 0, nozzle: 0.6 }, overhang: null }), NUMBERS({ walls: { red: 9, amber: 0, nozzle: 0.4 } }));
  const cb = Object.fromEntries(c.map((r) => [r.key, r]));
  assert.deepEqual([cb.watertight.a, cb.watertight.better], ['No, 4 open edges', 'b']);
  assert.equal(cb.walls.better, null);
  assert.deepEqual([cb.overhang.a, cb.overhang.better], ['Not known', null]);
  assert.deepEqual([cb.volume.a, cb.volume.better], ['Not closed', null]);
  assert.equal(c.find((r) => r.key === 'pieces'), undefined, 'no pieces row when neither is cut');
  // between two open ones, fewer edges to close
  assert.equal(compareRows(NUMBERS({ closed: { open: 4, overused: 0 } }), NUMBERS({ closed: { open: 1, overused: 1 } })).find((r) => r.key === 'watertight')!.better, 'b');
});

test('a mesh measured: its size, the area past the overhang limit, its volume', () => {
  const m = box(2);
  const angles = new Float32Array(m.mesh.triangles.length / 3);
  // the two triangles of one quad of the bottom lean out (90°)
  angles[16] = 90; angles[17] = 90;
  const out = meshNumbers(m.mesh, angles, 45, true);
  assert.deepEqual(out.size, [20, 20, 20]);
  assert.ok(Math.abs(out.overhang!.area - 100) < 1e-6, String(out.overhang!.area));
  assert.ok(Math.abs(out.volume! - 8000) < 1e-6, String(out.volume));
  assert.equal(meshNumbers(m.mesh, null, 45, false).volume, null);
});
