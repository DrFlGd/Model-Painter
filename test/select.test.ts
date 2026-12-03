// Select on Model (core/clean/select.ts) and what is done with a selection
// (core/clean/steps.ts): what a click selects (a surface with each of its
// stops, a piece joined by its vertices' positions, a material, a part),
// grown and shrunk; a part made of faces (their ids kept, taken away by
// taking its step away, in order with other steps, left out and put back,
// its paint carried, kept by a project); everything but the selection
// removed; and Refine mesh, Displace and Simplify after it: the maps, UVs and
// listed textures as they were, the relief the same on the faces that
// remain, the made part still a part.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, concat, faces as faceCount, sheet, type Shape } from './helpers/shapes.ts';
import { box as reliefBox } from './helpers/relief.ts';
import { Selector, SURFACE_DEFAULTS } from '../src/core/clean/select.ts';
import {
  applyClean, checkOp, cleanMeshOf, decodeIds, encodeIds, faceIds, madeParts, nextPartGroup, partNames, stepLabel,
  type CleanOp, type CleanState,
} from '../src/core/clean/steps.ts';
import { carryPaint, type FacePaint, type PaintStash } from '../src/core/clean/paint.ts';
import { buildWorking, emptySource, importedFaces, type SourceState } from '../src/core/working.ts';
import { displaceModel, type DecodedMaps } from '../src/core/relief/displace.ts';
import { faceNormals } from '../src/core/relief/rmesh.ts';
import { readProject, writeProject, PROJECT_VERSION, type Project } from '../src/core/project.ts';
import { join } from '../src/core/zip-write.ts';
import { ATTACH_PART } from '../src/core/pose/attach.ts';
import type { ImportedModel } from '../src/core/model.ts';
import type { Picture } from '../src/core/texpaint.ts';

const meshOf = (s: Shape, uvs: number[] | null = null) => ({
  positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f), faceMaterial: Uint16Array.from(s.material), faceGroup: Uint32Array.from(s.group), uvs: uvs ? Float32Array.from(uvs) : null,
});
const sorted = (a: ArrayLike<number>) => Array.from(a).sort((x, y) => x - y);
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
const cleanOf = (s: Shape) => cleanMeshOf({ ...meshOf(s), uvs: null, vertexColours: null });
const run = (s: Shape, state: CleanState) => applyClean(cleanOf(s), state, { scale: 1 });

// ---------- what a click selects ----------

test('a surface stops at the creases, at another material when asked, and at a UV seam when asked', () => {
  // a 4 × 4 grid (32 faces), its right half another material, its UVs jumping along y = 2 (a seam)
  const g = sheet([0, 0, 0], [4, 0, 0], [0, 4, 0], 4);
  const n = faceCount(g);
  const centre = (f: number, d: number) => (g.v[g.f[f * 3] * 3 + d] + g.v[g.f[f * 3 + 1] * 3 + d] + g.v[g.f[f * 3 + 2] * 3 + d]) / 3;
  const material = range(0, n).map((f) => (centre(f, 0) > 2 ? 1 : 0));
  const uvs: number[] = [];
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) { const v = g.f[f * 3 + k]; const x = g.v[v * 3], y = g.v[v * 3 + 1]; uvs.push(x / 4 + (centre(f, 1) > 2 ? 0.5 : 0), y / 4); }
  const s = new Selector({ ...meshOf({ ...g, material }), uvs });
  const bottom = range(0, n).filter((f) => centre(f, 1) < 2);
  assert.equal(s.surface(0, { angle: 30 }).length, n, 'a flat sheet is one surface');
  assert.deepEqual(sorted(s.surface(0, { angle: 30, stopMaterial: true })), range(0, n).filter((f) => material[f] === material[0]));
  assert.equal(s.surface(0, { angle: 30, stopMaterial: true }).length, n / 2);
  assert.deepEqual(sorted(s.surface(0, { angle: 30, stopSeams: true })), sorted(range(0, n).filter((f) => (centre(f, 1) > 2) === (centre(0, 1) > 2))));
  assert.equal(s.surface(0, { angle: 30, stopSeams: true }).length, bottom.length);
  // both: the quarter the face is in
  assert.equal(s.surface(0, { angle: 30, stopMaterial: true, stopSeams: true }).length, n / 4);
  // the UVs split at the seam do not split the sheet without the stop (vertices at the same place are one)
  const split = new Selector({ ...meshOf(g), uvs });
  assert.equal(split.surface(0, { angle: 1 }).length, n);
  // a box's sides are 90° apart
  const b = box([0, 0, 0], [1, 1, 1], 3);
  assert.equal(new Selector(meshOf(b)).surface(0, SURFACE_DEFAULTS).length, 18);
  assert.equal(new Selector(meshOf(b)).surface(0, { angle: 91, compare: 'neighbour' }).length, faceCount(b));
  assert.equal(new Selector(meshOf(b)).surface(0, { angle: 91 }).length, faceCount(b) - 18, 'all but the opposite side');
});

