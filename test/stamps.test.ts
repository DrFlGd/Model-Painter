import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PaintModel } from '../src/core/paint-model.ts';
import { surfaceMap, MapLocator, surfaceDistance, type Vec3 } from '../src/core/surface-map.ts';
import { StampStack, makeStamp, movedStamp, carryStamps, mirrorStamps, fromFaceLocal, fillContours, borderContours, withBorder, stampPlace, readStamp, type StampLayer } from '../src/core/stamps.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import type { LabelImage } from '../src/core/paint-model.ts';
import { area as contourArea } from '../src/vendor/contour.ts';

/** A tube along Z: radius `r`, from z = 0 to `h`, `n` sides round and `m` rings, open at the ends, facing out. */
function cylinder(r = 20, h = 60, n = 160, m = 60): IndexedMesh {
  const pos: number[] = [], tri: number[] = [];
  for (let j = 0; j <= m; j++) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pos.push(r * Math.cos(a), r * Math.sin(a), (h * j) / m); }
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const a = j * n + i, b = j * n + ((i + 1) % n), c = (j + 1) * n + ((i + 1) % n), d = (j + 1) * n + i;
    tri.push(a, b, c, a, c, d);
  }
  return { positions: Float32Array.from(pos), triangles: Uint32Array.from(tri) };
}

/** A sphere of radius `r` (latitude rings), facing out. */
function sphere(r = 30, n = 120, m = 80): IndexedMesh {
  const pos: number[] = [0, 0, r], tri: number[] = [];
  for (let j = 1; j < m; j++) {
    const t = (j / m) * Math.PI;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pos.push(r * Math.sin(t) * Math.cos(a), r * Math.sin(t) * Math.sin(a), r * Math.cos(t)); }
  }
  pos.push(0, 0, -r);
  const ring = (j: number, i: number) => 1 + (j - 1) * n + (i % n);
  for (let i = 0; i < n; i++) tri.push(0, ring(1, i), ring(1, i + 1));
  for (let j = 1; j < m - 1; j++) for (let i = 0; i < n; i++) tri.push(ring(j, i), ring(j + 1, i), ring(j + 1, i + 1), ring(j, i), ring(j + 1, i + 1), ring(j, i + 1));
  const last = pos.length / 3 - 1;
  for (let i = 0; i < n; i++) tri.push(last, ring(m - 1, i + 1), ring(m - 1, i));
  return { positions: Float32Array.from(pos), triangles: Uint32Array.from(tri) };
}

/** A flat square from −s to s in z = 0, `n` × `n` cells, facing up. */
function plate(s = 30, n = 30): IndexedMesh {
  const pos: number[] = [], tri: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(-s + (2 * s * i) / n, -s + (2 * s * j) / n, 0);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; tri.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
  return { positions: Float32Array.from(pos), triangles: Uint32Array.from(tri) };
}

/** The triangle nearest a point, and the point's weights on it (projected onto its plane). */
function nearest(mesh: IndexedMesh, p: Vec3): { face: number; weights: [number, number, number] } {
  const P = mesh.positions, T = mesh.triangles;
  let best = 0, bd = Infinity;
  for (let f = 0; f < T.length / 3; f++) {
    let d = 0;
    for (let k = 0; k < 3; k++) { const v = T[f * 3 + k] * 3; d += Math.hypot(P[v] - p[0], P[v + 1] - p[1], P[v + 2] - p[2]); }
    if (d < bd) { bd = d; best = f; }
  }
  return { face: best, weights: [1 / 3, 1 / 3, 1 / 3] };
}

/** The length over the surface of a side of the stamp, from (x0, y0) to (x1, y1) in mm, through the map. */
function sideLength(loc: MapLocator, x0: number, y0: number, x1: number, y1: number, steps = 200): number {
  let len = 0, last: Vec3 | null = null;
  for (let i = 0; i <= steps; i++) {
    const p = loc.point(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    assert.ok(p, 'the side is on the map');
    if (last) len += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]);
    last = p;
  }
  return len;
}

