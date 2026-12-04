// Parts moved, turned and sized by the handles (clean/steps.ts `move`,
// core/part-move.ts): checked and said in words; done again on the model as
// it came, the faces of the parts named moved and nothing else (a vertex
// shared with a neighbour split off, so the neighbour stays); taken away,
// every vertex is where it was; faces face out after a turn, an uneven size
// or a mirror; UVs, materials and paint stay on their faces; a change made in
// the view is the model's own whatever its turn, size and place; a recipe
// and a project keep it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, concat, sphere, type Shape } from './helpers/shapes.ts';
import {
  applyClean, checkOp, cleanMeshOf, encodeIds, faceIds, stepLabel, det3, type CleanMesh, type CleanOp, type CleanState,
} from '../src/core/clean/steps.ts';
import { carryPaint, type FacePaint } from '../src/core/clean/paint.ts';
import { buildWorking, emptySource, importedFaces, type SourceState } from '../src/core/working.ts';
import {
  about, absoluteMove, apply, compose, dragWords, middleOf, moveWords, partsBox, relativeMove, shiftOf, translation, turnXYZ, viewToModel,
} from '../src/core/part-move.ts';
import { describeStep, makeRecipe, parseRecipe, planPartStep, REPLAYABLE, RECIPE_VERSION, type OpenPart, type RecipeStep } from '../src/core/recipe.ts';
import { readProject, writeProject, PROJECT_VERSION, type Project } from '../src/core/project.ts';
import { join } from '../src/core/zip-write.ts';
import type { ImportedModel } from '../src/core/model.ts';

const meshOf = (s: Shape, uvs = false): CleanMesh => cleanMeshOf({
  positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f), faceMaterial: Uint16Array.from(s.material), faceGroup: Uint32Array.from(s.group),
  uvs: uvs ? Float32Array.from({ length: s.f.length * 2 }, (_, i) => (i % 5) / 5) : null, vertexColours: null,
});
const run = (m: CleanMesh, state: CleanState) => applyClean(m, state, { scale: 1 });
const move = (groups: number[], matrix: number[], how = 'move') => checkOp({ op: 'move', groups, names: groups.map((g) => `P${g}`), matrix, how });
const close = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-5) => a.length === b.length && Array.from(a).every((x, i) => Math.abs(x - b[i]) <= eps);

/** A sphere, its upper half made part 1 by a `part` step: the two halves share the ring of vertices round the middle. */
function halves(): { m: CleanMesh; made: CleanOp; upper: Set<number> } {
  const m = meshOf(sphere([0, 0, 0], 1, 16, 8), true);
  const upper = new Set<number>();
  const ids: number[] = [];
  for (let f = 0; f < m.triangles.length / 3; f++) {
    let z = 0;
    for (let k = 0; k < 3; k++) z += m.positions[m.triangles[f * 3 + k] * 3 + 2];
    if (z > 0) { upper.add(m.ids[f]); ids.push(m.ids[f]); }
  }
  return { m, made: checkOp({ op: 'part', faces: encodeIds(ids), group: 1, name: 'Lid' }), upper };
}

/** Each face's corners, by its id: 9 numbers. */
function cornersById(m: CleanMesh): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let f = 0; f < m.triangles.length / 3; f++) {
    const c: number[] = [];
    for (let k = 0; k < 3; k++) { const v = m.triangles[f * 3 + k] * 3; c.push(m.positions[v], m.positions[v + 1], m.positions[v + 2]); }
    out.set(m.ids[f], c);
  }
  return out;
}

function normal(c: number[]): number[] {
  const u = [c[3] - c[0], c[4] - c[1], c[5] - c[2]], w = [c[6] - c[0], c[7] - c[1], c[8] - c[2]];
  const x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const l = Math.hypot(x[0], x[1], x[2]) || 1;
  return x.map((q) => q / l);
}