test('compared with the face clicked a surface cannot creep round a curve; compared with the neighbour it follows it', () => {
  // a strip bent 10° at each of 12 folds: 120° in all
  const v: number[] = [], f: number[] = [];
  let x = 0, z = 0;
  for (let i = 0; i <= 12; i++) {
    v.push(x, 0, z, x, 1, z);
    const a = (i * 10 * Math.PI) / 180;
    x += Math.cos(a); z += Math.sin(a);
    if (i < 12) { const p = i * 2; f.push(p, p + 2, p + 3, p, p + 3, p + 1); }
  }
  const strip: Shape = { v, f, group: f.filter((_, i) => i % 3 === 0).map(() => 0), material: f.filter((_, i) => i % 3 === 0).map(() => 0) };
  const s = new Selector(meshOf(strip));
  assert.equal(s.surface(0, { angle: 15, compare: 'neighbour' }).length, 24, 'each fold bends 10°: the whole strip');
  // within 25° of the first panel: it and the two after it
  assert.deepEqual(sorted(s.surface(0, { angle: 25, compare: 'clicked' })), range(0, 6));
  // from a panel in the middle, both ways
  assert.deepEqual(sorted(s.surface(12, { angle: 15, compare: 'clicked' })), range(10, 16));
});

test('a piece is everything joined, vertices within the distance counted as one; a material and a part are all their faces', () => {
  const a = box([0, 0, 0], [1, 1, 1], 2, 0, 0);
  // a second box 0.005 away, its vertices its own (as a game model splits them), another part and material
  const b = box([1.005, 0, 0], [2, 1, 1], 2, 1, 1);
  const c = box([5, 0, 0], [6, 1, 1], 2, 2, 0);
  const m = concat(a, b, c);
  const na = faceCount(a), nb = faceCount(b), nc = faceCount(c);
  const s = new Selector(meshOf(m));
  assert.deepEqual(sorted(s.piece(0, 0.001)), range(0, na));
  assert.deepEqual(sorted(s.piece(0, 0.01)), range(0, na + nb), 'joined within 0.01');
  assert.deepEqual(sorted(s.piece(na + nb, 0.01)), range(na + nb, na + nb + nc));
  assert.deepEqual(sorted(s.material(0)), [...range(0, na), ...range(na + nb, na + nb + nc)]);
  assert.deepEqual(sorted(s.part(na)), range(na, na + nb));
  assert.deepEqual([...s.select('face', 5)], [5]);
  // a box split at every vertex (a triangle soup, as some files come): still one piece with no distance
  const soup: Shape = { v: a.f.flatMap((x) => a.v.slice(x * 3, x * 3 + 3)), f: range(0, a.f.length), group: a.group, material: a.material };
  assert.equal(new Selector(meshOf(soup)).piece(0, 0).length, na);
  // its area: a unit box
  assert.ok(Math.abs(s.area(range(0, na)) - 6) < 1e-6);
});

