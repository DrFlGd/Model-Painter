import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipField, extentAlong, keptFaces, keptInterval, sectionPlane, side } from '../src/core/section.ts';
import { KEEP, paintField } from '../src/core/paint-ops/field.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';

/** A flat strip along X from 0 to 20, 2 mm wide, in two big triangles. */
const strip = (): IndexedMesh => ({ positions: Float32Array.from([0, 0, 0, 20, 0, 0, 20, 2, 0, 0, 2, 0]), triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]) });

test('section: the plane keeps the side its normal points to', () => {
  const above = sectionPlane(0, 5, 1), below = sectionPlane(0, 5, -1);
  assert.ok(side(above, 6, 0, 0) > 0 && side(above, 4, 0, 0) < 0);
  assert.ok(side(below, 4, 0, 0) > 0 && side(below, 6, 0, 0) < 0);
  assert.equal(side(sectionPlane(2, -3, 1), 0, 0, -3), 0, 'on the plane counts as kept');
});

test('section: the part of a ray on the kept side', () => {
  const h = sectionPlane(1, 10, 1); // keeps y ≥ 10
  // from y = 0 towards +Y: kept from t = 10 on
  assert.deepEqual(keptInterval(h, [0, 0, 0], [0, 1, 0]), [10, Infinity]);
  // from y = 20 towards −Y: kept until t = 10
  assert.deepEqual(keptInterval(h, [0, 20, 0], [0, -1, 0], 0, 50), [0, 10]);
  // along the plane: all of it on the kept side, or none
  assert.deepEqual(keptInterval(h, [0, 12, 0], [1, 0, 0], 0, 5), [0, 5]);
  assert.equal(keptInterval(h, [0, 8, 0], [1, 0, 0]), null);
  // the kept part is behind where the ray stops
  assert.equal(keptInterval(h, [0, 0, 0], [0, 1, 0], 0, 5), null);
  // a slanted ray: t scales with how steeply it meets the plane
  const k = keptInterval(h, [0, 0, 0], [Math.SQRT1_2, Math.SQRT1_2, 0])!;
  assert.ok(Math.abs(k[0] - 10 * Math.SQRT2) < 1e-9 && k[1] === Infinity);
});

test('section: the triangles that show on the kept side', () => {
  const m = strip();
  assert.deepEqual([...keptFaces(m, sectionPlane(0, 5, 1))], [1, 1], 'both cross x = 5');
  assert.deepEqual([...keptFaces(m, sectionPlane(0, 25, 1))], [0, 0], 'nothing beyond the strip\'s end');
  assert.deepEqual([...keptFaces(m, sectionPlane(1, 1.5, -1))], [1, 1]);
  assert.deepEqual([...keptFaces(m, sectionPlane(0, 0, -1))], [1, 1], 'touching the plane at a corner is enough');
  assert.deepEqual(extentAlong(m.positions, 0), [0, 20]);
  assert.deepEqual(extentAlong(m.positions, 1), [0, 2]);
  assert.deepEqual(extentAlong(new Float32Array(0), 2), [0, 0]);
});

test('section: a field clipped by the plane paints only the kept side, split along the plane', () => {
  const model = new PaintModel(strip());
  const h = sectionPlane(0, 8, -1); // keeps x ≤ 8
  const all = { at: () => 1, ball: () => 1 };
  const field = clipField(all, h);
  assert.equal(field.at(9, 0, 0, 0, 0, 1), KEEP);
  assert.equal(field.at(7, 0, 0, 0, 0, 1), 1);
  assert.equal(field.ball!(4, 0, 0, 1, 0, 0, 1), 1, 'a ball wholly on the kept side takes the field\'s colour');
  assert.equal(field.ball!(12, 0, 0, 1, 0, 0, 1), KEEP, 'one wholly cut away is left alone');
  assert.equal(field.ball!(8.5, 0, 0, 1, 0, 0, 1), undefined, 'one the plane runs through is split');
  assert.equal(clipField({ at: () => KEEP, ball: () => KEEP }, h).ball!(8, 0, 0, 1, 0, 0, 1), KEEP, 'nothing to paint stays nothing, plane or not');
  model.snapshot();
  const changed = paintField(model, field, { minEdge: 0.25 });
  assert.equal(changed, 2);
  // the painted area: the strip up to x = 8 (16 mm²), to within the pieces split at the plane
  const area = model.colourAreas()[1];
  assert.ok(Math.abs(area - 16) < 0.6, `${area} mm² painted`);
});