const square = (half: number): number[] => [-half, -half, half, -half, half, half, -half, half];

test('labels: contours filled at pixel centres, non-zero and even-odd', () => {
  const img: LabelImage = { labels: new Int16Array(20 * 20).fill(-1), width: 20, height: 20 };
  fillContours(img, [square(5)], 'nonzero', 3, [1, 0, 0, -1, 10, 10]);
  assert.equal(img.labels.filter((l) => l === 3).length, 100);
  const ring: LabelImage = { labels: new Int16Array(20 * 20).fill(-1), width: 20, height: 20 };
  // an outer square and a hole wound the same way: even-odd leaves the hole, non-zero fills it
  fillContours(ring, [square(6), square(3)], 'evenodd', 1, [1, 0, 0, -1, 10, 10]);
  assert.equal(ring.labels.filter((l) => l === 1).length, 144 - 36);
  fillContours(ring, [square(6), square(3)], 'nonzero', 2, [1, 0, 0, -1, 10, 10]);
  assert.equal(ring.labels.filter((l) => l === 2).length, 144);
});

test('wrap: a square on a cylinder keeps its sides along the surface', () => {
  const mesh = cylinder();
  const at = nearest(mesh, [20, 0, 30]);
  const map = surfaceMap(mesh, at.face, at.weights, { radius: 20, upHint: [0, 0, 1] });
  const loc = new MapLocator(map, mesh);
  for (const [x0, y0, x1, y1] of [[-10, -10, 10, -10], [10, -10, 10, 10], [10, 10, -10, 10], [-10, 10, -10, -10]]) {
    const len = sideLength(loc, x0, y0, x1, y1);
    assert.ok(Math.abs(len - 20) < 0.4, `side ${len.toFixed(3)} mm`);
  }
  // round the tube, a 20 mm side spans 20 / 20 radians
  const a = loc.point(-10, 0)!, b = loc.point(10, 0)!;
  const turn = Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]);
  assert.ok(Math.abs(turn - 1) < 0.02, `turn ${turn}`);
});

test('wrap: a square on a sphere keeps its sides along the surface within a few per cent', () => {
  const mesh = sphere();
  const at = nearest(mesh, [30, 0, 0]);
  const map = surfaceMap(mesh, at.face, at.weights, { radius: 20, upHint: [0, 0, 1], angle: 30 });
  const loc = new MapLocator(map, mesh);
  for (const [x0, y0, x1, y1] of [[-10, -10, 10, -10], [10, -10, 10, 10], [10, 10, -10, 10], [-10, 10, -10, -10]]) {
    const len = sideLength(loc, x0, y0, x1, y1);
    assert.ok(Math.abs(len - 20) / 20 < 0.04, `side ${len.toFixed(3)} mm`);
  }
  // distances from the middle are the distances over the sphere
  for (const [x, y] of [[10, 0], [0, -10], [7, 7]]) {
    const p = loc.point(x, y)!;
    const o = loc.point(0, 0)!;
    const angle = Math.acos(Math.max(-1, Math.min(1, (p[0] * o[0] + p[1] * o[1] + p[2] * o[2]) / 900)));
    assert.ok(Math.abs(angle * 30 - Math.hypot(x, y)) < 0.25, `${x}, ${y}: ${angle * 30}`);
  }
});

