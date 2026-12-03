// Parts in Scene (core/clean/steps.ts): a part renamed and parts merged, each a
// clean-up step. Checked and said in words; faces keep their ids and nothing
// but their part changes (positions, UVs, materials as they were); taking a
// step away, in any order with other steps, puts every face back in its own
// part; a merged part is left out only when every part in it is, so taking
// the merge away leaves each as it was; a `part` step taken away under a
// merge passes its part over; paint follows; a project keeps them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, concat, faces as faceCount, type Shape } from './helpers/shapes.ts';
import { box as reliefBox } from './helpers/relief.ts';
import {
  applyClean, checkOp, cleanMeshOf, encodeIds, faceIds, nextPartGroup, partNames, partsLeftOut, partsPlan, stepLabel,
  type CleanOp, type CleanState,
} from '../src/core/clean/steps.ts';
import { carryPaint, type FacePaint, type PaintStash } from '../src/core/clean/paint.ts';
import { buildWorking, emptySource, importedFaces, type SourceState } from '../src/core/working.ts';
import { readProject, writeProject, PROJECT_VERSION, type Project } from '../src/core/project.ts';
import { join } from '../src/core/zip-write.ts';
import { ATTACH_PART } from '../src/core/pose/attach.ts';
import type { ImportedModel } from '../src/core/model.ts';

const meshOf = (s: Shape) => cleanMeshOf({ positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f), faceMaterial: Uint16Array.from(s.material), faceGroup: Uint32Array.from(s.group), uvs: null, vertexColours: null });
const run = (s: Shape, state: CleanState) => applyClean(meshOf(s), state, { scale: 1 });
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
const NB = faceCount(box([0, 0, 0], [1, 1, 1], 2, 0, 0));
const rename = (group: number, name: string, from = '') => checkOp({ op: 'rename', group, name, from });
const merge = (groups: number[], names: string[] = []) => checkOp({ op: 'merge', groups, names });
const partOp = (ids: number[], group: number, name = '') => checkOp({ op: 'part', faces: encodeIds(ids), group, name });

/** Three boxes, parts 0, 1 and 2, each 2 × 2 a side (NB faces). */
function three(): Shape {
  return concat(box([0, 0, 0], [1, 1, 1], 2, 0, 0), box([3, 0, 0], [4, 1, 1], 2, 1, 1), box([6, 0, 0], [7, 1, 1], 2, 2, 0));
}

test('a rename and a merge are checked, kept as they were made, and said in words', () => {
  assert.deepEqual(checkOp({ op: 'rename', group: 2, name: '  Left\n arm ', from: 'Part 3', extra: 1 }), { op: 'rename', group: 2, name: 'Left arm', from: 'Part 3' });
  assert.throws(() => checkOp({ op: 'rename', group: 2, name: '   ' }), /new name/);
  assert.throws(() => checkOp({ op: 'rename', name: 'x' }), /part number/);
  assert.throws(() => checkOp({ op: 'rename', group: ATTACH_PART + 1, name: 'x' }), /part number/, 'not a part of a model attached');
  assert.equal(checkOp({ op: 'rename', group: 0, name: 'y'.repeat(200) }).name!.length, 80);
  assert.deepEqual(checkOp({ op: 'merge', groups: [3, 1, 3, '2', -1], names: ['Body', 'Coat', 'x', 'Cape'] }), { op: 'merge', groups: [3, 1, 2], names: ['Body', 'Coat', 'Cape'] });
  assert.deepEqual(checkOp({ op: 'merge', groups: [0, 1] }).names, ['Part 1', 'Part 2']);
  assert.throws(() => checkOp({ op: 'merge', groups: [1] }), /two parts or more/);
  assert.throws(() => checkOp({ op: 'merge', groups: [1, ATTACH_PART] }), /two parts or more/);
  assert.equal(stepLabel(rename(1, 'Coat', 'Part 2')), 'Part renamed: Part 2 to Coat');
  assert.equal(stepLabel(rename(1, 'Coat')), 'Part renamed: Part 2 to Coat');
  assert.equal(stepLabel(merge([0, 1], ['Body', 'Coat'])), 'Parts merged: Body and Coat');
  assert.equal(stepLabel(merge([0, 1, 2], ['Body', 'Coat', 'Cape'])), 'Parts merged: Body, Coat and Cape');
  // a version that does not know a step turns the project away with why (as 0.16.3 did `part` and `keep`)
  assert.throws(() => checkOp({ op: 'paint_part', group: 1 }), /unknown clean-up step/);
  // made parts number past them, as before
  assert.equal(nextPartGroup(Uint32Array.of(0, 1, 2), [merge([0, 1]), rename(2, 'x')]), 3);
});

