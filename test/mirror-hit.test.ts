import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, fromManifold } from '../src/core/solid.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import { applyDir, symmetryTransforms } from '../src/core/paint-ops/symmetry.ts';
import { meshBox, middlePlane, mirroredHit, nearestSurface, otherSides, planeMap, symmetricDab } from '../src/core/paint-ops/mirror-hit.ts';
import { guardedFill, mirroredSeeds } from '../src/core/paint-ops/fill.ts';

/** A box from `lo` to `hi`, its sides cut into triangles about `step` mm across. */
async function box(lo: number[], hi: number[], refine = 8): Promise<IndexedMesh> {
  const { Manifold } = await manifold();
  const size = hi.map((v, d) => v - lo[d]) as [number, number, number];
  return fromManifold(Manifold.cube(size, false).translate(lo as [number, number, number]).refine(refine));
}

/** Two boxes side by side, apart, as one model. */
async function twoBoxes(a: [number[], number[]], b: [number[], number[]], refine = 8): Promise<IndexedMesh> {
  const { Manifold } = await manifold();
  const one = (lo: number[], hi: number[]) => Manifold.cube(hi.map((v, d) => v - lo[d]) as [number, number, number], false).translate(lo as [number, number, number]);
  return fromManifold(Manifold.union(one(...a), one(...b)).refine(refine));
}

/** The painted area (not colour 1) on each side of x = `at`. */
function sides(model: PaintModel, at = 0): { left: number; right: number } {
  const b = model.baked(), P = b.mesh.positions, T = b.mesh.triangles;
  let left = 0, right = 0;
  for (let i = 0; i < T.length / 3; i++) {
    if (b.faceMaterial[i] === 0) continue;
    const p = [0, 1, 2].map((k) => [P[T[i * 3 + k] * 3], P[T[i * 3 + k] * 3 + 1], P[T[i * 3 + k] * 3 + 2]]);
    const u = p[1].map((x, d) => x - p[0][d]), v = p[2].map((x, d) => x - p[0][d]);
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    if ((p[0][0] + p[1][0] + p[2][0]) / 3 < at) left += area; else right += area;
  }
  return { left, right };
}

/** The point of the surface nearest `p`, as a click would give it. */
const at = (m: PaintModel, p: number[]) => { const h = nearestSurface(m, p, null, 50)!; return { point: h.point, face: h.face }; };

test('the mirrored point of a symmetric model is its mirror image on the surface', async () => {
  const m = new PaintModel(await box([-10, -10, 0], [10, 10, 20]));
  const plane = middlePlane(meshBox(m.mesh), 0);
  assert.equal(plane.at, 0);
  const front = at(m, [6, -12, 8]);
  const hit = mirroredHit(m, plane, front.point, [0, -1, 0], 1)!;
  assert.ok(hit, 'a point on the other side');
  assert.deepEqual(hit.point.map((v) => Math.round(v * 1000) / 1000), [-6, -10, 8]);
  assert.ok(hit.dist < 1e-4, `on the surface: ${hit.dist}`);
  const n = m.faceNormals;
  assert.ok(n[hit.face * 3 + 1] < -0.99, 'on the front, facing the way the front does');
  // the mirrored surface is found facing the mirrored way: across Y the front's point lands on the back
  const back = mirroredHit(m, middlePlane(meshBox(m.mesh), 1), front.point, [0, -1, 0], 1)!;
  assert.ok(Math.abs(back.point[1] - 10) < 1e-4 && n[back.face * 3 + 1] > 0.99, `the back: ${back.point}`);
});

test('a dab with symmetry paints the same on both sides, in one undo step', async () => {
  const m = new PaintModel(await box([-10, -10, 0], [10, 10, 20]));
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [0, 0, 10] });
  const facing: [number, number, number] = [0, 1, 0]; // looking at the front, from in front
  m.snapshot();
  const painted = symmetricDab(m, at(m, [5, -11, 9]), tf, 1, (p, map) => {
    const f = map ? applyDir(map, ...facing) as [number, number, number] : facing;
    m.brush({ x: p[0], y: p[1], z: p[2] }, 3, 2, { facing: f });
  });
  assert.equal(painted, 2, 'both sides');
  const s = sides(m);
  assert.ok(s.right > Math.PI * 9 * 0.95 && Math.abs(s.left - s.right) < 0.05, `the same area each side: ${s.left.toFixed(3)}, ${s.right.toFixed(3)} mm²`);
  // point by point over the front: the colour at each point is the colour at its mirror image
  let differ = 0, on = 0;
  const colour = (x: number, z: number) => { const h = nearestSurface(m, [x, -10, z], [0, -1, 0], 0.01)!; return m.colourAt(h.face, h.weights); };
  for (let x = 0.25; x < 10; x += 0.5) for (let z = 0.25; z < 20; z += 0.5) {
    const a = colour(x, z), b = colour(-x, z);
    if (a !== b) differ++;
    if (a === 2) on++;
  }
  assert.ok(on > 20 && differ <= 2, `mirror images match: ${on} points painted, ${differ} differ (at the dab's edge)`);
  assert.ok(m.undo());
  assert.deepEqual(sides(m), { left: 0, right: 0 }, 'one undo takes both off');
});

