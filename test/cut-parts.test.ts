import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cutter, type CutPlane } from '../src/core/cut.ts';
import { axisOf, joinPieces, normalOfTurn, partsIn, pieceOf, snapAngle, turnOfNormal, type PieceIn } from '../src/core/cut-parts.ts';
import { makeRecipe, parseRecipe, RecipeRecorder, replay, RECIPE_VERSION, describeStep } from '../src/core/recipe.ts';
import { manifold, fromManifold } from '../src/core/solid.ts';
import type { FinishedModel } from '../src/core/finish-map.ts';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-9) => assert.ok(Array.from(a).every((v, i) => Math.abs(v - b[i]) < eps), `${Array.from(a)} is not ${Array.from(b)}`);

function tri(z: number, paint: number): FinishedModel {
  return {
    mesh: { positions: Float32Array.of(0, 0, z, 1, 0, z, 0, 1, z, 1, 1, z), triangles: Uint32Array.of(0, 1, 2, 1, 3, 2) },
    uvs: Float32Array.from({ length: 12 }, (_, i) => i / 12), vertexColours: null, faceMaterial: Uint16Array.of(1, 2), faceGroup: Uint32Array.of(7, 7),
    paint: { colour: Uint8Array.of(paint, 0), codes: new Map([[1, `C${z}`]]) }, nearest: 1,
  };
}

test('the pieces of a cut are joined into one model in place, each a part named after it, and taken apart again with the paint the model has', () => {
  const pieces: PieceIn[] = [
    { name: 'Piece 1', kind: 'piece', model: tri(10, 3), faces: [{ normal: [0, 0, -1], offset: -5, raised: false }] },
    { name: 'Dowel 1', kind: 'dowel', model: tri(0, 4), faces: [], axis: [0, 0, 1] },
  ];
  const j = joinPieces(pieces);
  assert.deepEqual(Array.from(j.model.faceGroup), [0, 0, 1, 1]);
  assert.deepEqual(j.names, ['Piece 1', 'Dowel 1']);
  assert.deepEqual(Array.from(j.model.mesh.triangles), [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6]);
  assert.deepEqual(Array.from(j.model.faceMaterial), [1, 2, 1, 2]);
  assert.deepEqual(Array.from(j.model.paint!.colour), [3, 0, 4, 0]);
  assert.deepEqual([...j.model.paint!.codes], [[1, 'C10'], [3, 'C0']]);
  assert.equal(j.info[1].kind, 'dowel');
  assert.deepEqual(j.info[1].axis, [0, 0, 1]);
  assert.deepEqual(partsIn(j.model.faceGroup), [0, 1]);
  // painted since: the second piece comes out with the paint as it is now
  const back = pieceOf(j.model, 1, { colour: [3, 0, 5, 6], codes: new Map([[2, 'X']]) });
  assert.deepEqual(Array.from(back.mesh.positions), Array.from(pieces[1].model.mesh.positions));
  assert.deepEqual(Array.from(back.mesh.triangles), [0, 1, 2, 1, 3, 2]);
  assert.deepEqual(Array.from(back.paint!.colour), [5, 6]);
  assert.deepEqual([...back.paint!.codes], [[0, 'X']]);
  near(back.uvs!, pieces[1].model.uvs!);
});

test('a free cut\'s angles and the way it faces go both ways, and an axis cut is told from its normal', () => {
  near(normalOfTurn([0, 0, 0]), [0, 0, 1]);
  near(normalOfTurn([0, 90, 0]), [1, 0, 0], 1e-12);
  near(normalOfTurn([-90, 0, 0]), [0, 1, 0], 1e-12);
  // a turn round Z alone leaves a level cut level
  near(normalOfTurn([0, 0, 40]), [0, 0, 1]);
  for (const t of [[30, 0, 0], [0, -45, 0], [20, 35, 0], [-120, 10, 0]]) near(normalOfTurn(turnOfNormal(normalOfTurn(t))), normalOfTurn(t), 1e-9);
  assert.deepEqual(turnOfNormal([1, 0, 0]), [0, 90, 0]);
  assert.deepEqual(turnOfNormal([0, 0, 1], 15), [0, 0, 15]);
  assert.equal(axisOf([0, 0, -2]), 'z');
  assert.equal(axisOf([0, 1, 0]), 'y');
  assert.equal(axisOf([0.1, 0, 1]), null);
  assert.equal(snapAngle(7.4), 5);
  assert.equal(snapAngle(182), 180);
  assert.equal(snapAngle(-182), 180);
});