test('a move is checked, kept as it was made, and said in words', () => {
  const m = [1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 0];
  assert.deepEqual(checkOp({ op: 'move', groups: [2, '2', 5, -1], names: ['Head', 'x', 'Arm'], matrix: m.map(String), how: 'move', by: ' 10 mm\nalong X ', extra: 1 }),
    { op: 'move', groups: [2, 5], names: ['Head', 'Arm'], matrix: m, how: 'move', by: '10 mm along X' });
  assert.equal(checkOp({ op: 'move', groups: [1], matrix: m, how: 'spin' }).how, 'move', 'an unknown kind of move is a move');
  assert.deepEqual(checkOp({ op: 'move', groups: [1], matrix: m }).names, ['Part 2']);
  assert.throws(() => checkOp({ op: 'move', groups: [], matrix: m }), /names its parts/);
  assert.throws(() => checkOp({ op: 'move', groups: [1], matrix: m.slice(0, 9) }), /says where to/);
  assert.throws(() => checkOp({ op: 'move', groups: [1], matrix: [...m.slice(0, 11), Infinity] }), /says where to/);
  assert.throws(() => checkOp({ op: 'move', groups: [1], matrix: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] }), /sized to nothing/);
  assert.equal(stepLabel(move([2], m)), 'Part moved: P2');
  assert.equal(stepLabel(checkOp({ op: 'move', groups: [2, 3], names: ['Head', 'Arm'], matrix: m, how: 'turn', by: '90° round Z' })), 'Parts turned: Head and Arm, 90° round Z');
  assert.equal(stepLabel(move([2], m, 'size')), 'Part sized: P2');
  assert.equal(stepLabel(move([2], m, 'drop')), 'Part dropped to the bed: P2');
  assert.equal(moveWords('move', [10, 0, 0]), '10 mm along X');
  assert.equal(moveWords('move', [10, -5.25, 0]), 'X 10, Y -5.25 mm');
  // typed in inches (Preferences): said in inches
  assert.equal(moveWords('move', [0.5, 0, 0], 'in'), '0.5 in along X');
  assert.equal(moveWords('turn', [0, 0, 90]), '90° round Z');
  assert.equal(moveWords('size', [150, 150, 150]), 'to 150%');
  assert.equal(moveWords('size', [120, 100, 80]), 'to X 120, Y 100, Z 80%');
  assert.equal(dragWords('turn', [0, 0, 0], 45.04, [1, 1, 1]), '45°');
  assert.equal(dragWords('size', [0, 0, 0], 0, [1.5, 1.5, 1.5]), 'to 150%');
});

test('done again on the model as it came: the part moves, its neighbour does not, though they shared vertices', () => {
  const { m, made, upper } = halves();
  const before = run(m, { partsOff: [], steps: [made] }).mesh;
  const M = compose(about([0, 0, 0.5], turnXYZ([0, 0, 30])), translation([3, -1, 2]));
  const r = run(m, { partsOff: [], steps: [made, checkOp({ op: 'move', groups: [1], names: ['Lid'], matrix: M })] });
  const after = r.mesh;
  assert.equal(after.triangles.length, before.triangles.length, 'no face added or taken');
  assert.equal(r.rows[1].faces_moved, upper.size);
  assert.equal(r.rows[1].split, 16, 'the ring round the middle is split');
  assert.match(r.rows[1].text, new RegExp(`^${upper.size} faces, 16 vertices shared with other parts split off$`));
  assert.equal(after.positions.length / 3, before.positions.length / 3 + 16);
  const was = cornersById(before), now = cornersById(after);
  for (const [id, c] of now) {
    const old = was.get(id)!;
    if (!upper.has(id)) assert.ok(close(c, old), `a face of the neighbour stays where it was (${id})`);
    else for (let k = 0; k < 3; k++) assert.ok(close(c.slice(k * 3, k * 3 + 3), apply(M, old.slice(k * 3, k * 3 + 3)), 1e-4), `a face of the part moves by the matrix (${id})`);
  }
  // faces keep their ids, parts, materials and UVs; a vertex moved keeps the vertex it came from
  assert.deepEqual([...after.ids], [...before.ids]);
  assert.deepEqual([...after.faceGroup], [...before.faceGroup]);
  assert.deepEqual([...after.faceMaterial], [...before.faceMaterial]);
  assert.deepEqual([...after.uvs!], [...before.uvs!]);
  assert.deepEqual([...after.perm], [...before.perm]);
  for (let f = 0; f < after.triangles.length / 3; f++) for (let k = 0; k < 3; k++) {
    assert.equal(after.vsrc[after.triangles[f * 3 + k]], before.vsrc[before.triangles[f * 3 + k]]);
  }
  // taken away (as History does), every vertex is where it was
  const back = run(m, { partsOff: [], steps: [made] }).mesh;
  assert.deepEqual([...back.positions], [...before.positions]);
  assert.deepEqual([...back.triangles], [...before.triangles]);
});

