import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manifold, fromManifold } from '../src/core/solid.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import type { IndexedMesh, V3 } from '../src/core/mesh.ts';
import { allowed, paintField, bayer } from '../src/core/paint-ops/field.ts';
import { symmetricField, symmetryTransforms } from '../src/core/paint-ops/symmetry.ts';
import { bandField, circleSdf, outlineSdf, pathSegments, rectSdf, SegmentIndex, shapeField, surfaceFrame, tipField, tubeField } from '../src/core/paint-ops/shapes.ts';
import { heightField, slopeField } from '../src/core/paint-ops/height.ts';
import { patternField } from '../src/core/paint-ops/pattern.ts';
import { closestPoint, facesNear, surfacePath } from '../src/core/paint-ops/geodesic.ts';
import { growColour, removeSpecks, smoothBorders } from '../src/core/paint-ops/cleanup.ts';
import { autoSegment, smartPart } from '../src/core/paint-ops/segment.ts';
import { applyColourChange, mergeColours, replaceColour, sortByCoverage, swapColours } from '../src/core/paint-ops/palette-ops.ts';
import { guardedFill, mirroredSeeds } from '../src/core/paint-ops/fill.ts';
import { paintLabelsGuarded } from '../src/core/paint-ops/labels.ts';
import type { RGB } from '../src/core/colour.ts';

/** A flat 40 mm square in z = 0, two triangles, facing up. */
const square = (): IndexedMesh => ({
  positions: Float32Array.from([-20, -20, 0, 20, -20, 0, 20, 20, 0, -20, 20, 0]),
  triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]),
});

async function cube(size = 20, refine = 1): Promise<IndexedMesh> {
  const { Manifold } = await manifold();
  let m = Manifold.cube([size, size, size], true);
  if (refine > 1) m = m.refine(refine);
  return fromManifold(m);
}

/** Area per colour, from the baked triangles. */
function areas(model: PaintModel, where?: (x: number, y: number, z: number) => boolean): Map<number, number> {
  const b = model.baked(), P = b.mesh.positions, T = b.mesh.triangles;
  const out = new Map<number, number>();
  for (let i = 0; i < T.length / 3; i++) {
    const p = [0, 1, 2].map((k) => [P[T[i * 3 + k] * 3], P[T[i * 3 + k] * 3 + 1], P[T[i * 3 + k] * 3 + 2]]);
    if (where && !where((p[0][0] + p[1][0] + p[2][0]) / 3, (p[0][1] + p[1][1] + p[2][1]) / 3, (p[0][2] + p[1][2] + p[2][2]) / 3)) continue;
    const u = p[1].map((x, d) => x - p[0][d]), v = p[2].map((x, d) => x - p[0][d]);
    out.set(b.faceMaterial[i], (out.get(b.faceMaterial[i]) ?? 0) + Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2);
  }
  return out;
}
const near = (got: number | undefined, want: number, tol: number, what: string) => assert.ok(Math.abs((got ?? 0) - want) <= tol, `${what}: ${got?.toFixed(2)} mm², want ${want.toFixed(2)} ± ${tol}`);

test('a round tip paints the disc the core brush does, and protected colours stay', () => {
  const a = new PaintModel(square()), b = new PaintModel(square());
  a.brush({ x: 3, y: -2, z: 0 }, 4, 2);
  paintField(b, tipField({ tip: 'round', centre: [3, -2, 0], radius: 4, colour: 2 }), { minEdge: 0.16 });
  near(areas(b).get(2), areas(a).get(2)!, 1, 'the same disc');
  // a band of colour 1 across, locked: the brush goes round it
  const m = new PaintModel(square());
  paintField(m, bandField([0, 0, 0], [0, 1, 0], 2, 1), { minEdge: 0.1 });
  near(areas(m).get(1), 80, 0.5, 'a band 2 mm wide');
  m.snapshot();
  paintField(m, tipField({ tip: 'round', centre: [0, 0, 0], radius: 5, colour: 3 }), { minEdge: 0.1, allow: allowed([1]) });
  near(areas(m).get(1), 80, 0.5, 'the locked band is untouched');
  near(areas(m).get(3), Math.PI * 25 - 20, 2, 'the disc less the band');
  assert.ok(m.undo());
  assert.equal(areas(m).get(3), undefined, 'one undo step');
});