test('a rename names the part from its step on, the model\'s own or a made one, and taken away it is called what it was', () => {
  const s = three();
  const ids = faceIds(Uint32Array.from(s.group));
  const made = partOp(range(0, 4).map((f) => ids[f]), 3, 'Lid');
  const steps = [rename(0, 'Body', 'Part 1'), made, rename(3, 'Hat', 'Lid'), rename(0, 'Torso', 'Body')];
  assert.deepEqual(partNames(['', 'Coat'], steps), ['Torso', 'Coat', '', 'Hat']);
  assert.deepEqual(partNames(['', 'Coat'], [steps[1]]), ['', 'Coat', '', 'Lid']);
  assert.deepEqual(partNames(undefined, [rename(1, 'Coat')]), ['', 'Coat']);
  assert.equal(partNames(undefined, []), undefined);
  // the mesh is as without them, and its row says how many faces the part has
  const plain = run(s, { partsOff: [], steps: [made] });
  const got = run(s, { partsOff: [], steps });
  assert.deepEqual([...got.mesh.ids], [...plain.mesh.ids]);
  assert.deepEqual([...got.mesh.faceGroup], [...plain.mesh.faceGroup]);
  assert.deepEqual([...got.mesh.positions], [...plain.mesh.positions]);
  assert.equal(got.rows[0].text, `${NB} faces`);
  assert.equal(got.rows[2].text, '4 faces');
  // a rename of a part left out, or of a made part whose step was taken away: nothing there, nothing wrong
  assert.match(run(s, { partsOff: [0], steps: [rename(0, 'Body')] }).rows[0].text, /none of its faces/);
  const orphan = run(s, { partsOff: [], steps: [rename(3, 'Hat')] });
  assert.equal(orphan.mesh.triangles.length / 3, faceCount(s));
  assert.deepEqual(partNames(undefined, [rename(3, 'Hat')]), ['', '', '', 'Hat']);
});

test('a merge puts the others\' faces in the first part, keeps every id and moves nothing; taken away they are split back exactly', () => {
  const s = three();
  const n = faceCount(s);
  const before = run(s, { partsOff: [], steps: [] });
  const got = run(s, { partsOff: [], steps: [merge([1, 0, 2], ['Coat', 'Body', 'Cape'])] });
  assert.deepEqual([...got.mesh.ids], [...before.mesh.ids], 'the ids stay');
  assert.deepEqual([...got.mesh.positions], [...before.mesh.positions], 'nothing moved or welded');
  assert.deepEqual([...got.mesh.triangles], [...before.mesh.triangles]);
  assert.deepEqual([...got.mesh.faceMaterial], [...before.mesh.faceMaterial]);
  assert.ok(Array.from(got.mesh.faceGroup).every((g) => g === 1), 'all in the first named');
  assert.equal(got.rows[0].text, `3 parts made one, ${n} faces`);
  assert.equal(got.rows[0].faces_moved, NB * 2);
  // taken away: the list without it is the model as it came
  const back = run(s, { partsOff: [], steps: [] });
  assert.deepEqual([...back.mesh.faceGroup], [...before.mesh.faceGroup]);
  // two merges, each taken away on its own
  const m1 = merge([0, 1]), m2 = merge([2, 0]);
  const both = run(s, { partsOff: [], steps: [m1, m2] });
  assert.ok(Array.from(both.mesh.faceGroup).every((g) => g === 2), 'the second gathers the part the first made');
  assert.deepEqual(partsPlan([m1, m2], (g) => g <= 2).members.get(2)!.slice().sort(), [0, 1, 2]);
  assert.equal(partsPlan([m1, m2], (g) => g <= 2).into(1), 2);
  const onlyFirstGone = run(s, { partsOff: [], steps: [m2] });
  assert.deepEqual([...new Set(onlyFirstGone.mesh.faceGroup)].sort(), [1, 2], 'part 1 is its own again');
  const onlySecondGone = run(s, { partsOff: [], steps: [m1] });
  assert.deepEqual([...new Set(onlySecondGone.mesh.faceGroup)].sort(), [0, 2]);
});