test('faces face out after a turn, an uneven size, and a mirror (turned round, their UVs with them)', () => {
  const { m, made } = halves();
  const centroid = (c: number[]) => [(c[0] + c[3] + c[6]) / 3, (c[1] + c[4] + c[7]) / 3, (c[2] + c[5] + c[8]) / 3];
  const before = run(m, { partsOff: [], steps: [made] }).mesh;
  const was = cornersById(before);
  for (const L of [turnXYZ([25, -40, 70]), [2, 0, 0, 0, 0.5, 0, 0, 0, 1.5], [-1, 0, 0, 0, 1, 0, 0, 0, 1], [1.2, 0.3, 0, 0, -0.8, 0, 0, 0.1, 2]]) {
    const M = about([0, 0, 0], L);
    const mirrored = det3(M) < 0;
    const r = run(m, { partsOff: [], steps: [made, move([1], M, 'size')] }).mesh;
    const now = cornersById(r);
    // the normal of a face moved by M is the inverse transpose of M's turn and size times the old one
    const inv = (() => {
      const a = L, d = det3(M);
      return [a[4] * a[8] - a[5] * a[7], a[2] * a[7] - a[1] * a[8], a[1] * a[5] - a[2] * a[4], a[5] * a[6] - a[3] * a[8], a[0] * a[8] - a[2] * a[6], a[2] * a[3] - a[0] * a[5], a[3] * a[7] - a[4] * a[6], a[1] * a[6] - a[0] * a[7], a[0] * a[4] - a[1] * a[3]].map((x) => x / d);
    })();
    for (let f = 0; f < r.triangles.length / 3; f++) {
      if (r.faceGroup[f] !== 1) continue;
      const id = r.ids[f];
      const n0 = normal(was.get(id)!), n1 = normal(now.get(id)!);
      const want = [0, 1, 2].map((i) => inv[i] * n0[0] + inv[3 + i] * n0[1] + inv[6 + i] * n0[2]);
      const l = Math.hypot(want[0], want[1], want[2]);
      const dot = (n1[0] * want[0] + n1[1] * want[1] + n1[2] * want[2]) / l;
      assert.ok(dot > 0.999, `face ${id} faces out after ${JSON.stringify(L)} (${dot})`);
      // a sphere's face still faces away from its middle
      const c = centroid(now.get(id)!);
      assert.ok(n1[0] * c[0] + n1[1] * c[1] + n1[2] * c[2] > 0);
      if (mirrored) assert.equal(r.perm[f], 3, 'a mirrored face has its corners turned round');
    }
    if (mirrored) {
      // its UVs turned round with its corners: corner 1's UV is where corner 2's was
      const f = Array.from(r.faceGroup).indexOf(1);
      assert.deepEqual([...r.uvs!.subarray(f * 6 + 2, f * 6 + 4)], [...before.uvs!.subarray(f * 6 + 4, f * 6 + 6)]);
    }
  }
});