test('wrap: round the corner of a box, exactly', () => {
  // a 20 mm cube, two triangles a face
  const C = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
  const Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const mesh: IndexedMesh = { positions: Float32Array.from(C.flat()), triangles: Uint32Array.from(Q.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]])) };
  // the front face (y = 0) is quad 2: triangles 4 and 5; a point 5 mm from its right edge, half way up
  const P = mesh.positions, T = mesh.triangles;
  const face = [4, 5].find((f) => { const a = [0, 1, 2].map((k) => T[f * 3 + k]); return a.includes(1) && a.includes(5); })!;
  const corners = [0, 1, 2].map((k) => [P[T[face * 3 + k] * 3], P[T[face * 3 + k] * 3 + 1], P[T[face * 3 + k] * 3 + 2]]);
  // weights for (15, 0, 10) on that triangle
  const target = [15, 0, 10];
  const solve = (): [number, number, number] => {
    const [a, b, c] = corners;
    const v0 = [b[0] - a[0], b[2] - a[2]], v1 = [c[0] - a[0], c[2] - a[2]], v2 = [target[0] - a[0], target[2] - a[2]];
    const det = v0[0] * v1[1] - v1[0] * v0[1];
    const l1 = (v2[0] * v1[1] - v1[0] * v2[1]) / det, l2 = (v0[0] * v2[1] - v2[0] * v0[1]) / det;
    return [1 - l1 - l2, l1, l2];
  };
  const w = solve();
  assert.ok(w.every((x) => x >= -1e-9), `inside: ${w}`);
  // a radius of 12 mm: every corner of the box is further than that, but the triangles' sides come within it
  const map = surfaceMap(mesh, face, w, { radius: 12, upHint: [0, 0, 1] });
  const loc = new MapLocator(map, mesh);
  // 10 mm to the right: 5 to the edge, 5 round the corner on the right face (x = 20)
  const p = loc.point(10, 0)!;
  assert.ok(Math.abs(p[0] - 20) < 1e-4 && Math.abs(p[1] - 5) < 1e-4 && Math.abs(p[2] - 10) < 1e-4, `round the corner: ${p}`);
  assert.equal(surfaceDistance(mesh, face, w, map.faces[map.faces.length - 1], [1 / 3, 1 / 3, 1 / 3], 40) !== null, true);
});

test('measure: along the surface of a cylinder is the arc', () => {
  const mesh = cylinder();
  const a = nearest(mesh, [20, 0, 30]);
  const b = nearest(mesh, [0, 20, 30]); // a quarter turn: 31.4 mm round, 28.3 straight
  const d = surfaceDistance(mesh, a.face, a.weights, b.face, b.weights, 100)!;
  const P = mesh.positions, T = mesh.triangles;
  const cen = (f: number) => [0, 1, 2].map((k) => (P[T[f * 3] * 3 + k] + P[T[f * 3 + 1] * 3 + k] + P[T[f * 3 + 2] * 3 + k]) / 3);
  const ca = cen(a.face), cb = cen(b.face);
  const arc = 20 * Math.abs(Math.atan2(cb[1], cb[0]) - Math.atan2(ca[1], ca[0]));
  const along = Math.hypot(arc, cb[2] - ca[2]);
  assert.ok(Math.abs(d - along) < 0.2, `${d} vs ${along}`);
  assert.equal(surfaceDistance(mesh, a.face, a.weights, b.face, b.weights, 10), null, 'not joined within 10 mm');
});

function areas(model: PaintModel): Map<number, number> {
  const b = model.baked(), P = b.mesh.positions, T = b.mesh.triangles;
  const out = new Map<number, number>();
  for (let i = 0; i < T.length / 3; i++) {
    const p = [0, 1, 2].map((k) => [P[T[i * 3 + k] * 3], P[T[i * 3 + k] * 3 + 1], P[T[i * 3 + k] * 3 + 2]]);
    const u = p[1].map((x, d) => x - p[0][d]), v = p[2].map((x, d) => x - p[0][d]);
    const a = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    out.set(b.faceMaterial[i], (out.get(b.faceMaterial[i]) ?? 0) + a);
  }
  return out;
}

const box = (half: number, colour: number): StampLayer => ({ contours: [square(half)], rule: 'nonzero', colour });