test('a merge works in order with other steps: removed faces, filled holes, parts made before and after, renames', () => {
  const s = three();
  const ids = faceIds(Uint32Array.from(s.group));
  const na = NB;
  const top = range(0, na).filter((f) => [0, 1, 2].every((k) => s.v[s.f[f * 3 + k] * 3 + 2] === 1));
  const made = partOp(top.map((f) => ids[f]), 3, 'Lid');
  const remove = checkOp({ op: 'remove', kind: 'selection', faces: encodeIds([ids[na], ids[na + 1]]) });
  const fill = checkOp({ op: 'fill_holes', size_mm: 5 });
  const mg = merge([3, 1], ['Lid', 'Coat']);
  const list: CleanOp[] = [made, remove, mg, fill, rename(3, 'Lid and coat', 'Lid')];
  const got = run(s, { partsOff: [], steps: list });
  // the made part's faces and the coat's (less the two removed) in part 3, the filled faces in the part round them
  const lid = Array.from(got.mesh.faceGroup).filter((g) => g === 3).length;
  assert.ok(lid >= top.length + NB - 2, `${lid}`);
  assert.ok(!got.mesh.faceGroup.includes(1));
  const at = new Map(Array.from(got.mesh.ids, (id, f) => [id, f]));
  for (let f = 0; f < got.mesh.ids.length; f++) if (got.mesh.donor[f] >= 0) assert.equal(got.mesh.faceGroup[f], got.mesh.faceGroup[at.get(got.mesh.donor[f])!]);
  assert.equal(partNames(undefined, list)![3], 'Lid and coat');
  // a part made after the merge takes faces out of the merged part by their ids
  const after = run(s, { partsOff: [], steps: [merge([0, 1]), partOp([ids[na + 5]], 4, 'Patch')] });
  assert.equal(after.mesh.faceGroup[Array.from(after.mesh.ids).indexOf(ids[na + 5])], 4);
  assert.equal(Array.from(after.mesh.faceGroup).filter((g) => g === 0).length, NB * 2 - 1);
  // every way of taking steps away: nothing throws, no face is lost, each face in a part that is listed
  const n = faceCount(s);
  for (let mask = 0; mask < 1 << list.length; mask++) {
    const steps = list.filter((_, i) => mask & (1 << i));
    const r = run(s, { partsOff: [], steps });
    const removed = steps.includes(remove) ? 2 : 0;
    const filled = r.rows.reduce((t, row) => t + (Number(row.faces_added) || 0), 0);
    assert.equal(r.mesh.triangles.length / 3, n - removed + filled, `steps ${mask.toString(2)}`);
    const groups = new Set(r.mesh.faceGroup);
    assert.ok([...groups].every((g) => g <= 2 || (g === 3 && steps.includes(made))), `steps ${mask.toString(2)}: parts ${[...groups]}`);
  }
});

