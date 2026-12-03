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


// ---------- snapping, wall thickness and the angle between faces ----------
import { faceAngle, faceNormal, nearestCorner, pointOn, wallAt } from '../src/core/measure.ts';
import { TriangleIndex } from '../src/core/bvh.ts';

/** A closed box from `lo` to `hi`, two triangles a side; `inward` turns every triangle round (the inside of a hollow). */
function box(lo: number[], hi: number[], inward = false, offset = 0): IndexedMesh {
  const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
  const C = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const tris = Q.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]]).map((v) => v + offset);
  if (inward) for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];
  return { positions: Float32Array.from(C.flat()), triangles: Uint32Array.from(tris) };
}
/** A hollow box: 40 mm outside, walls `wall` mm thick, the inside facing into the hollow. */
function hollow(wall: number): IndexedMesh {
  const outer = box([0, 0, 0], [40, 40, 40]), inner = box([wall, wall, wall], [40 - wall, 40 - wall, 40 - wall], true, 8);
  return { positions: Float32Array.from([...outer.positions, ...inner.positions]), triangles: Uint32Array.from([...outer.triangles, ...inner.triangles]) };
}
const faceWhere = (mesh: IndexedMesh, test: (n: number[], c: number[]) => boolean) => {
  for (let f = 0; f < mesh.triangles.length / 3; f++) if (test(faceNormal(mesh, f), pointOn(mesh, f, [1 / 3, 1 / 3, 1 / 3]))) return f;
  return -1;
};

test('snap: the corner nearest the point, within the tolerance', () => {
  const mesh = cube();
  const all = Array.from({ length: mesh.triangles.length / 3 }, (_, f) => f);
  const s = nearestCorner(mesh, all, [19.6, 0.1, 19.7], 1);
  assert.ok(s, 'snaps to the corner 0.5 mm away');
  assert.deepEqual(s.at, [20, 0, 20]);
  assert.deepEqual(pointOn(mesh, s.face, s.weights), [20, 0, 20], 'the weights put it on that corner');
  assert.ok(Math.abs(s.distance - Math.hypot(0.4, 0.1, 0.3)) < 1e-6);
  assert.equal(nearestCorner(mesh, all, [10, 0, 10], 1), null, 'the middle of a face is not near a corner');
  assert.equal(nearestCorner(mesh, [], [20, 0, 20], 1), null, 'no triangles near: nothing to snap to');
  // measured another way (as the view does, on the screen): here along X only, and the corners at z 20 left out
  const along = (x: number, _y: number, z: number) => (z === 20 ? Infinity : Math.abs(x - 19));
  const t = nearestCorner(mesh, all, [19, 0, 19], 1.5, along);
  assert.ok(t && t.at[0] === 20 && t.at[2] !== 20 && Math.abs(t.distance - 1) < 1e-9, 'the distance given decides, and Infinity leaves a corner out');
});

test('wall thickness: straight in from a point to the other side of the wall', () => {
  const mesh = hollow(3);
  const index = new TriangleIndex(mesh);
  // the outer front face (y = 0, facing −Y): 3 mm in to the hollow's front wall
  const front = faceWhere(mesh, (n, c) => n[1] < -0.9 && c[1] < 1);
  const w = wallAt(mesh, index, front, [20, 0, 20]);
  assert.ok(w && Math.abs(w.thickness - 3) < 1e-4, `${w?.thickness}`);
  assert.ok(w.leaves, 'the ray leaves the solid through the hollow\'s wall');
  assert.deepEqual(w.exit.map((v) => Math.round(v * 1e4) / 1e4), [20, 3, 20]);
  // from inside the hollow: its floor (z = 3, facing up into the hollow) is 3 mm thick down to the bottom
  const floor = faceWhere(mesh, (n, c) => n[2] > 0.9 && Math.abs(c[2] - 3) < 1e-3);
  const f = wallAt(mesh, index, floor, [20, 20, 3]);
  assert.ok(f && Math.abs(f.thickness - 3) < 1e-4, `${f?.thickness}`);
  // a solid box: right through it
  const solid = box([0, 0, 0], [10, 20, 30]);
  const top = faceWhere(solid, (n) => n[2] > 0.9);
  const t = wallAt(solid, new TriangleIndex(solid), top, [5, 10, 30]);
  assert.ok(t && Math.abs(t.thickness - 30) < 1e-4 && t.leaves);
  // at a corner of the triangle (where it meets its neighbours) the neighbours aren't taken for the far side
  const c = wallAt(solid, new TriangleIndex(solid), top, pointOn(solid, top, [1, 0, 0]));
  assert.ok(c && Math.abs(c.thickness - 30) < 1e-3, `${c?.thickness}`);
});

test('wall thickness: an open surface has no far side', () => {
  // one square sheet
  const sheet: IndexedMesh = { positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]), triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]) };
  assert.equal(wallAt(sheet, new TriangleIndex(sheet), 0, [6, 3, 0]), null);
});

test('the angle between two faces', () => {
  const mesh = cube();
  const top = faceWhere(mesh, (n) => n[2] > 0.9), side = faceWhere(mesh, (n) => n[0] > 0.9), bottom = faceWhere(mesh, (n) => n[2] < -0.9);
  assert.ok(Math.abs(faceAngle(mesh, top, side) - 90) < 1e-4);
  assert.ok(Math.abs(faceAngle(mesh, top, bottom) - 180) < 1e-4);
  assert.ok(Math.abs(faceAngle(mesh, 0, 1) - 0) < 1e-3, 'two triangles of one face lie flat to each other');
  // a 30° slope against the floor
  const ramp: IndexedMesh = { positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 0, 0, 10, 10 * Math.cos(Math.PI / 6), 10 * Math.sin(Math.PI / 6)]), triangles: Uint32Array.from([0, 1, 2, 3, 4, 5]) };
  assert.ok(Math.abs(faceAngle(ramp, 0, 1) - 30) < 1e-4, `${faceAngle(ramp, 0, 1)}`);
});