test('Grow adds one ring of neighbours and Shrink takes one off', () => {
  const g = sheet([0, 0, 0], [6, 0, 0], [0, 6, 0], 6); // 72 faces
  const s = new Selector(meshOf(g));
  const n = faceCount(g);
  const middle = range(0, n).find((f) => { const c = [0, 1].map((d) => (g.v[g.f[f * 3] * 3 + d] + g.v[g.f[f * 3 + 1] * 3 + d] + g.v[g.f[f * 3 + 2] * 3 + d]) / 3); return c[0] > 2 && c[0] < 3 && c[1] > 2 && c[1] < 3; })!;
  const one = new Uint8Array(n); one[middle] = 1;
  const grown = s.grow(one);
  const count = (m: Uint8Array) => m.reduce((a, x) => a + x, 0);
  assert.ok(count(grown) > 1 && count(grown) <= 13, `${count(grown)}`);
  assert.deepEqual([...s.shrink(grown)], [...one], 'shrinking what grew gives the face back');
  const twice = s.grow(grown), less = s.shrink(twice);
  assert.ok(count(twice) > count(grown));
  assert.ok(grown.every((x, f) => !x || less[f]) && less.every((x, f) => !x || twice[f]) && count(less) < count(twice), 'two rings and one off: the first ring at least');
  assert.equal(count(s.shrink(one)), 0);
  // the whole sheet doesn't shrink at its open edge
  assert.equal(count(s.shrink(new Uint8Array(n).fill(1))), n);
});

// ---------- a part made of faces ----------

const partOp = (ids: number[], group: number, name = '') => checkOp({ op: 'part', faces: encodeIds(ids), group, name });

test('a part is checked, named, numbered past the model\'s parts, and said in words', () => {
  assert.throws(() => checkOp({ op: 'part', group: 3 }), /names its faces/);
  assert.throws(() => checkOp({ op: 'part', faces: {} }), /part number/);
  assert.throws(() => checkOp({ op: 'part', faces: {}, group: ATTACH_PART }), /part number/);
  assert.throws(() => checkOp({ op: 'keep' }), /names its faces/);
  assert.deepEqual(checkOp({ op: 'part', faces: { 0: [1, 2] }, group: 4, name: '  Roof\n panel ', extra: 1 }), { op: 'part', faces: { 0: [1, 2] }, group: 4, name: 'Roof panel' });
  assert.equal(checkOp({ op: 'part', faces: { 0: [1, 2] }, group: 4 }).name, 'Part 5');
  assert.equal(checkOp({ op: 'part', faces: {}, group: 0, name: 'x'.repeat(200) }).name!.length, 80);
  assert.equal(stepLabel(partOp([0], 2, 'Door')), 'Part made: Door');
  assert.equal(stepLabel(checkOp({ op: 'keep', faces: { 0: [0, 1] } })), 'Only the selected faces kept');
  // past the model's own parts (not those of models attached) and the parts made already
  const steps = [partOp([0], 7)];
  assert.equal(nextPartGroup(Uint32Array.of(0, 0, 2, ATTACH_PART + 3), []), 3);
  assert.equal(nextPartGroup(Uint32Array.of(0, 0, 2), steps), 8);
  assert.deepEqual(madeParts(steps), [{ group: 7, name: 'Part 8', step: 0 }]);
  assert.deepEqual(partNames(['Body', 'Coat'], [partOp([0], 3, 'Hat')]), ['Body', 'Coat', '', 'Hat']);
  assert.deepEqual(partNames(undefined, [partOp([0], 1, 'Hat')]), ['', 'Hat']);
  assert.equal(partNames(undefined, []), undefined);
});