test('stamps: placed, moved, hidden, reordered, undone and baked, the paint under them kept', () => {
  const paint = new PaintModel(plate());
  const stack = new StampStack(paint);
  const at = (x: number, y: number) => { const n = nearest(paint.mesh, [x, y, 0]); return n; };
  const a = at(0, 0);
  const red = makeStamp(paint, { name: 'red', kind: 'picture', layers: [box(5, 1)], width: 10, angle: 0, mode: 'projection', face: a.face, weights: a.weights, up: [0, 1, 0], look: [0, 0, -1] });
  assert.ok(stack.add(red) > 0);
  const near = (x: number, y: number) => Math.abs(x - y) < 1.5;
  assert.ok(near(areas(paint).get(1) ?? 0, 100), `a 10 mm square: ${areas(paint).get(1)}`);
  // painted by hand under it, beside it
  paint.snapshot();
  paint.brush({ x: 12, y: 0, z: 0 }, 3, 2);
  const hand = areas(paint).get(2)!;
  assert.ok(hand > 20);
  // a second stamp over the first, in another colour
  const b = at(4, 0);
  const blue = makeStamp(paint, { name: 'blue', kind: 'picture', layers: [box(2, 3)], width: 4, angle: 0, mode: 'projection', face: b.face, weights: b.weights, up: [0, 1, 0], look: [0, 0, -1] });
  stack.add(blue);
  assert.ok(near(areas(paint).get(3)!, 16) && near(areas(paint).get(1)!, 100 - 12), `the blue on top of the red: ${[...areas(paint)]}`);
  // the red under the blue moves away: the blue stays whole, the hand paint stays
  const c = at(-15, -15);
  const moved = movedStamp(paint, stack.byId(red.id)!, c.face, c.weights, [0, 1, 0], [0, 0, -1]);
  stack.update(moved);
  let A = areas(paint);
  assert.ok(near(A.get(1)!, 100) && near(A.get(3)!, 16) && Math.abs(A.get(2)! - hand) < 0.5, `after the move: ${[...A]}`);
  // reordered: the red now over the blue (which is not under it any more, so nothing changes but the order)
  stack.reorder(red.id, 1);
  assert.equal(stack.records[1].id, red.id);
  // turned 45°: same area
  stack.update({ ...stack.byId(red.id)!, angle: 45 });
  assert.ok(near(areas(paint).get(1)!, 100));
  // hidden: gone, the plate's own colour back
  stack.update({ ...stack.byId(red.id)!, hidden: true });
  assert.ok(!areas(paint).has(1));
  paint.undo();
  assert.ok(near(areas(paint).get(1)!, 100), 'undo shows it again');
  assert.equal(stack.byId(red.id)!.hidden, undefined);
  paint.undo(); // the turn
  assert.equal(stack.byId(red.id)!.angle, 0);
  paint.undo(); paint.undo(); // the reorder, the move
  A = areas(paint);
  assert.ok(near(A.get(1)!, 100 - 12) && near(A.get(3)!, 16), `back where it was: ${[...A]}`);
  assert.equal(stack.byId(red.id)!.at.face, a.face);
  paint.redo(); paint.redo();
  assert.equal(stack.byId(red.id)!.at.face, c.face);
  // a recolour, then bake: the paint stays, the records go, undo brings them back
  stack.update({ ...stack.byId(blue.id)!, layers: [box(2, 2)] });
  assert.ok(!areas(paint).has(3));
  const before = areas(paint);
  stack.bake();
  assert.equal(stack.records.length, 0);
  assert.deepEqual([...areas(paint)], [...before]);
  paint.undo();
  assert.equal(stack.records.length, 2);
  stack.remove(blue.id);
  assert.ok(Math.abs((areas(paint).get(2) ?? 0) - hand) < 0.5, 'removing the blue leaves the hand paint');
});