test('a part left out, or one whose part step is taken away, moves nothing; a merged part moves as one; paint stays on its faces', () => {
  const { m, made, upper } = halves();
  const M = translation([0, 0, 5]);
  const out = run(m, { partsOff: [1], steps: [made, move([1], M)] });
  assert.equal(out.rows[1].faces_moved, 0);
  assert.match(out.rows[1].text, /none of its faces are here now/);
  const gone = run(m, { partsOff: [], steps: [move([1], M)] });
  assert.equal(gone.rows[0].faces_moved, 0, 'the part is not made: nothing moves');
  assert.deepEqual([...gone.mesh.positions], [...m.positions]);
  // two boxes merged, then moved: both
  const two = meshOf(concat(box([0, 0, 0], [1, 1, 1], 2, 0, 0), box([3, 0, 0], [4, 1, 1], 2, 1, 0)));
  const merged = run(two, { partsOff: [], steps: [checkOp({ op: 'merge', groups: [0, 1] }), move([0], translation([0, 7, 0]))] }).mesh;
  for (let v = 0; v < merged.positions.length / 3; v++) assert.ok(Math.abs(merged.positions[v * 3 + 1] - two.positions[v * 3 + 1] - 7) < 1e-6);
  // paint on the faces follows them (their ids and corner order are the same)
  const base = run(m, { partsOff: [], steps: [made] }).mesh;
  const moved = run(m, { partsOff: [], steps: [made, move([1], compose(about([0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 2]), M))] }).mesh;
  const paint: FacePaint = { faceMaterial: Uint8Array.from(base.ids, (id) => (upper.has(id) ? 2 : 1)), codes: new Map([[0, '3']]) };
  const carried = carryPaint(base, paint, moved, moved);
  assert.deepEqual([...carried.faceMaterial], [...paint.faceMaterial]);
  assert.equal(carried.codes.get(0), '3');
});

test('a change made in the view is the model\'s own, whatever its turn, size and place', () => {
  const R = turnXYZ([90, 0, 30]), k = 2.5, s: [number, number, number] = [4, -7, 1.5];
  const placed = (p: ArrayLike<number>) => [0, 1, 2].map((d) => k * (R[d * 3] * p[0] + R[d * 3 + 1] * p[1] + R[d * 3 + 2] * p[2]) + s[d]);
  const p = [1, 2, 3];
  assert.ok(close(shiftOf(p, placed(p), R, k), s));
  const view = compose(about([10, 0, 5], turnXYZ([0, 45, 0])), compose(about([1, 1, 1], [1, 0, 0, 0, 2, 0, 0, 0, 0.5]), translation([3, 2, 1])));
  const M = viewToModel(view, R, k, s);
  for (const q of [[0, 0, 0], [1, -2, 0.5], [10, 3, -4]]) assert.ok(close(placed(apply(M, q)), apply(view, placed(q)), 1e-9), 'placed after the move = moved after placing');
  // a move only, with no turn or size: the same distance on the print, in the model's units
  const t = viewToModel(translation([5, 0, 0]), [1, 0, 0, 0, 1, 0, 0, 0, 1], 2, s);
  assert.ok(close(t, [1, 0, 0, 2.5, 0, 1, 0, 0, 0, 0, 1, 0]));
  // the box of parts' faces and its middle
  const b = partsBox(Float32Array.of(0, 0, 0, 2, 0, 0, 0, 4, 0, 9, 9, 9), Uint32Array.of(0, 1, 2, 1, 2, 3), Uint32Array.of(5, 6), [5]);
  assert.deepEqual(b, { min: [0, 0, 0], max: [2, 4, 0] });
  assert.deepEqual(middleOf(b!), [1, 2, 0]);
  assert.equal(partsBox(Float32Array.of(0, 0, 0), Uint32Array.of(0, 0, 0), Uint32Array.of(1), [2]), null);
});