test('where the model has no surface at the mirrored point, nothing is painted there', async () => {
  // a tall box on the left, a short one on the right, apart: the mirror through x = 0
  const mesh = await twoBoxes([[-16, -5, 0], [-6, 5, 30]], [[6, -5, 0], [16, 5, 10]]);
  const m = new PaintModel(mesh);
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [0, 0, 0] });
  // high on the tall box's front: the short box has nothing there
  const high = at(m, [-11, -6, 25]);
  assert.deepEqual(otherSides(m, tf, high.point, [0, -1, 0], 2), [], 'no other side');
  m.snapshot();
  const n = symmetricDab(m, high, tf, 2, (p) => m.brush({ x: p[0], y: p[1], z: p[2] }, 2, 3));
  assert.equal(n, 1);
  const s = sides(m);
  assert.ok(s.left > 10 && s.right === 0, `only the side painted on: ${JSON.stringify(s)}`);
  // low down both boxes have a front: both sides
  const low = at(m, [-11, -6, 5]);
  assert.equal(otherSides(m, tf, low.point, [0, -1, 0], 2).length, 1);
  // a tolerance that is too small for a model a little out of true finds nothing; enough finds it
  const off = new PaintModel(await twoBoxes([[-16, -5, 0], [-6, 5, 10]], [[6, -5.6, 0], [16, 5, 10]]));
  const front = at(off, [-11, -6, 5]);
  assert.equal(otherSides(off, tf, front.point, [0, -1, 0], 0.2).length, 0, 'within 0.2 mm: none');
  const found = otherSides(off, tf, front.point, [0, -1, 0], 1);
  assert.ok(found.length === 1 && Math.abs(found[0].hit.point[1] + 5.6) < 1e-4, `within 1 mm: the front 0.6 mm nearer: ${found[0]?.hit.point}`);
});

test('the plane moved off the middle: the mirrored point moves with it', async () => {
  const m = new PaintModel(await box([-10, -10, 0], [10, 10, 20]));
  const plane = middlePlane(meshBox(m.mesh), 0, 2);
  assert.equal(plane.at, 2);
  const p = at(m, [8, -11, 5]);
  const hit = mirroredHit(m, plane, p.point, [0, -1, 0], 1)!;
  assert.ok(Math.abs(hit.point[0] - -4) < 1e-4, `8 mirrored across x = 2 is -4: ${hit.point}`);
  // the same as a map: the symmetry's mirror through a centre at x = 2
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [2, 0, 10] });
  assert.deepEqual(tf[1], planeMap(plane));
  // moved so far that the image falls off the model: nothing
  assert.equal(mirroredHit(m, middlePlane(meshBox(m.mesh), 0, -12), p.point, [0, -1, 0], 1), null, 'mirrored across x = -12, 8 lands at -32');
});

test('a fill with symmetry starts on both sides, in each mode', async () => {
  const m = new PaintModel(await box([-10, -10, 0], [10, 10, 20], 4));
  // the front left and right of the middle painted colour 2, as two areas apart
  m.brush({ x: -5, y: -10, z: 10 }, 3, 1);
  m.brush({ x: 5, y: -10, z: 10 }, 3, 1);
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [0, 0, 10] });
  for (const mode of ['colour', 'crease', 'flat'] as const) {
    m.snapshot();
    const click = at(m, [-5, -11, 10]);
    const w = nearestSurface(m, click.point, null, 1)!.weights;
    const seeds = [{ face: click.face, weights: w }, ...mirroredSeeds(m, click.point, [0, -1, 0], tf, 1)];
    assert.equal(seeds.length, 2, `${mode}: a seed each side`);
    guardedFill(m, seeds, 3, { mode, angle: 40 });
    const right = nearestSurface(m, [5, -10, 10], null, 1)!, left = nearestSurface(m, [-5, -10, 10], null, 1)!;
    assert.equal(m.colourAt(left.face, left.weights), 3, `${mode}: the left area`);
    assert.equal(m.colourAt(right.face, right.weights), 3, `${mode}: and the right one`);
    assert.ok(m.undo());
    assert.equal(m.colourAt(right.face, right.weights), 1, `${mode}: one undo`);
  }
  m.snapshot();
  const click = at(m, [-5, -11, 10]);
  const seeds = [{ face: click.face, weights: [1 / 3, 1 / 3, 1 / 3] }, ...mirroredSeeds(m, click.point, [0, -1, 0], tf, 1)];
  guardedFill(m, seeds, 2, { mode: 'part', angle: 40 });
  assert.ok([...m.faceMaterial].every((c) => c === 2) && m.codes.size === 0, 'part: the whole box');
});
