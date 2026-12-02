import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxCentre, measure, snapAxes, mm } from '../src/core/measure.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';

/** A 20 mm cube from (0, 0, 0), two triangles a face, facing out. */
function cube(): IndexedMesh {
  const C = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
  const Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  return { positions: Float32Array.from(C.flat()), triangles: Uint32Array.from(Q.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]])) };
}

test('snap: the centre planes a point is near, nearest first, not across the surface', () => {
  assert.deepEqual(boxCentre(cube()), [10, 10, 10]);
  assert.deepEqual(snapAxes([10.4, 3, 9.9], [10, 10, 10], 0.5), [2, 0]);
  assert.deepEqual(snapAxes([10.4, 10, 9.9], [10, 10, 10], 0.5, [0, 1, 0]), [2, 0], 'on a face looking along Y, the Y plane is not one to slide to');
  assert.deepEqual(snapAxes([12, 3, 0], [10, 10, 10], 0.5), []);
});

test('measure: straight and over the surface, round a corner of a box', () => {
  const mesh = cube();
  const T = mesh.triangles, P = mesh.positions;
  // a point of the front face (y = 0) near its right edge and one of the right face (x = 20), as weights of their triangles
  const face = (want: number[]) => Array.from({ length: T.length / 3 }, (_, f) => f).find((f) => want.every((v, k) => T[f * 3 + k] === v))!;
  const front = face([0, 1, 5]), right = face([1, 2, 6]);
  const at = (f: number, w: number[]) => [0, 1, 2].map((d) => P[T[f * 3] * 3 + d] * w[0] + P[T[f * 3 + 1] * 3 + d] * w[1] + P[T[f * 3 + 2] * 3 + d] * w[2]);
  const wa = [0.1, 0.5, 0.4], wb = [0.7, 0.2, 0.1];
  const a = at(front, wa), b = at(right, wb);
  assert.deepEqual(a.map((v) => Math.round(v * 1e6) / 1e6), [18, 0, 8]);
  assert.deepEqual(b.map((v) => Math.round(v * 1e6) / 1e6), [20, 6, 2]);
  const m = measure(mesh, front, wa, right, wb);
  assert.ok(Math.abs(m.straight - Math.hypot(2, 6, 6)) < 1e-5);
  // unrolled flat over the edge at x = 20: 2 + 6 across, 6 down
  assert.ok(m.surface !== null && Math.abs(m.surface - 10) < 1e-4, `${m.surface}`);
  assert.deepEqual(m.delta.map((v) => Math.round(v * 1e6) / 1e6), [2, 6, -6]);
  assert.equal(mm(3.14159), '3.14 mm');
  assert.equal(mm(31.4159), '31.4 mm');
});

test('measure: two close points on the two big triangles of one face are joined', () => {
  const mesh = cube();
  const T = mesh.triangles;
  const face = (want: number[]) => Array.from({ length: T.length / 3 }, (_, f) => f).find((f) => want.every((v, k) => T[f * 3 + k] === v))!;
  // the front face (y = 0) is triangles 0-1-5 and 0-5-4: (10, 0, 9.5) in the first and (9.5, 0, 10) in the second,
  // 0.7 mm apart across the diagonal, with the far corners 14 mm away
  const a = face([0, 1, 5]), b = face([0, 5, 4]);
  const m = measure(mesh, a, [0.5, 0.025, 0.475], b, [0.5, 0.475, 0.025]);
  assert.ok(Math.abs(m.straight - Math.SQRT1_2) < 1e-5);
  assert.ok(m.surface !== null && Math.abs(m.surface - m.straight) < 1e-4, `${m.surface} vs ${m.straight}`);
});