test('stamps: those on triangles painted again go, the paint left as it is; the others stay stamps; undo brings them back', () => {
  const paint = new PaintModel(plate());
  const stack = new StampStack(paint);
  const put = (x: number, y: number, colour: number) => {
    const n = nearest(paint.mesh, [x, y, 0]);
    const r = makeStamp(paint, { name: `s${colour}`, kind: 'picture', layers: [box(4, colour)], width: 8, angle: 0, mode: 'projection', face: n.face, weights: n.weights, up: [0, 1, 0], look: [0, 0, -1] });
    stack.add(r);
    return r;
  };
  const left = put(-15, 0, 1), right = put(15, 0, 2);
  const under = stack.under;
  // the left half of the plate painted again (as one material is): only the left stamp lies on it
  const chosen = new Uint8Array(paint.count);
  const T = paint.mesh.triangles, P = paint.mesh.positions;
  for (let f = 0; f < paint.count; f++) if (P[T[f * 3] * 3] + P[T[f * 3 + 1] * 3] + P[T[f * 3 + 2] * 3] < 0) chosen[f] = 1;
  const before = areas(paint);
  paint.snapshot('Paint custom texture');
  assert.equal(stack.dropOn(chosen), 1);
  assert.deepEqual(stack.records.map((r) => r.id), [right.id]);
  assert.deepEqual([...areas(paint)], [...before], 'the paint is left as it is');
  for (const f of stack.under.keys()) assert.ok(stack.footprint(right).includes(f), 'the paint under the stamps is kept only under the stamp kept');
  assert.ok(stack.under.size > 0 && stack.under.size < under.size);
  // the right stamp still moves as a stamp, its paint under it kept
  stack.remove(right.id);
  assert.ok(!areas(paint).has(2));
  paint.undo(); // the remove
  paint.undo(); // the drop
  assert.deepEqual(stack.records.map((r) => r.id), [left.id, right.id]);
  assert.equal(stack.under.size, under.size);
  // nothing of it on the faces: nothing forgotten, no step
  assert.equal(stack.dropOn(new Uint8Array(paint.count)), 0);
});

test('stamps: carried onto a model made from it, they stay stamps where they were, the paint under them kept', () => {
  const paint = new PaintModel(plate(30, 30));
  const stack = new StampStack(paint);
  const a = nearest(paint.mesh, [5, 3, 0]);
  const red = makeStamp(paint, { name: 'red', kind: 'picture', layers: [box(5, 1)], width: 10, angle: 30, mode: 'projection', face: a.face, weights: a.weights, up: [0, 1, 0], look: [0, 0, -1] });
  stack.add(red);
  // the same plate in finer triangles, 0.4 mm higher (as a watertight model's skin might be), with the paint as it was
  const finer = plate(30, 45);
  for (let i = 2; i < finer.positions.length; i += 3) finer.positions[i] = 0.4;
  const next = new PaintModel(finer);
  for (let f = 0; f < next.count; f++) {
    const c = [next.centroids[f * 3], next.centroids[f * 3 + 1], 0];
    const n = nearest(paint.mesh, c as Vec3).face;
    next.faceMaterial[f] = paint.faceMaterial[n];
  }
  const to = new StampStack(next);
  const left = carryStamps(stack, to);
  assert.equal(left, 0);
  assert.equal(to.records.length, 1);
  const r = to.records[0];
  const p = next.point(r.at.face, r.at.weights);
  assert.ok(Math.hypot(p[0] - 5, p[1] - 3) < 1.5 && Math.abs(p[2] - 0.4) < 1e-4, `at ${p}`);
  assert.equal(r.angle, 30);
  const near = (x: number, y: number) => Math.abs(x - y) < 2;
  assert.ok(near(areas(next).get(1) ?? 0, 100), `the 10 mm square, painted again: ${areas(next).get(1)}`);
  // it is a stamp: hidden, the plate's own colour shows under it
  to.update({ ...r, hidden: true });
  assert.ok(!areas(next).has(1), `hidden: ${[...areas(next)]}`);
  // one that is turned down stays paint
  const again = new StampStack(new PaintModel(plate(30, 45)));
  assert.equal(carryStamps(stack, again, { keep: () => false }), 1);
  assert.equal(again.records.length, 0);
});

