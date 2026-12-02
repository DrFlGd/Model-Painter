// The Clean tab's engine against Dark STL's own: the same models built here
// and there (fixtures/clean_darkstl.py ran Dark STL's clean.py on them and
// wrote fixtures/clean-darkstl.json), and the counts compared: the faces each
// finder finds, the sheets it lists, the holes, a click's flood, and a whole
// list of steps on a figure (a body in a coat, a lining inside the body, a
// cape, a two-sided scarf, a head with a hole).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bodyAndCuirass, box, cleanOf, concat, faces, meshOf, reversed, sheet, sphere, subset, verts } from './helpers/shapes.ts';
import { applyClean, checkOp, type CleanOp } from '../src/core/clean/steps.ts';
import { FaceGraph, findHiddenFaces, findHiddenParts, findHoles, findSheets } from '../src/core/clean/finders.ts';

const ref = JSON.parse(readFileSync(new URL('./fixtures/clean-darkstl.json', import.meta.url), 'utf8'));
const MM = 1000;

function figure() {
  const body = box([-0.15, -0.1, 0], [0.15, 0.1, 1.8], 36, 0, 0);
  const whole = sphere([0, 0, 1.95], 0.12, 32, 16, 1, 0);
  const head = subset(whole, Array.from({ length: faces(whole) }, (_, f) => f).filter((f) => f !== 100 && f !== 101));
  const coat = box([-0.22, -0.17, 0.5], [0.22, 0.17, 1.55], 8, 2, 1, true);
  const lining = box([-0.13, -0.08, 0.7], [0.13, 0.08, 1.4], 4, 3, 2);
  const cape = sheet([-0.25, 0.3, 0.3], [0.5, 0, 0], [0, 0, 1.3], 10, 4, 3);
  const scarf = sheet([-0.1, -0.4, 1.6], [0.2, 0, 0], [0, 0, 0.15], 4, 5, 3);
  return concat(body, head, coat, lining, cape, scarf, reversed(scarf));
}

const listRows = (steps: CleanOp[]) => {
  const got = applyClean(cleanOf(figure()), { partsOff: [], steps: steps.map(checkOp) }, { scale: MM });
  return { faces: got.mesh.triangles.length / 3, vertices: got.mesh.positions.length / 3, rows: got.rows.map((r) => r.text) };
};

test('the body under a cuirass: the same faces hidden as Dark STL finds', () => {
  const { m } = bodyAndCuirass();
  assert.equal(faces(m), ref.cuirass.faces);
  assert.equal(findHiddenFaces(meshOf(m), 0).length, ref.cuirass.hidden0);
  assert.equal(findHiddenFaces(meshOf(m), 0.03).length, ref.cuirass.hidden30);
});

test('sheets: the same regions, kinds and areas as Dark STL lists', () => {
  const body = sphere([0, 0, 0], 0.15, 32, 16, 0);
  const cape = sheet([-0.2, 0.2, -0.3], [0.4, 0, 0], [0, 0, 0.5], 10, 0);
  const cloth = sheet([-0.2, -0.6, -0.1], [0.3, 0, 0], [0, 0, 0.3], 6, 1);
  const flap = box([0.5, -0.1, 0], [0.7, -0.0997, 0.2], 4, 2);
  const { regions, more } = findSheets(meshOf(concat(body, cape, cloth, reversed(cloth), flap)), 0.0005, undefined, 1 / MM);
  assert.deepEqual(regions.map((r) => [r.kind, r.faces.length]), ref.sheets.regions.map((r: [string, number]) => [r[0], r[1]]));
  regions.forEach((r, i) => assert.ok(Math.abs(r.area * 1e4 - ref.sheets.regions[i][2]) < 0.01));
  assert.equal(more, ref.sheets.more);
});

test('a figure in a coat with a cape: the finders find what Dark STL finds', () => {
  const fig = figure();
  const r = ref.figure;
  assert.equal(faces(fig), r.faces);
  assert.equal(verts(fig), r.vertices);
  const m = meshOf(fig);
  const parts = findHiddenParts(m);
  assert.deepEqual(parts.map((p) => p.length).sort((a, b) => a - b), r.hidden_parts);
  assert.deepEqual([...new Set(parts.flatMap((p) => Array.from(p, (f) => fig.group[f])))].sort(), r.hidden_part_groups);
  assert.equal(findHiddenFaces(m, 0).length, r.hidden0);
  assert.equal(findHiddenFaces(m, 0.03).length, r.hidden30);
  const sheets = findSheets(m, 0.0005, undefined, 1 / MM);
  assert.deepEqual(sheets.regions.map((x) => [x.kind, x.faces.length]), r.sheets);
  assert.equal(sheets.more, r.sheets_more);
  assert.deepEqual(findHoles(m, 0.06).map((h) => [h.loop.length, Math.round(h.across * 1e6) / 1e6]), r.holes);
  assert.equal(new FaceGraph(m).flood(0, 30).length, r.flood);
});

test('a figure in a coat with a cape: a whole list of steps leaves what Dark STL leaves', () => {
  assert.deepEqual(listRows([
    { op: 'remove', kind: 'hidden_parts' }, { op: 'remove', kind: 'hidden_faces', depth_mm: 30 },
    { op: 'remove', kind: 'sheets', thickness_mm: 0.5, sheet_kinds: ['open'] },
    { op: 'fill_holes', size_mm: 60 }, { op: 'dedupe' }, { op: 'weld', distance_mm: 0.01 }, { op: 'fix_normals' },
  ]), ref.figure.list);
  assert.deepEqual(listRows([{ op: 'remove', kind: 'sheets', thickness_mm: 0.5 }, { op: 'remove', kind: 'hidden_parts' }]), ref.figure.list_sheets_first);
});