test('a recipe keeps a move by the parts\' names, as a share of the model\'s box, and does it again on another of another size', () => {
  const M = compose(about([1, 1, 1], turnXYZ([0, 0, 90])), translation([2, 0, 0]));
  const rel = relativeMove(M, [1, 1, 1], [10, 10, 10]);
  assert.ok(close(rel.shift, [0.2, 0, 0]));
  // on a model twice the size, the parts' middle elsewhere: the same turn, twice as far
  const again = absoluteMove(rel, [5, 0, 0], [20, 20, 20]);
  assert.ok(close(apply(again, [5, 0, 0]), [9, 0, 0]));
  assert.ok(close(again.slice(0, 3), M.slice(0, 3)));
  const step: RecipeStep = { kind: 'part-move', parts: [{ name: 'Head', part: 5 }], how: 'turn', by: '90° round Z', move: rel };
  assert.equal(describeStep(step), 'Turn the part Head, 90° round Z');
  assert.equal(describeStep({ ...step, how: 'drop', by: undefined, parts: [{ name: 'Arm', part: null }, { name: 'Leg', part: 2 }] } as RecipeStep), 'Drop the parts Arm and Leg to the bed');
  assert.ok(REPLAYABLE['part-move']);
  const r = parseRecipe(JSON.stringify(makeRecipe('Robot', [{ kind: 'part-rename', part: { name: 'Body', part: 2 }, to: 'Torso' }, step], null)));
  assert.equal(r.version, 4, 'a recipe with a move is of version 4');
  assert.deepEqual(r.steps[1], step);
  assert.equal(makeRecipe('Names', [{ kind: 'part-rename', part: { name: 'Body', part: 2 }, to: 'Torso' }], null).version, 3, 'without one, as before');
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 4, steps: [{ ...step, move: { linear: [1, 0, 0], shift: [0, 0, 0] } }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 4, steps: [{ ...step, how: 'spin' }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: RECIPE_VERSION + 1, steps: [] }), /newer/);
  const parts: OpenPart[] = ['Base', 'Head'].map((name, group) => ({ group, name, own: true, named: true, changeable: true }));
  assert.deepEqual(planPartStep(step as never, parts), { op: 'move', groups: [1], names: ['Head'] });
  assert.deepEqual(planPartStep({ ...step, parts: [{ name: 'Hat', part: null }] } as never, parts), { why: 'no part called Hat here' });
});

test('a project keeps a move, and the model is made again the same', async () => {
  const s = concat(box([0, 0, 0], [10, 10, 10], 2, 0, 0), box([0, 0, 10], [10, 10, 20], 2, 1, 0));
  const n = s.f.length / 3;
  const base: ImportedModel = {
    name: 'two', format: 'test', units: 'mm', notes: [], mesh: { positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f) },
    uvs: null, vertexColours: null, faceMaterial: new Uint16Array(n), faceGroup: Uint32Array.from(s.group), groupNames: ['Body', 'Lid'], materials: [{ name: 'Skin' }],
  };
  const state: SourceState = { ...emptySource(), clean: { partsOff: [], steps: [checkOp({ op: 'move', groups: [1], names: ['Lid'], matrix: translation([15, 0, 0]), by: '15 mm along X' })] } };
  const w = buildWorking(base, state, { scale: 1 });
  assert.deepEqual(w.rows.map((r) => r.text), [`${n / 2} faces`]);
  const project: Project = {
    version: PROJECT_VERSION, name: 'moved', saved: 1, app: 'test',
    original: {
      model: w.model, turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1, use: ['none'], paint: null, palette: [[0, 0, 0]], look: 'original',
      source: { base, state, faces: w.faces, vsrc: w.vsrc, stash: new Map() },
    },
    finished: null, shown: 'original', cut: null, page: {}, images: {}, thumbnail: null,
  };
  const back = await readProject(join(await writeProject(project)));
  const src = back.original.source!;
  assert.deepEqual(src.state.clean, state.clean);
  const again = buildWorking(src.base, src.state, { scale: 1 });
  assert.deepEqual([...again.model.mesh.positions], [...w.model.mesh.positions]);
  assert.deepEqual([...back.original.model.mesh.positions], [...w.model.mesh.positions]);
  // the faces' ids are those of the model as imported: paint carried from it lands on the same faces
  assert.deepEqual([...w.faces.ids], [...faceIds(base.faceGroup)]);
  assert.deepEqual([...carryPaint(importedFaces(base.faceGroup), { faceMaterial: Uint8Array.from({ length: n }, (_, f) => f % 3), codes: new Map() }, w.faces, w.model.mesh).faceMaterial], Array.from({ length: n }, (_, f) => f % 3));
});