test('a model cut before is cut again piece by piece: its pieces stay apart and keep the faces they were cut on', async () => {
  const m = await manifold();
  // two boxes side by side, touching (as a flat cut leaves them), each its own part
  const a = m.Manifold.cube([10, 10, 20]), b = m.Manifold.cube([10, 10, 20]).translate([10, 0, 0]);
  const ma = fromManifold(a), mb = fromManifold(b);
  a.delete(); b.delete();
  const na = ma.positions.length / 3;
  const positions = new Float32Array([...ma.positions, ...mb.positions]);
  const triangles = Uint32Array.from([...ma.triangles, ...Array.from(mb.triangles, (v) => v + na)]);
  const group = new Uint32Array(triangles.length / 3).fill(1, ma.triangles.length / 3);
  const cutter = await Cutter.of({ positions, triangles }, {
    solid: true,
    parts: { group, info: [{ name: 'Piece 1', kind: 'piece', faces: [{ normal: [1, 0, 0], offset: 10, raised: false }] }, { name: 'Piece 2', kind: 'piece', faces: [{ normal: [-1, 0, 0], offset: -10, raised: false }] }] },
  });
  try {
    const level: CutPlane = { normal: [0, 0, 1], point: [0, 0, 10], joint: { kind: 'flat' } };
    const r = cutter.cut({ cuts: [level], wall: 1.6 });
    assert.equal(r.pieces.length, 4, 'each box cut in two, not the two as one');
    for (const p of r.pieces) assert.ok(Math.abs(p.volume - 1000) < 1, `${p.name}: ${p.volume}`);
    assert.ok(r.pieces.every((p) => p.faces.length === 2), 'each keeps the side it was cut on before, and the new cut');
    assert.ok(Math.abs(cutter.volume - 4000) < 1);
  } finally { cutter.dispose(); }
});

test('a cut is a recipe step of version 5, its points relative to the box; older recipes still read', async () => {
  const rec = new RecipeRecorder(() => null);
  const positions = Float32Array.of(0, 0, 0, 100, 50, 20);
  rec.cut(positions, [{ dir: 'z', normal: [0, 0, 1], point: [50, 25, 15], joint: { kind: 'dowels', clearance: 0.2, count: 0, diameter: 5, depth: 6, magnetDiameter: 6, magnetHeight: 3, flip: false, printDowels: true, sites: [[1, 2]] } },
    { dir: 'free', normal: [0, 1, 0], point: [0, 0, 0], turn: [-90, 0, 0], joint: { kind: 'flat', clearance: 0.2, count: 0, diameter: 5, depth: 6, magnetDiameter: 6, magnetHeight: 3, flip: false, printDowels: true } }], 1.6);
  const recipe = makeRecipe('Cut', rec.steps, null);
  assert.equal(recipe.version, 5);
  assert.equal(RECIPE_VERSION, 5);
  const step = recipe.steps[0];
  assert.equal(step.kind, 'cut');
  if (step.kind !== 'cut') return;
  near(step.cuts[0].at, [0.5, 0.5, 0.75]);
  assert.equal(step.cuts[0].joint.sites, undefined, 'joints placed by hand are not kept');
  assert.equal(describeStep(step), 'Cut it with 2 planes (dowels and flat)');
  const read = parseRecipe(JSON.stringify(recipe));
  assert.deepEqual(read.steps, recipe.steps);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 5, steps: [{ kind: 'cut', cuts: [{ dir: 'w', normal: [0, 0, 1], at: [0, 0, 0], joint: {} }], wall: 1 }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 5, steps: [{ kind: 'cut', cuts: [{ dir: 'z', normal: [0, 0, 0], at: [0, 0, 0], joint: {} }], wall: 1 }] }), /Step 1/);
  assert.equal(parseRecipe({ format: 'model-painter-recipe', version: 4, steps: [{ kind: 'watertight' }] }).version, 4);
  // played back: the host cuts; without one, the step is listed as not done
  const got: unknown[] = [];
  const done = await replay(read, { paint: () => null, palette: () => {}, watertight: async () => true, cut: async (s) => { got.push(s); return true; } });
  assert.equal(done.done, 1);
  assert.equal(got.length, 1);
  const none = await replay(read, { paint: () => null, palette: () => {}, watertight: async () => true });
  assert.equal(none.skipped.length, 1);
});