test('a part made keeps every face\'s id, works in order with other steps, and taking its step away puts its faces back', () => {
  const a = box([0, 0, 0], [1, 1, 1], 2, 0), b = box([3, 0, 0], [4, 1, 1], 2, 1);
  const m = concat(a, b);
  const ids = faceIds(Uint32Array.from(m.group));
  const na = faceCount(a);
  const top = range(0, na).filter((f) => [0, 1, 2].every((k) => m.v[m.f[f * 3 + k] * 3 + 2] === 1)); // box a's top
  const group = nextPartGroup(Uint32Array.from(m.group), []);
  assert.equal(group, 2);
  const make = partOp(top.map((f) => ids[f]), group, 'Lid');
  const got = run(m, { partsOff: [], steps: [make] });
  assert.equal(got.mesh.triangles.length / 3, faceCount(m));
  assert.deepEqual([...got.mesh.ids], [...ids], 'the ids stay');
  assert.deepEqual(range(0, faceCount(m)).filter((f) => got.mesh.faceGroup[f] === group), top);
  assert.ok(range(0, faceCount(m)).every((f) => top.includes(f) || got.mesh.faceGroup[f] === m.group[f]), 'the rest untouched');
  assert.equal(got.rows[0].text, `${top.length} faces`);
  // a step after it names the part's faces by their ids: removing two of them leaves the rest in the part
  const remove = checkOp({ op: 'remove', kind: 'selection', faces: encodeIds([ids[top[0]], ids[top[1]]]) });
  const after = run(m, { partsOff: [], steps: [make, remove] });
  assert.equal(Array.from(after.mesh.faceGroup).filter((g) => g === group).length, top.length - 2);
  // a step before it removes some of its faces: the part is made of those left
  const before = run(m, { partsOff: [], steps: [remove, make] });
  assert.equal(before.rows[1].faces_made, top.length - 2);
  // filled holes beside it take its part (the faces round them)
  const holed = run(m, { partsOff: [], steps: [make, remove, checkOp({ op: 'fill_holes', size_mm: 5 })] });
  assert.ok(Number(holed.rows[2].faces_added) > 0);
  const idAt = new Map(Array.from(holed.mesh.ids, (id, f) => [id, f]));
  for (let f = 0; f < holed.mesh.ids.length; f++) if (holed.mesh.donor[f] >= 0) assert.equal(holed.mesh.faceGroup[f], holed.mesh.faceGroup[idAt.get(holed.mesh.donor[f])!]);
  assert.ok(Array.from(holed.mesh.faceGroup).filter((g) => g === group).length > top.length - 2);
  // taken away: every face back in the part it came from
  const back = run(m, { partsOff: [], steps: [remove] });
  const source = new Map(Array.from(ids, (id, f) => [id, f]));
  assert.ok(Array.from(back.mesh.ids).every((id, f) => back.mesh.faceGroup[f] === m.group[source.get(id)!]));
});

test('a part made is left out right after its step, and put back; a part it was made from left out takes its faces with it', () => {
  const a = box([0, 0, 0], [1, 1, 1], 2, 0), b = box([3, 0, 0], [4, 1, 1], 2, 1);
  const m = concat(a, b);
  const ids = faceIds(Uint32Array.from(m.group));
  const na = faceCount(a);
  const half = range(0, na).slice(0, 10);
  const make = partOp(half.map((f) => ids[f]), 2, 'Half');
  const off = run(m, { partsOff: [2], steps: [make] });
  assert.equal(off.mesh.triangles.length / 3, faceCount(m) - 10);
  assert.ok(!Array.from(off.mesh.faceGroup).includes(2));
  assert.equal(off.rows[0].text, '10 faces, left out under Elements');
  // a later step naming its faces finds none of them
  const later = run(m, { partsOff: [2], steps: [make, checkOp({ op: 'remove', kind: 'selection', faces: encodeIds([ids[half[0]], ids[na]]) })] });
  assert.equal(later.rows[1].faces_removed, 1);
  // put back
  assert.equal(run(m, { partsOff: [], steps: [make] }).mesh.triangles.length / 3, faceCount(m));
  // its own part left out (as imported): the part is made of nothing
  const none = run(m, { partsOff: [0], steps: [make] });
  assert.equal(none.rows[0].faces_made, 0);
  assert.match(none.rows[0].text, /none of its faces/);
});