test('a part step taken away under a merge: its part is passed over, the next one there gathers, nothing is lost', () => {
  const s = three();
  const ids = faceIds(Uint32Array.from(s.group));
  const made = partOp(range(0, 6).map((f) => ids[f]), 3, 'Lid');
  // the made part first: it gathers; without its step the coat gathers the cape
  const first = merge([3, 1, 2]);
  const w = run(s, { partsOff: [], steps: [made, first] });
  assert.deepEqual([...new Set(w.mesh.faceGroup)].sort(), [0, 3]);
  const without = run(s, { partsOff: [], steps: [first] });
  assert.equal(without.mesh.triangles.length / 3, faceCount(s));
  assert.deepEqual([...new Set(without.mesh.faceGroup)].sort(), [0, 1]);
  assert.equal(without.rows[0].text, `2 parts made one, ${(NB * 2).toLocaleString('en-US')} faces`);
  // the made part second, with only one other: nothing to merge
  const lone = run(s, { partsOff: [], steps: [merge([1, 3])] });
  assert.equal(lone.rows[0].text, 'nothing to merge now (fewer than two of its parts are here)');
  assert.deepEqual([...lone.mesh.faceGroup], [...run(s, { partsOff: [], steps: [] }).mesh.faceGroup]);
});

test('a merged part is left out only when every part in it is; taking the merge away leaves each part as it was', () => {
  const s = three();
  const n = faceCount(s);
  const mg = merge([0, 2]);
  const plan = partsPlan([mg], (g) => g <= 2);
  assert.deepEqual([...partsLeftOut([2], plan)], [], 'the cape left out, merged into the body that is not: it is in');
  assert.deepEqual([...partsLeftOut([0, 2, 1], plan)].sort(), [0, 1, 2]);
  // the cape left out before the merge: merged, its faces are back, in the body
  const merged = run(s, { partsOff: [2], steps: [mg] });
  assert.equal(merged.mesh.triangles.length / 3, n);
  assert.equal(Array.from(merged.mesh.faceGroup).filter((g) => g === 0).length, NB * 2);
  // the merge taken away: the cape is left out again, as it was
  const back = run(s, { partsOff: [2], steps: [] });
  assert.equal(back.mesh.triangles.length / 3, n - NB);
  assert.ok(!back.mesh.faceGroup.includes(2));
  // the merged part left out (its eye: both parts in partsOff): all of it goes, and the row says so
  const out = run(s, { partsOff: [0, 2], steps: [mg] });
  assert.equal(out.mesh.triangles.length / 3, NB);
  assert.equal(out.rows[0].text, '2 parts made one, left out in Scene');
  // a made part left out and merged with one that is not: in, its faces in the merged part
  const ids = faceIds(Uint32Array.from(s.group));
  const made = partOp(range(NB, NB + 6).map((f) => ids[f]), 3, 'Patch');
  const m2 = merge([1, 3]);
  const r = run(s, { partsOff: [3], steps: [made, m2] });
  assert.equal(r.mesh.triangles.length / 3, n);
  assert.equal(Array.from(r.mesh.faceGroup).filter((g) => g === 1).length, NB);
  assert.equal(run(s, { partsOff: [3], steps: [made] }).mesh.triangles.length / 3, n - 6, 'unmerged, left out as before');
  // both off: the whole merged part goes
  assert.equal(run(s, { partsOff: [1, 3], steps: [made, m2] }).mesh.triangles.length / 3, n - NB);
});

// ---------- the working model: names, paint, a project ----------

