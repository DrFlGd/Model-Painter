// The Clean tab's engine (core/clean), on the models Dark STL's
// tests/test_clean.py builds (a body inside a cuirass, a cape, two-sided
// cloth, holes, flipped faces), checking the same results it checks there.
// The models are in metres, so a print millimetre is 1/1000 of a unit
// (scale 1000), as Dark STL's model before its transform.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyAndCuirass, box, cleanOf, concat, faces, meshOf, reversed, sheet, sphere, subset, verts, type Shape } from './helpers/shapes.ts';
import { Solid } from '../src/core/clean/solid.ts';
import { applyClean, checkOp, cleanKey, decodeIds, encodeIds, faceIds, PART_SHIFT, ADDED_PART, partOf, type CleanOp } from '../src/core/clean/steps.ts';
import { FaceGraph, faceThickness, findHiddenFaces, findHiddenParts, findSheets, faceNormals } from '../src/core/clean/finders.ts';
import { edgeCounts, signedVolume, topologyOf } from '../src/core/clean/topology.ts';

const MM = 1000; // print millimetres per metre, as the models here are printed at their own size
const run = (s: Shape, ...steps: CleanOp[]) => applyClean(cleanOf(s), { partsOff: [], steps: steps.map(checkOp) }, { scale: MM });
const approx = (a: number, b: number, rel: number) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${a} is not within ${rel * 100}% of ${b}`);

function watertight(m: { positions: ArrayLike<number>; triangles: ArrayLike<number> }): boolean {
  const topo = topologyOf(m.positions, m.triangles);
  const { same, reverse } = edgeCounts(topo.faces);
  return same.every((s, h) => s === 1 && reverse[h] === 1);
}
function centresZ(s: { positions: ArrayLike<number>; triangles: ArrayLike<number> }, sel: ArrayLike<number>): number[] {
  return Array.from(sel, (f) => (s.positions[s.triangles[f * 3] * 3 + 2] + s.positions[s.triangles[f * 3 + 1] * 3 + 2] + s.positions[s.triangles[f * 3 + 2] * 3 + 2]) / 3);
}

// ---------- the shared helpers and ids ----------

test('the inside test winds once inside a closed surface, either way round', () => {
  const s = sphere([0, 0, 0], 0.1);
  const pts = [0, 0, 0, 0.05, 0.02, -0.03, 0.2, 0, 0, 0, 0, 0.11, 0.099, 0, 0];
  assert.deepEqual([...new Solid(s.v, s.f).contains(pts)], [1, 1, 0, 0, 1]);
  assert.deepEqual([...new Solid(s.v, reversed(s).f).contains(pts)], [1, 1, 0, 0, 1]);
  approx(new Solid(s.v, s.f).distance([0, 0, 0])[0], 0.1, 0.03);
});

test('face ids name each face by its part and index, and replay with parts left out', () => {
  const m = concat(sphere([0, 0, 0], 0.1, 32, 16, 0), sphere([0.3, 0, 0], 0.1, 32, 16, 1), sphere([0.6, 0, 0], 0.1, 32, 16, 2));
  const ids = faceIds(m.group);
  const n = faces(sphere());
  assert.ok(ids.slice(0, n).every((x) => partOf(x) === 0) && ids.slice(n, 2 * n).every((x) => partOf(x) === 1));
  assert.deepEqual(Array.from(ids.slice(n, 2 * n), (x) => x - PART_SHIFT), Array.from({ length: n }, (_, i) => i));
  const pick = [3, 4, 5, 9, n + 7, 2 * n + 1].map((i) => ids[i]);
  const enc = encodeIds(pick);
  assert.deepEqual(enc, { 0: [3, 3, 9, 1], 1: [7, 1], 2: [1, 1] });
  assert.deepEqual([...decodeIds(enc)], [...pick].sort((a, b) => a - b));
  // the same faces are removed with part 1 switched off: the other parts' faces keep their ids
  const without1 = concat(sphere([0, 0, 0], 0.1, 32, 16, 0), sphere([0.6, 0, 0], 0.1, 32, 16, 2));
  const got = run(without1, { op: 'remove', kind: 'selection', faces: enc });
  assert.equal(got.mesh.triangles.length / 3, 2 * n - 5);
  assert.equal(got.rows[0].faces_removed, 5);
  assert.equal(got.rows[0].wanted, 6);
  // and with the part left out by the parts list instead
  const all = applyClean(cleanOf(m), { partsOff: [1], steps: [{ op: 'remove', kind: 'selection', faces: enc }] }, { scale: MM });
  assert.equal(all.mesh.triangles.length / 3, 2 * n - 5);
  assert.equal(all.rows[0].text, 'removed 5 faces');
});

test('a clean list is checked and keyed by what it holds', () => {
  const a = { partsOff: [], steps: [{ op: 'weld', distance_mm: 0.02 }, { op: 'fix_normals', extra: 1 }].map(checkOp) };
  const b = { partsOff: [], steps: [{ op: 'weld', distance_mm: '0.02' }, { op: 'fix_normals' }].map(checkOp) };
  assert.equal(cleanKey(a), cleanKey(b));
  assert.deepEqual(a.steps[1], { op: 'fix_normals' });
  assert.notEqual(cleanKey({ partsOff: [], steps: [] }), cleanKey(a));
  assert.throws(() => checkOp({ op: 'explode' }));
  assert.throws(() => checkOp({ op: 'remove', kind: 'selection' })); // a selection names its faces
});

// ---------- 1. parts hidden inside others ----------

test('a part wholly inside another is found, and one half outside is not', () => {
  const outer = sphere([0, 0, 0], 0.2, 32, 16, 0);
  const lining = sphere([0, 0, 0], 0.15, 32, 16, 1); // a lining inside it
  const bead = sphere([0.19, 0, 0], 0.03, 32, 16, 2); // half out
  const far = sphere([1, 0, 0], 0.05, 32, 16, 3);
  const m = concat(outer, lining, bead, far);
  const found = findHiddenParts(meshOf(m));
  assert.equal(found.length, 1);
  assert.deepEqual([...new Set(Array.from(found[0], (f) => m.group[f]))], [1]);
  const got = run(m, { op: 'remove', kind: 'hidden_parts' });
  assert.equal(got.mesh.triangles.length / 3, faces(m) - faces(lining));
  assert.equal(got.rows[0].text, `removed 1 part, ${faces(lining).toLocaleString('en-US')} faces`);
});

// ---------- 2. faces hidden inside other parts ----------

test('the body under a cuirass is removed deeper than the depth, and kept near its openings', () => {
  const { m } = bodyAndCuirass();
  const mesh = meshOf(m);
  const hidden = findHiddenFaces(mesh, 0);
  assert.ok(hidden.length && Array.from(hidden).every((f) => m.group[f] === 0)); // only the body's faces
  const z = centresZ(mesh, hidden);
  assert.ok(Math.min(...z) > 0.9 - 1e-6 && Math.max(...z) < 1.4 + 1e-6); // under the cuirass, not the legs or head
  const deep = findHiddenFaces(mesh, 0.03);
  const zd = centresZ(mesh, deep);
  assert.ok(deep.length > 0 && deep.length < hidden.length);
  assert.ok(Math.min(...zd) > 0.93 && Math.max(...zd) < 1.37); // 30 mm in from the openings, top and bottom
  const got = run(m, { op: 'remove', kind: 'hidden_faces', depth_mm: 30 });
  assert.equal(got.mesh.triangles.length / 3, faces(m) - deep.length);
  assert.equal(got.rows[0].label, 'Faces hidden inside other parts, deeper than 30 mm');
});

// ---------- 3. thin sheets ----------

test('a cape, two-sided cloth and a thin flap are found as sheets, and the body is not', () => {
  const body = sphere([0, 0, 0], 0.15, 32, 16, 0);
  const cape = sheet([-0.2, 0.2, -0.3], [0.4, 0, 0], [0, 0, 0.5], 10, 0); // an open sheet in the body's part
  const cloth = sheet([-0.2, -0.6, -0.1], [0.3, 0, 0], [0, 0, 0.3], 6, 1);
  const mirrored = reversed(cloth);
  const flap = box([0.5, -0.1, 0], [0.7, -0.0997, 0.2], 4, 2); // 0.3 mm thick
  const m = concat(body, cape, cloth, mirrored, flap);
  const { regions } = findSheets(meshOf(m), 0.0005, undefined, 1 / MM);
  const kinds = regions.map((r) => `${r.kind} ${r.faces.length}`);
  assert.ok(kinds.includes(`open ${faces(cape)}`), kinds.join(', '));
  assert.ok(kinds.includes(`two-sided ${2 * faces(cloth)}`), kinds.join(', ')); // both sides, as one region
  const thin = regions.filter((r) => r.kind === 'thin');
  assert.equal(thin.length, 1);
  assert.deepEqual([...new Set(Array.from(thin[0].faces, (f) => m.group[f]))], [2]);
  approx(thin[0].thickness, 0.0003, 0.05);
  const bodyFaces = faces(body);
  assert.ok(!regions.some((r) => Array.from(r.faces).some((f) => f < bodyFaces)));
  assert.ok(regions[0].area >= regions[regions.length - 1].area); // biggest first
  // thinner than the flap: the flap isn't one
  assert.ok(!findSheets(meshOf(m), 0.0002, undefined, 1 / MM).regions.some((r) => r.kind === 'thin'));
  // removed by the threshold, as the command line does it
  const got = run(m, { op: 'remove', kind: 'sheets', thickness_mm: 0.5 });
  assert.equal(got.mesh.triangles.length / 3, bodyFaces);
  assert.ok(got.rows[0].text.startsWith('removed 3 sheets'), got.rows[0].text);
});

test('the thickness behind a face is the distance to the other side', () => {
  const slab = box([0, 0, 0], [0.2, 0.2, 0.004], 8);
  const mesh = meshOf(slab);
  const t = faceThickness(mesh, 0.01).thickness;
  const { normals } = faceNormals(mesh);
  const top = Array.from({ length: faces(slab) }, (_, f) => f).filter((f) => normals[f * 3 + 2] > 0.9);
  for (const f of top) approx(t[f], 0.004, 0.02);
  const limited = faceThickness(mesh, 0.002).thickness;
  assert.ok(top.every((f) => limited[f] === Infinity)); // thicker than the limit
});

// ---------- 4. pick and remove ----------

test('a click floods to the creases', () => {
  const b = box([0, 0, 0], [1, 1, 1], 3);
  const g = new FaceGraph(meshOf(b));
  const side = g.flood(0, 30);
  assert.equal(side.length, 18); // one side of the box: 3 × 3 squares, two triangles each
  const { normals } = faceNormals(meshOf(b));
  for (const f of side) for (let d = 0; d < 3; d++) assert.ok(Math.abs(normals[f * 3 + d] - normals[d]) < 1e-6);
  assert.equal(g.flood(0, 91).length, faces(b)); // the box's edges are 90 degrees
  const pick = encodeIds(Array.from(side, (f) => faceIds(b.group)[f]));
  const got = run(b, { op: 'remove', kind: 'selection', faces: pick });
  assert.equal(got.mesh.triangles.length / 3, faces(b) - 18);
  assert.equal(got.rows[0].text, 'removed 18 faces');
});

// ---------- 5. repairs ----------

test('small holes are filled and big openings left', () => {
  const s = sphere([0, 0, 0], 0.1);
  const keep = Array.from({ length: faces(s) }, (_, f) => f).filter((f) => f !== 200 && f !== 201); // a small hole, two triangles' worth
  const holed = concat(subset(s, keep), sheet([0.3, 0, 0], [0.2, 0, 0], [0, 0.2, 0], 4)); // a sheet's edge is no hole
  const nHoled = faces(holed), nSphere = faces(s) - 2;
  const got = run(holed, { op: 'fill_holes', size_mm: 60 });
  assert.equal(got.rows[0].holes, 1);
  assert.equal(got.rows[0].faces_added, 4);
  const out = got.mesh, total = out.triangles.length / 3;
  const pick = [...Array.from({ length: nSphere }, (_, f) => f), ...Array.from({ length: total - nHoled }, (_, k) => nHoled + k)];
  const fixed = { positions: out.positions, triangles: Uint32Array.from(pick.flatMap((f) => Array.from(out.triangles.subarray(f * 3, f * 3 + 3)))) };
  assert.ok(watertight(fixed));
  assert.ok(signedVolume(fixed.positions, fixed.triangles) > 0); // facing out, as the faces round it do
  assert.equal(out.uvs!.length, total * 6);
  assert.ok(Array.from(out.ids.slice(-4)).every((id) => partOf(id) >= ADDED_PART));
  // each added face names the face beside it, for its paint
  assert.ok(Array.from(out.donor.slice(-4)).every((d) => d >= 0 && partOf(d) === 0));
});

test('flipped faces are turned back, and a surface inside out is turned out', () => {
  const s = sphere([0, 0, 0], 0.1);
  const bad = { ...s, f: s.f.slice() };
  for (let f = 10; f < 40; f++) { const a = bad.f[f * 3]; bad.f[f * 3] = bad.f[f * 3 + 2]; bad.f[f * 3 + 2] = a; }
  const got = run(bad, { op: 'fix_normals' });
  assert.equal(got.rows[0].flipped, 30);
  approx(signedVolume(got.mesh.positions, got.mesh.triangles), signedVolume(s.v, s.f), 1e-5);
  // each turned face says its corners are in another order
  assert.equal(Array.from(got.mesh.perm).filter((p) => p !== 0).length, 30);
  assert.equal(run(reversed(s), { op: 'fix_normals' }).rows[0].flipped, faces(s));
});

test('duplicates are dropped and close vertices welded', () => {
  const cloth = sheet([0, 0, 0], [0.2, 0, 0], [0, 0, 0.2], 4);
  const twoSided = concat(cloth, reversed(cloth));
  const got = run(twoSided, { op: 'dedupe' });
  assert.equal(got.mesh.triangles.length / 3, faces(cloth));
  assert.equal(got.rows[0].faces_removed, faces(cloth));
  const split = concat(sheet([0, 0, 0], [0.1, 0, 0], [0, 0, 0.1], 2), sheet([0.1 + 2e-6, 0, 0], [0.1, 0, 0], [0, 0, 0.1], 2));
  const welded = run(split, { op: 'weld', distance_mm: 0.01 });
  assert.equal(welded.rows[0].merged, 3);
  assert.equal(welded.mesh.positions.length / 3, verts(split) - 3);
  assert.equal(run(split, { op: 'weld', distance_mm: 0.001 }).rows[0].merged, 0);
});

test('a step keeps the print scale it was made at', () => {
  const { m } = bodyAndCuirass();
  // 2.5 mm on a print at 1/12 scale is 30 mm on the model: the same faces as 30 mm at full size
  const small = applyClean(cleanOf(m), { partsOff: [], steps: [checkOp({ op: 'remove', kind: 'hidden_faces', depth_mm: 2.5, scale: MM / 12 })] }, { scale: MM });
  assert.equal(small.mesh.triangles.length, run(m, { op: 'remove', kind: 'hidden_faces', depth_mm: 30 }).mesh.triangles.length);
});