test('Keep only this removes every other face', () => {
  const m = concat(box([0, 0, 0], [1, 1, 1], 2, 0), box([3, 0, 0], [4, 1, 1], 2, 1));
  const ids = faceIds(Uint32Array.from(m.group));
  const keep = checkOp({ op: 'keep', faces: encodeIds([ids[3], ids[4], ids[30]]) });
  const got = run(m, { partsOff: [], steps: [keep] });
  assert.deepEqual([...got.mesh.ids], [ids[3], ids[4], ids[30]]);
  assert.equal(got.rows[0].text, `removed ${faceCount(m) - 3} faces, kept 3 faces`);
  assert.deepEqual([...decodeIds(keep.faces)], [ids[3], ids[4], ids[30]].sort((x, y) => x - y));
});

// ---------- the working model: paint, maps, a project ----------

/** A 20 × 20 × 10 box (2 mm triangles) as imported: UVs planar from above, the top material 0 with a height map, the sides 1, its listed textures. */
function boxModel(): ImportedModel {
  const mesh = reliefBox(20, 20, 10, 2);
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const N = faceNormals(P, T);
  const uvs = new Float32Array(n * 6), faceMaterial = new Uint16Array(n);
  for (let f = 0; f < n; f++) {
    for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; uvs[f * 6 + k * 2] = P[v * 3] / 20; uvs[f * 6 + k * 2 + 1] = 1 - P[v * 3 + 1] / 20; }
    faceMaterial[f] = N[f * 3 + 2] > 0.9 ? 0 : 1;
  }
  const height = { name: 'disc-height.png', path: '', bytes: Uint8Array.of(1, 2, 3) };
  return {
    name: 'box', format: 'test', units: 'mm', notes: [], mesh, uvs, vertexColours: null, faceMaterial, faceGroup: new Uint32Array(n),
    materials: [{ name: 'Top', maps: { height: { texture: height, midLevel: 0.5, depth: 1 } } }, { name: 'Sides', colour: [200, 200, 200] }],
    textures: [{ texture: height, role: 'height' }],
  };
}
const centreOf = (m: { positions: ArrayLike<number>; triangles: ArrayLike<number> }, f: number) =>
  [0, 1, 2].map((d) => (m.positions[m.triangles[f * 3] * 3 + d] + m.positions[m.triangles[f * 3 + 1] * 3 + d] + m.positions[m.triangles[f * 3 + 2] * 3 + d]) / 3);

/** The box's steps: the top's left half made a part, the bottom's left half removed. */
function boxSteps(base: ImportedModel): { state: SourceState; group: number } {
  const ids = faceIds(base.faceGroup), n = ids.length;
  const topLeft = range(0, n).filter((f) => { const c = centreOf(base.mesh, f); return c[2] > 9.99 && c[0] < 10; });
  const bottomLeft = range(0, n).filter((f) => { const c = centreOf(base.mesh, f); return c[2] < 0.01 && c[0] < 10; });
  const group = nextPartGroup(base.faceGroup, []);
  const steps: CleanOp[] = [partOp(topLeft.map((f) => ids[f]), group, 'Left of the top'), checkOp({ op: 'remove', kind: 'selection', faces: encodeIds(bottomLeft.map((f) => ids[f])) })];
  return { state: { ...emptySource(), clean: { partsOff: [], steps } }, group };
}