/** A model of two parts named in its file, Body and Coat, with UVs and a map. */
function model(): ImportedModel {
  const mesh = reliefBox(20, 20, 10, 5);
  const n = mesh.triangles.length / 3;
  const faceGroup = Uint32Array.from({ length: n }, (_, f) => (f < n / 2 ? 0 : 1));
  const uvs = Float32Array.from({ length: n * 6 }, (_, i) => (i % 7) / 7);
  const height = { name: 'height.png', path: '', bytes: Uint8Array.of(1, 2, 3) };
  return {
    name: 'two', format: 'test', units: 'mm', notes: [], mesh, uvs, vertexColours: null, faceMaterial: new Uint16Array(n), faceGroup, groupNames: ['Body', 'Coat'],
    materials: [{ name: 'Skin', maps: { height: { texture: height, midLevel: 0.5, depth: 1 } } }], textures: [{ texture: height, role: 'height' }],
  };
}

test('renamed and merged parts are the working model\'s parts, its UVs and maps as they were, and paint follows the faces both ways', () => {
  const base = model();
  const ids = faceIds(base.faceGroup), n = ids.length;
  const made = partOp(range(0, 8).map((f) => ids[f]), 2, 'Patch');
  const state: SourceState = { ...emptySource(), clean: { partsOff: [], steps: [made, rename(1, 'Cloak', 'Coat'), merge([2, 1], ['Patch', 'Cloak'])] } };
  const w = buildWorking(base, state, { scale: 1 });
  assert.equal(w.model.mesh.triangles.length / 3, n);
  assert.deepEqual(w.model.groupNames, ['Body', 'Cloak', 'Patch']);
  assert.deepEqual([...new Set(w.model.faceGroup)].sort(), [0, 2]);
  assert.deepEqual([...w.model.uvs!], [...base.uvs!], 'the UVs as they were');
  assert.equal(w.model.materials[0].maps!.height!.texture, base.materials[0].maps!.height!.texture);
  assert.equal(w.model.textures, base.textures);
  const paint0: FacePaint = { faceMaterial: Uint8Array.from({ length: n }, (_, f) => 1 + (f % 4)), codes: new Map() };
  const stash: PaintStash = new Map();
  const painted = carryPaint(importedFaces(base.faceGroup), paint0, w.faces, w.model.mesh, stash);
  assert.deepEqual([...painted.faceMaterial], [...paint0.faceMaterial]);
  // the merge taken away, then the rename: the same faces, the same paint, the parts as they were
  const split = buildWorking(base, { ...state, clean: { partsOff: [], steps: state.clean.steps.slice(0, 2) } }, { scale: 1 });
  assert.deepEqual([...new Set(split.model.faceGroup)].sort(), [0, 1, 2]);
  assert.deepEqual([...carryPaint(w.faces, painted, split.faces, split.model.mesh, stash).faceMaterial], [...paint0.faceMaterial]);
  const plain = buildWorking(base, { ...state, clean: { partsOff: [], steps: [made] } }, { scale: 1 });
  assert.deepEqual(plain.model.groupNames, ['Body', 'Coat', 'Patch']);
});

test('a project keeps renames, merges and the parts left out, and the model is made again the same', async () => {
  const base = model();
  const ids = faceIds(base.faceGroup);
  const made = partOp(range(0, 8).map((f) => ids[f]), 2, 'Patch');
  const state: SourceState = { ...emptySource(), clean: { partsOff: [2], steps: [made, rename(0, 'Torso', 'Body'), merge([0, 2], ['Torso', 'Patch'])] } };
  const w = buildWorking(base, state, { scale: 1 });
  assert.equal(w.model.mesh.triangles.length, base.mesh.triangles.length, 'the patch, left out, is in again in the merged part');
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
  assert.deepEqual(back.original.model.groupNames, ['Torso', 'Coat', 'Patch']);
  const again = buildWorking(src.base, src.state, { scale: 1 });
  assert.deepEqual([...again.model.faceGroup], [...w.model.faceGroup]);
  // reopened and the merge taken away: the patch is left out again
  const split = buildWorking(src.base, { ...src.state, clean: { ...src.state.clean, steps: src.state.clean.steps.slice(0, 2) } }, { scale: 1 });
  assert.equal(split.model.mesh.triangles.length / 3, ids.length - 8);
});