test('square, soft and textured tips; "paint only on"', () => {
  const m = new PaintModel(square());
  paintField(m, tipField({ tip: 'square', centre: [0, 0, 0], radius: 3, colour: 2, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }), { minEdge: 0.1 });
  near(areas(m).get(2), 36, 0.3, 'a 6 mm square');
  const s = new PaintModel(square());
  paintField(s, tipField({ tip: 'soft', centre: [0, 0, 0], radius: 6, colour: 2, softness: 0.5, grain: 0.3 }), { minEdge: 0.15 });
  const soft = areas(s).get(2)!;
  assert.ok(soft > Math.PI * 9 + 5 && soft < Math.PI * 36 - 5, `the soft tip fades out: ${soft.toFixed(1)} mm² between ${(Math.PI * 9).toFixed(0)} and ${(Math.PI * 36).toFixed(0)}`);
  const t = new PaintModel(square());
  paintField(t, tipField({ tip: 'texture', centre: [0, 0, 0], radius: 6, colour: 2, grain: 0.3 }), { minEdge: 0.15 });
  assert.ok(areas(t).get(2)! < Math.PI * 36 * 0.9, 'the textured tip leaves gaps');
  // only on colour 2: a bigger dab over the square tip paints only what was colour 2
  paintField(m, tipField({ tip: 'round', centre: [0, 0, 0], radius: 10, colour: 4 }), { minEdge: 0.1, allow: allowed([], 2) });
  near(areas(m).get(4), 36, 0.3, 'only the colour-2 square');
  assert.equal(areas(m).get(2), undefined);
});

test('symmetry: mirrors and radial copies of a dab', () => {
  assert.equal(symmetryTransforms({ mirror: [true, true, false], radial: 1, axis: 2, centre: [0, 0, 0] }).length, 4);
  assert.equal(symmetryTransforms({ mirror: [true, false, false], radial: 6, axis: 2, centre: [0, 0, 0] }).length, 12);
  const m = new PaintModel(square());
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [0, 0, 0] });
  paintField(m, symmetricField(tipField({ tip: 'round', centre: [8, 3, 0], radius: 3, colour: 2 }), tf), { minEdge: 0.1 });
  near(areas(m).get(2), 2 * Math.PI * 9, 1.5, 'two discs');
  assert.equal(m.colourAt(0, [1, 0, 0]), 0);
  const r = new PaintModel(square());
  const four = symmetryTransforms({ mirror: [false, false, false], radial: 4, axis: 2, centre: [0, 0, 0] });
  paintField(r, symmetricField(tipField({ tip: 'round', centre: [10, 0, 0], radius: 2, colour: 3 }), four), { minEdge: 0.1 });
  near(areas(r).get(3), 4 * Math.PI * 4, 1.5, 'four discs round Z');
  // a centre picked off the middle: the copy lands mirrored about x = 5
  const c = new PaintModel(square());
  paintField(c, symmetricField(tipField({ tip: 'round', centre: [12, 0, 0], radius: 2, colour: 1 }), symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [5, 0, 0] })), { minEdge: 0.1 });
  const b = c.baked();
  let leftmost = Infinity;
  for (let i = 0; i < b.faceMaterial.length; i++) if (b.faceMaterial[i] === 1) for (let k = 0; k < 3; k++) leftmost = Math.min(leftmost, b.mesh.positions[b.mesh.triangles[i * 3 + k] * 3]);
  assert.ok(Math.abs(leftmost - -4) < 0.2, `the copy reaches x = −4: ${leftmost}`);
});