test('after a part made and faces removed the faces that remain keep their UVs, materials, maps, listed textures and paint', () => {
  const base = boxModel();
  const { state, group } = boxSteps(base);
  const w = buildWorking(base, state, { scale: 1 });
  const n0 = base.mesh.triangles.length / 3, n = w.model.mesh.triangles.length / 3;
  assert.ok(n < n0);
  assert.deepEqual(w.model.materials, base.materials);
  assert.equal(w.model.materials[0].maps!.height!.texture, base.materials[0].maps!.height!.texture, 'the very same map');
  assert.equal(w.model.textures, base.textures);
  assert.deepEqual(w.model.groupNames, ['', 'Left of the top']);
  const at = new Map(Array.from(faceIds(base.faceGroup), (id, f) => [id, f]));
  for (let f = 0; f < n; f++) {
    const s = at.get(w.faces.ids[f])!;
    assert.deepEqual([...w.model.uvs!.subarray(f * 6, f * 6 + 6)], [...base.uvs!.subarray(s * 6, s * 6 + 6)]);
    assert.equal(w.model.faceMaterial[f], base.faceMaterial[s]);
    assert.equal(w.model.faceGroup[f], centreOf(base.mesh, s)[2] > 9.99 && centreOf(base.mesh, s)[0] < 10 ? group : 0);
  }
  // paint follows the faces through the steps, and back when the part's step is taken away
  const paint0: FacePaint = { faceMaterial: Uint8Array.from({ length: n0 }, (_, f) => 1 + (f % 3)), codes: new Map() };
  const stash: PaintStash = new Map();
  const painted = carryPaint(importedFaces(base.faceGroup), paint0, w.faces, w.model.mesh, stash);
  for (let f = 0; f < n; f++) assert.equal(painted.faceMaterial[f], paint0.faceMaterial[at.get(w.faces.ids[f])!]);
  const without = buildWorking(base, { ...state, clean: { partsOff: [], steps: [state.clean.steps[1]] } }, { scale: 1 });
  assert.ok(Array.from(without.model.faceGroup).every((g) => g === 0));
  const again = carryPaint(w.faces, painted, without.faces, without.model.mesh, stash);
  assert.deepEqual([...again.faceMaterial], [...painted.faceMaterial], 'the same faces, the same paint');
});

test('Displace after a part made and faces removed: the same relief on the faces that remain, and the part still a part', () => {
  const base = boxModel();
  const { state, group } = boxSteps(base);
  const w = buildWorking(base, state, { scale: 1 });
  // a white disc of radius 5 mm in the middle of the top, mid grey round it
  const pic: Picture = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const v = Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 16 ? 255 : 128; pic.data.set([v, v, v, 255], (y * 64 + x) * 4); }
  const maps = new Map<number, DecodedMaps>([[0, { height: { pic, midLevel: 128 / 255, depth: 1 } }]]);
  const src = (m: ImportedModel) => ({ mesh: m.mesh, uvs: m.uvs, vertexColours: null, faceMaterial: m.faceMaterial, faceGroup: m.faceGroup, paint: null });
  const settings = { targetVertices: 12_000, thinParts: false };
  const plain = displaceModel(src(base), maps, settings);
  const stepped = displaceModel(src(w.model), maps, settings);
  // the top's heights where the map is flat (on the disc, and well off it), in both
  const tops = (m: { positions: ArrayLike<number> }) => {
    const raised: number[] = [], flat: number[] = [];
    for (let v = 0; v < m.positions.length / 3; v++) {
      const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
      if (z < 9.5) continue;
      const r = Math.hypot(x - 10, y - 10);
      if (r < 3.5) raised.push(z);
      else if (r > 7 && x > 1 && x < 19 && y > 1 && y < 19) flat.push(z);
    }
    return { raised, flat };
  };
  const a = tops(plain.model.mesh), b = tops(stepped.model.mesh);
  assert.ok(b.raised.length > 50 && b.flat.length > 200, `${b.raised.length} raised, ${b.flat.length} flat`);
  const up = 10 + 1 - 128 / 255;
  for (const z of [...a.raised, ...b.raised]) assert.ok(Math.abs(z - up) < 0.03, `raised: ${z}`);
  for (const z of [...a.flat, ...b.flat]) assert.ok(Math.abs(z - 10) < 0.03, `flat: ${z}`);
  const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  assert.ok(Math.abs(mean(a.raised) - mean(b.raised)) < 0.005 && Math.abs(mean(a.flat) - mean(b.flat)) < 0.005);
  // the made part is the top's left half still, on the displaced model and on it simplified
  for (const out of [stepped, displaceModel(src(w.model), maps, { ...settings, simplifyTo: 4000 })]) {
    const m = out.model;
    let inPart = 0;
    for (let f = 0; f < m.faceGroup.length; f++) {
      const c = centreOf(m.mesh, f);
      if (c[2] < 9.95 || c[1] < 1 || c[1] > 19 || c[0] < 1 || c[0] > 19 || Math.abs(c[0] - 10) < 1.5) continue;
      assert.equal(m.faceGroup[f], c[0] < 10 ? group : 0, `face at ${c.map((x) => x.toFixed(1))}`);
      if (c[0] < 10) inPart++;
    }
    assert.ok(inPart > 10);
    // nothing on the bottom's left half (removed), the right half there
    assert.ok(!Array.from({ length: m.faceGroup.length }, (_, f) => centreOf(m.mesh, f)).some((c) => c[2] < 0.01 && c[0] < 9));
  }
});