test('stamps: on a mirrored model each stays where it was, reading the right way round', () => {
  const paint = new PaintModel(plate(30, 20));
  const stack = new StampStack(paint);
  const a = nearest(paint.mesh, [-8, 4, 0]);
  const red = makeStamp(paint, { name: 'red', kind: 'picture', layers: [box(5, 1)], width: 10, angle: 0, mode: 'wrap', face: a.face, weights: a.weights, up: [0, 1, 0] });
  stack.add(red);
  // mirrored left to right: x → −x, the second and third corners swapped
  const m = paint.mesh, P = Float32Array.from(m.positions);
  for (let i = 0; i < P.length; i += 3) P[i] = -P[i];
  const T = Uint32Array.from(m.triangles);
  for (let f = 0; f < T.length / 3; f++) { const t = T[f * 3 + 1]; T[f * 3 + 1] = T[f * 3 + 2]; T[f * 3 + 2] = t; }
  const mirrored = new PaintModel({ positions: P, triangles: T });
  // its paint mirrored from the paint under the stamps (one colour a triangle here)
  mirrored.faceMaterial.set(paint.faceMaterial);
  for (const [f, st] of stack.under) mirrored.faceMaterial[f] = st.m;
  assert.ok(!areas(mirrored).has(1));
  const to = new StampStack(mirrored);
  mirrorStamps(stack.records, m, to, (v) => [-v[0], v[1], v[2]]);
  const r = to.records[0];
  const p = mirrored.point(r.at.face, r.at.weights), q = paint.point(red.at.face, red.at.weights);
  assert.ok(Math.abs(p[0] + q[0]) < 1e-4 && Math.abs(p[1] - q[1]) < 1e-4, `${p} mirrors ${q}`);
  assert.ok(Math.abs((areas(mirrored).get(1) ?? 0) - 100) < 2, `the square painted again: ${areas(mirrored).get(1)}`);
  // its up is still up the plate
  const up = fromFaceLocal(mirrored.mesh, r.at.face, r.up);
  assert.ok(Math.abs(up[1] - 1) < 1e-4, `up: ${up}`);
});

test('stamps: hand paint over a stamp stays under it when it moves', () => {
  const paint = new PaintModel(plate(30, 6)); // big triangles: each holds both the stamp and the brush
  const stack = new StampStack(paint);
  const a = nearest(paint.mesh, [0, 0, 0]);
  const r = makeStamp(paint, { name: 'r', kind: 'icon', layers: [box(4, 1)], width: 8, angle: 0, mode: 'projection', face: a.face, weights: a.weights, up: [0, 1, 0], look: [0, 0, -1] });
  stack.add(r);
  paint.snapshot();
  paint.brush({ x: 6, y: 6, z: 0 }, 2, 2); // on the same big triangles, beside the stamp
  const hand = areas(paint).get(2)!;
  const b = nearest(paint.mesh, [-12, -12, 0]);
  stack.update(movedStamp(paint, stack.records[0], b.face, b.weights, [0, 1, 0], [0, 0, -1]));
  const A = areas(paint);
  assert.ok(Math.abs(A.get(2)! - hand) < 0.3, `the brush paint kept: ${A.get(2)} vs ${hand}`);
  assert.ok(Math.abs(A.get(1)! - 64) < 1.5, `the stamp at its new place: ${A.get(1)}`);
});

test('stamps: wrapped round a cylinder it keeps its area; projected it stretches', () => {
  const mesh = cylinder(12, 40, 120, 40);
  const paint = new PaintModel(mesh);
  const stack = new StampStack(paint);
  const a = nearest(mesh, [12, 0, 20]);
  const wrap = makeStamp(paint, { name: 'w', kind: 'picture', layers: [box(8, 1)], width: 16, angle: 0, mode: 'wrap', face: a.face, weights: a.weights, up: [0, 0, 1] });
  stack.add(wrap);
  const w = areas(paint).get(1)!;
  assert.ok(Math.abs(w - 256) / 256 < 0.03, `wrapped: ${w} mm²`);
  stack.update({ ...stack.records[0], mode: 'projection', look: [-1, 0, 0] });
  const p = areas(paint).get(1)!;
  // seen from outside a 12 mm tube, 16 mm across covers 2 asin(8/12) × 12 = 17.5 mm of it
  assert.ok(p > w * 1.05, `projected: ${p} mm²`);
  const place = stampPlace(paint, wrap);
  assert.ok(place.map && place.toWorld(8, 8), 'the wrap knows where its corners are');
});