test('bands right round, height bands with a dithered edge, and slopes', async () => {
  const m = new PaintModel(await cube());
  paintField(m, bandField([0, 0, 0], [0, 0, 1], 4, 2), { minEdge: 0.2 });
  near(areas(m).get(2), 4 * 20 * 4, 2, 'a 4 mm band round the four sides');
  const h = new PaintModel(await cube());
  paintField(h, heightField({ base: -10, bands: [{ from: 15, colour: 1 }, { from: 18, colour: 3 }] }), { minEdge: 0.2 });
  near(areas(h).get(1), 4 * 20 * 3, 2, 'from 15 to 18 mm');
  near(areas(h).get(3), 400 + 4 * 20 * 2, 2, 'from 18 mm up, the top too');
  const d = new PaintModel(await cube());
  paintField(d, heightField({ base: -10, bands: [{ from: 10, colour: 1 }], soft: 4, grain: 0.5 }), { minEdge: 0.25 });
  near(areas(d).get(1), 400 + 4 * 20 * 10, 15, 'a dithered edge keeps the share');
  // the edge band mixes both: some of colour 1 below 10 mm, some of the base above
  const s = new PaintModel(await cube());
  paintField(s, slopeField({ colour: 2, angle: 10 }));
  near(areas(s).get(2), 400, 1e-3, 'only the top faces up');
  paintField(s, slopeField({ colour: 4, angle: 10, down: true }));
  near(areas(s).get(4), 400, 1e-3, 'the bottom faces down');
  assert.ok(bayer(0.1, 0.1, 0, 0, 0, 1, 1) > 0 && bayer(0.1, 0.1, 0, 0, 0, 1, 1) < 1);
});

test('shapes on the surface: circle, rectangle, outline', async () => {
  const m = new PaintModel(await cube());
  const frame = surfaceFrame([0, 0, 10], [0, 0, 1], [1, 0, 0]);
  paintField(m, shapeField(frame, circleSdf(5), 5, 2, 2), { minEdge: 0.1 });
  near(areas(m).get(2), Math.PI * 25, 1, 'a circle on the top');
  const r = new PaintModel(await cube());
  paintField(r, shapeField(surfaceFrame([0, 0, 10], [0, 0, 1], [1, 0, 0], 30), rectSdf(6, 4), 4, 2, 3), { minEdge: 0.1 });
  near(areas(r).get(3), 24, 0.3, 'a turned rectangle');
  const o = new PaintModel(await cube());
  paintField(o, shapeField(frame, outlineSdf(circleSdf(5), 1), 6, 2, 1), { minEdge: 0.08 });
  near(areas(o).get(1), Math.PI * (5.5 ** 2 - 4.5 ** 2), 1, 'a ring');
});

test('a line along the surface between two points', async () => {
  const model = new PaintModel(await cube(20, 4));
  const a = closestPoint(model, [-5, 0, 10])!, b = closestPoint(model, [10, 0, -5])!;
  assert.ok(a.dist < 1e-4 && b.dist < 1e-4);
  const path = surfacePath(model, a, b)!;
  assert.ok(path, 'a path');
  let len = 0;
  for (let i = 3; i < path.length; i += 3) len += Math.hypot(path[i] - path[i - 3], path[i + 1] - path[i - 2], path[i + 2] - path[i - 1]);
  assert.ok(len >= 30 - 1e-3 && len < 31.5, `over the edge: ${len.toFixed(2)} mm, the shortest way is 30`);
  const index = new SegmentIndex(pathSegments(path));
  const faces = facesNear(model, [a.face, b.face], 1, (x, y, z, within) => index.nearest(x, y, z, within).dist);
  paintField(model, tubeField(index, 2, 2), { faces, minEdge: 0.1 });
  near(areas(model).get(2), 30 * 2, 3, 'a 2 mm line 30 mm long');
});

test('pattern fills: checks, stripes, cells, in the colours given', () => {
  const m = new PaintModel(square());
  paintField(m, patternField({ kind: 'checker', colours: [1, 2], scale: 10 }), { minEdge: 0.2 });
  near(areas(m).get(1), 800, 1, 'half each');
  near(areas(m).get(2), 800, 1, 'half each');
  const s = new PaintModel(square());
  paintField(s, patternField({ kind: 'stripes', colours: [1, 2, 3], scale: 8, angle: 90 }), { minEdge: 0.2 });
  for (const c of [1, 2, 3]) near(areas(s).get(c), 1600 / 3, 25, `a third in colour ${c}`);
  const v = new PaintModel(square());
  paintField(v, patternField({ kind: 'cells', colours: [1, 2, 3, 4], scale: 6 }), { minEdge: 0.2 });
  assert.ok([1, 2, 3, 4].every((c) => (areas(v).get(c) ?? 0) > 50), 'cells in every colour');
  // a locked band keeps its colour under the pattern
  const h = new PaintModel(square());
  paintField(h, bandField([0, 0, 0], [1, 0, 0], 4, 5), { minEdge: 0.2 });
  paintField(h, patternField({ kind: 'hexagons', colours: [1, 2, 3], scale: 6 }), { minEdge: 0.2, allow: allowed([5]) });
  near(areas(h).get(5), 160, 1.5, 'the locked band');
  assert.ok([1, 2, 3].every((c) => (areas(h).get(c) ?? 0) > 100), 'hexagons in three colours round it');
});