test('Refine mesh (both methods) keeps a made part', () => {
  const base = boxModel();
  const { state, group } = boxSteps(base);
  const w = buildWorking(base, state, { scale: 1 });
  const src = { mesh: w.model.mesh, uvs: w.model.uvs, vertexColours: null, faceMaterial: w.model.faceMaterial, faceGroup: w.model.faceGroup, paint: null };
  for (const method of ['subdivide', 'isotropic'] as const) {
    const m = displaceModel(src, new Map(), { targetVertices: 3000, method, source: 'none' }).model;
    let part = 0, wrong = 0;
    for (let f = 0; f < m.faceGroup.length; f++) {
      const c = centreOf(m.mesh, f);
      if (c[2] < 9.95 || c[1] < 1 || c[1] > 19 || c[0] < 1 || c[0] > 19 || Math.abs(c[0] - 10) < 1.5) continue;
      if ((m.faceGroup[f] === group) !== (c[0] < 10)) wrong++;
      if (m.faceGroup[f] === group) part++;
    }
    assert.ok(part > 10 && wrong === 0, `${method}: ${part} faces in the part, ${wrong} wrong`);
  }
});

test('a part made comes back from a project and the model is made again the same', async () => {
  const base = boxModel();
  const { state, group } = boxSteps(base);
  const w = buildWorking(base, state, { scale: 1 });
  const project: Project = {
    version: PROJECT_VERSION, name: 'parts', saved: 1, app: 'test',
    original: {
      model: w.model, turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1, use: w.model.materials.map(() => 'none'), paint: null, palette: [[0, 0, 0]], look: 'original',
      source: { base, state, faces: w.faces, vsrc: w.vsrc, stash: new Map() },
    },
    finished: null, shown: 'original', cut: null, page: {}, images: {}, thumbnail: null,
  };
  const back = await readProject(join(await writeProject(project)));
  const src = back.original.source!;
  assert.deepEqual(src.state.clean, state.clean);
  assert.deepEqual(back.original.model.groupNames, ['', 'Left of the top']);
  assert.deepEqual([...back.original.model.faceGroup], [...w.model.faceGroup]);
  const again = buildWorking(src.base, src.state, { scale: 1 });
  assert.deepEqual([...again.model.faceGroup], [...w.model.faceGroup]);
  assert.ok(again.model.faceGroup.includes(group));
  // left out, then reopened: still left out
  const off = { ...state, clean: { ...state.clean, partsOff: [group] } };
  const wo = buildWorking(base, off, { scale: 1 });
  const p2 = { ...project, original: { ...project.original, model: wo.model, source: { base, state: off, faces: wo.faces, vsrc: wo.vsrc, stash: new Map() } } };
  const back2 = await readProject(join(await writeProject(p2)));
  assert.deepEqual(back2.original.source!.state.clean.partsOff, [group]);
  assert.ok(!buildWorking(base, back2.original.source!.state, { scale: 1 }).model.faceGroup.includes(group));
});