test('stamps: remapping colours keeps the stamps in step', () => {
  const paint = new PaintModel(plate());
  const stack = new StampStack(paint);
  const a = nearest(paint.mesh, [0, 0, 0]);
  stack.add(makeStamp(paint, { name: 'r', kind: 'picture', layers: [box(5, 2)], width: 10, angle: 0, mode: 'projection', face: a.face, weights: a.weights, up: [0, 1, 0], look: [0, 0, -1] }));
  paint.snapshot();
  paint.remap([0, 1, 1]);
  stack.remap([0, 1, 1]);
  assert.equal(stack.records[0].layers[0].colour, 1);
  stack.update({ ...stack.records[0], width: 6 });
  assert.ok(Math.abs(areas(paint).get(1)! - 36) < 1);
});

test('border: a sticker outline grown round the shapes, holes filled', async () => {
  const ring = [square(5), [-3, -3, -3, 3, 3, 3, 3, -3]];
  const out = await borderContours([{ contours: ring, rule: 'nonzero' }], 2, 0);
  assert.equal(out.length, 1, 'one outline, its hole filled');
  assert.ok(Math.abs(contourArea(out) - 196) < 0.5, `14 mm square: ${contourArea(out)}`);
  const round = await borderContours([{ contours: [square(5)], rule: 'nonzero' }], 2, 1);
  const a = contourArea(round);
  assert.ok(a < 196 && a > 190, `rounded corners: ${a}`);
  // two shapes 1 mm apart: rounding bridges them into one
  const two = [[-6, -2, -0.5, -2, -0.5, 2, -6, 2], [0.5, -2, 6, -2, 6, 2, 0.5, 2]];
  assert.equal((await borderContours([{ contours: two, rule: 'nonzero' }], 0.2, 1)).length, 1);
  // on a stamp: in its own units, its width in mm
  const paint = new PaintModel(plate());
  const n = nearest(paint.mesh, [0, 0, 0]);
  const r = makeStamp(paint, { name: 'r', kind: 'picture', layers: [{ contours: [square(50)], rule: 'nonzero', colour: 1 }], width: 10, angle: 0, mode: 'projection', face: n.face, weights: n.weights, up: [0, 1, 0], look: [0, 0, -1] });
  const b = await withBorder(r, 1, 0, 2);
  assert.ok(Math.abs(contourArea(b.border!.contours) - 120 * 120) < 50, 'grown 10 units for 1 mm at 10 units a mm');
  const stack = new StampStack(paint);
  stack.add(b);
  const A = areas(paint);
  assert.ok(Math.abs(A.get(1)! - 100) < 1.5 && Math.abs(A.get(2)! - 44) < 1.5, `the border painted under it: ${[...A]}`);
});

test('stamps: a record read back from a project', () => {
  const paint = new PaintModel(plate());
  const n = nearest(paint.mesh, [0, 0, 0]);
  const r = makeStamp(paint, { name: 'r', kind: 'text', layers: [box(5, 1)], width: 10, angle: 10, mode: 'wrap', face: n.face, weights: n.weights, up: [0, 1, 0] });
  const back = readStamp(JSON.parse(JSON.stringify({ ...r, relief: [0.6] })), paint.count)!;
  assert.deepEqual(back.layers, r.layers);
  assert.deepEqual(back.relief, [0.6]);
  assert.equal(back.mode, 'wrap');
  assert.equal(readStamp({ ...r, at: { face: 99999, weights: [1, 0, 0] } }, paint.count), null);
  // a colour mix past the slicer's 16 (a mixing palette holds 69) stays
  const mixed = readStamp(JSON.parse(JSON.stringify({ ...r, layers: [{ ...r.layers[0], colour: 40 }] })), paint.count)!;
  assert.equal(mixed.layers[0].colour, 40);
});