test('grow, shrink, remove specks and smooth borders', () => {
  const m = new PaintModel(square());
  paintField(m, tipField({ tip: 'round', centre: [0, 0, 0], radius: 4, colour: 2 }), { minEdge: 0.08 });
  m.snapshot();
  growColour(m, 2, 1);
  near(areas(m).get(2), Math.PI * 25, 1.2, 'grown by 1 mm');
  growColour(m, 2, -2);
  near(areas(m).get(2), Math.PI * 9, 1.2, 'then shrunk by 2 mm');
  // a speck
  const s = new PaintModel(square());
  paintField(s, tipField({ tip: 'round', centre: [5, 5, 0], radius: 0.5, colour: 3 }), { minEdge: 0.05 });
  paintField(s, tipField({ tip: 'round', centre: [-8, -8, 0], radius: 3, colour: 3 }), { minEdge: 0.1 });
  removeSpecks(s, 2);
  near(areas(s).get(3), Math.PI * 9, 0.6, 'the speck is gone, the big dot stays');
  // a thin tooth on a square: smoothing takes most of it off
  const t = new PaintModel(square());
  paintField(t, shapeField(surfaceFrame([0, 0, 0], [0, 0, 1], [1, 0, 0]), rectSdf(16, 16), 12, 1, 2), { minEdge: 0.1 });
  paintField(t, shapeField(surfaceFrame([0, 9, 0], [0, 0, 1], [1, 0, 0]), rectSdf(0.4, 2.4), 2, 1, 2), { minEdge: 0.05 });
  const tooth = (x: number, y: number) => y > 8.2 && Math.abs(x) < 1;
  const before = areas(t, tooth).get(2)!, square0 = areas(t).get(2)!;
  smoothBorders(t, 1);
  const after = areas(t, tooth).get(2) ?? 0;
  assert.ok(before > 0.6 && after < before * 0.3, `the tooth mostly goes: ${before.toFixed(2)} → ${after.toFixed(2)} mm²`);
  near(areas(t).get(2), square0, 4, 'the square itself stays (its corners a little rounder)');
});

test('auto-segment at creases and a smart part', async () => {
  const { Manifold } = await manifold();
  // a small box sat on a big one: an inward fold all round where they meet
  const solid = Manifold.cube([30, 30, 10], true).add(Manifold.cube([8, 8, 8], true).translate([0, 0, 9]));
  const model = new PaintModel(fromManifold(solid.refine(3)));
  const { labels, count } = autoSegment(model, { angle: 30 });
  assert.ok(count >= 2, `parts: ${count}`);
  const topFace = closestPoint(model, [0, 0, 13])!.face, baseFace = closestPoint(model, [-12, -12, 5])!.face;
  assert.notEqual(labels[topFace], labels[baseFace], 'the small box is its own part');
  const part = smartPart(model, topFace);
  const first = part.choices[0];
  assert.ok(Math.abs(first.area - (64 + 4 * 8 * 8)) < 1, `the smart part is the small box's top and sides: ${first.area.toFixed(1)} mm²`);
  // filling inside the selection only
  const inside = new Set(part.order.subarray(0, first.count));
  model.snapshot();
  const n = guardedFill(model, [{ face: baseFace, weights: [1 / 3, 1 / 3, 1 / 3] }], 2, { mode: 'part' }, { faces: inside });
  assert.ok(n > 0);
  near(areas(model).get(2), 64 + 4 * 64, 1, 'the whole-part fill stays in the selection');
});

test('fills with symmetry, protection and a selection', async () => {
  const model = new PaintModel(await cube(20, 2));
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [0, 0, 0] });
  const hit = closestPoint(model, [10, 0, 0])!;
  const seeds = [{ face: hit.face, weights: hit.weights }, ...mirroredSeeds(model, hit.point, [1, 0, 0], tf)];
  assert.equal(seeds.length, 2, 'the click on +X lands on −X too');
  model.snapshot();
  guardedFill(model, seeds, 2, { mode: 'flat', angle: 10 });
  near(areas(model).get(2), 800, 1e-3, 'both side faces');
  // a locked colour is not filled
  model.snapshot();
  assert.equal(guardedFill(model, seeds, 3, { mode: 'colour' }, { allow: allowed([2]) }), 0);
  // inside a selection only: the stand-in colour goes back outside it
  const top = closestPoint(model, [0, 0, 10])!;
  const keep = new Set<number>();
  for (let f = 0; f < model.count; f++) if (model.centroids[f * 3 + 2] > 9 && model.centroids[f * 3] > 0) keep.add(f);
  model.snapshot();
  guardedFill(model, [{ face: top.face, weights: top.weights }], 3, { mode: 'colour' }, { faces: keep });
  near(areas(model).get(3), 200, 1e-3, 'half the top');
  assert.ok([...model.materialsUsed()].every((c) => c < 16), 'no stand-in colour left');
});

test('a stamp mirrored, with protected colours', () => {
  const model = new PaintModel(square());
  // looking down, 10 px per mm, the square's middle at pixel (200, 200)
  const W = 400, H = 400, ids = new Int32Array(W * H).fill(-1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const wx = (x - 200) / 10, wy = (200 - y) / 10; if (Math.abs(wx) <= 20 && Math.abs(wy) <= 20) ids[y * W + x] = wx >= wy ? 0 : 1; }
  const labels = new Int16Array(W * H).fill(-1);
  for (let y = 150; y < 200; y++) for (let x = 250; x < 300; x++) labels[y * W + x] = 2; // x 5..10, y 0..5 mm
  const view = { project: (x: number, y: number): [number, number] => [200 + x * 10, 200 - y * 10], ids, eye: [0, 0, 100] as V3 };
  const tf = symmetryTransforms({ mirror: [true, false, false], radial: 1, axis: 2, centre: [0, 0, 0] });
  paintLabelsGuarded(model, { labels, width: W, height: H }, view, [0, 1], { transforms: tf });
  near(areas(model).get(2), 50, 1, 'the stamp and its mirror image');
  // the mirror image is at x −10..−5, y 0..5: (−7, 2) is on triangle 1 (above the diagonal)
  const w = [18 / 40, 13 / 40, 9 / 40]; // triangle 1's corners are (−20, −20), (20, 20), (−20, 20)
  assert.equal(model.colourAt(1, w), 2, 'the mirrored copy is painted');
});

test('replace, swap, merge and sort colours, undone with the palette', () => {
  const model = new PaintModel(square());
  const palette: RGB[] = [[255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 0, 255]];
  model.usePalette(palette, ['', 'Black', '', '']);
  paintField(model, bandField([0, 0, 0], [0, 1, 0], 10, 2));
  paintField(model, bandField([0, 15, 0], [0, 1, 0], 4, 3));
  applyColourChange(model, replaceColour(model.palette, 2, 1));
  near(areas(model).get(1), 400, 0.1, 'red is black now');
  applyColourChange(model, swapColours(model.palette, 1, 3));
  near(areas(model).get(3), 400, 0.1, 'swapped');
  applyColourChange(model, mergeColours(model.palette, 1, 0));
  assert.equal(model.palette.colours.length, 3);
  near(areas(model).get(2), 400, 0.1, 'blue moved down one');
  const sorted = sortByCoverage(model.palette, model.colourAreas(3));
  assert.deepEqual(sorted.map, [0, 2, 1], 'the colour covering most comes first after colour 1');
  applyColourChange(model, sorted);
  assert.deepEqual(model.palette.colours[1], [0, 0, 255]);
  for (let i = 0; i < 4; i++) assert.ok(model.undo());
  assert.equal(model.palette.colours.length, 4, 'undo brings the palette back');
  near(areas(model).get(2), 400, 0.1, 'and the paint');
});
