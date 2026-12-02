import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Manifold } from 'manifold-3d';
import { manifold, fromManifold, toManifold } from '../src/core/solid.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { bandPauses, countChanges, layerBands, paintBands, pauseText, planLayers } from '../src/core/layers.ts';
import { arrange, bedById, bedFromId, BEDS, checkFit, clashes } from '../src/core/beds.ts';
import { autoOrient, determinant, IDENTITY3, mirror, multiply, overhangAngles, turnAbout } from '../src/core/orient.ts';
import { narrowDetails, RayIndex, thinFaces, wallThickness } from '../src/core/print-checks.ts';
import { makeWatertight, BASE } from '../src/core/finish.ts';
import { insideCells } from '../src/core/hollow.ts';
import { Cutter, cutModel, planeFrame } from '../src/core/cut.ts';
import { walkCode } from '../src/core/paint-tree.ts';
import { mirrorModel } from '../src/core/mirror.ts';
import { plateObjects, remapPaint, sharePalette } from '../src/core/plate.ts';
import type { RGB } from '../src/core/colour.ts';

async function solidMesh(make: (m: Awaited<ReturnType<typeof manifold>>) => Manifold): Promise<IndexedMesh> {
  const m = await manifold();
  const s = make(m);
  const mesh = fromManifold(s);
  s.delete();
  return mesh;
}

/** A box from z = 0 up, painted in bands of colours by height (whole triangles: the box is refined). */
async function stripedBox(stripes: { to: number; colour: number }[], size = [20, 20, 30]): Promise<{ mesh: IndexedMesh; paint: PaintModel }> {
  const mesh = await solidMesh((m) => m.Manifold.cube(size as [number, number, number]).refine(30));
  const paint = new PaintModel(mesh);
  const fm = new Uint8Array(paint.count);
  for (let f = 0; f < paint.count; f++) {
    const z = paint.centroids[f * 3 + 2];
    fm[f] = stripes.find((s) => z < s.to)?.colour ?? stripes[stripes.length - 1].colour;
  }
  paint.restore(fm, new Map());
  return { mesh, paint };
}

test('the planner counts colour changes layer by layer, the purge and time, and suggests merges', async () => {
  // colour 0 at the bottom, 1 in the middle, 2 at the top: each layer one colour (inside left out)
  const { mesh, paint } = await stripedBox([{ to: 10, colour: 0 }, { to: 20, colour: 1 }, { to: 31, colour: 2 }]);
  const plan = planLayers({ mesh, faceMaterial: paint.faceMaterial, codes: paint.codes }, { layerHeight: 0.2, inside: false, purge: 200, density: 1.25, changeSeconds: 60 });
  assert.equal(plan.layers, 150);
  assert.deepEqual(plan.used, [0, 1, 2]);
  // the layers where one stripe meets the next hold both colours
  assert.ok(plan.changes >= 2 && plan.changes <= 4, `${plan.changes} changes`);
  assert.equal(plan.purgeGrams, (plan.changes * 200 * 1.25) / 1000);
  assert.equal(plan.seconds, plan.changes * 60);
  // with the inside in colour 1 (0-based 0), the middle stripe needs changes on every layer
  const inside = planLayers({ mesh, faceMaterial: paint.faceMaterial, codes: paint.codes }, { layerHeight: 0.2, inside: true });
  assert.ok(inside.changes >= 99, `${inside.changes} changes with the inside in colour 1`);
  assert.ok(inside.merges.length > 0);
  assert.ok(inside.merges[0].saved > 40, `merging saves ${inside.merges[0].saved}`);
  assert.ok(inside.merges.every((m) => m.from !== 0), 'colour 1 is never merged away while it prints the inside');
});

test('changes are counted in the best order: a layer starts with the colour the last ended with', () => {
  assert.equal(countChanges([0b1, 0b1, 0b1]).total, 0);
  assert.equal(countChanges([0b11, 0b11]).total, 2, 'A B | B A');
  assert.equal(countChanges([0b1, 0b10, 0b1]).total, 2);
  assert.equal(countChanges([0b111]).total, 2);
  assert.equal(countChanges([0b101, 0b110]).total, 2, 'A C | C B');
  assert.deepEqual([...countChanges([0b11, 0b0, 0b11]).perLayer], [1, 0, 1]);
});

test('by layer: bands of whole layers, short ones merged, with pauses and the paint split where a band starts', async () => {
  const { mesh, paint } = await stripedBox([{ to: 10, colour: 0 }, { to: 10.3, colour: 3 }, { to: 20, colour: 1 }, { to: 31, colour: 2 }]);
  const plan = planLayers({ mesh, faceMaterial: paint.faceMaterial, codes: paint.codes }, { layerHeight: 0.2 });
  const bands = layerBands(plan, 1);
  assert.deepEqual(bands.map((b) => b.colour), [0, 1, 2], 'the thin stripe is merged away');
  assert.ok(Math.abs(bands[1].from - 10) < 0.5 && Math.abs(bands[2].from - 20) < 0.5, JSON.stringify(bands));
  const pauses = bandPauses(bands);
  assert.equal(pauses.length, 2);
  assert.equal(pauses[0].layer, bands[1].first + 1);
  const text = pauseText(bands, 0.2, (c) => `C${c}`);
  assert.match(text, /Start in colour 1/);
  assert.match(text, /M600, change to colour 2 \(C1\)/);
  // painted in bands: a plain box (one triangle per side) is split where the bands meet
  const box = await solidMesh((m) => m.Manifold.cube([10, 10, 10]));
  const split = paintBands(box, [{ from: 0, to: 4, first: 0, last: 19, colour: 0 }, { from: 4, to: 10, first: 20, last: 49, colour: 1 }]);
  assert.ok(split.codes.size >= 8, 'the side triangles are split');
  for (const [f, code] of split.codes) {
    const T = box.triangles, P = box.positions;
    walkCode(code, (w, state) => {
      const z = [0, 1, 2].map((k) => w[k * 3] * P[T[f * 3] * 3 + 2] + w[k * 3 + 1] * P[T[f * 3 + 1] * 3 + 2] + w[k * 3 + 2] * P[T[f * 3 + 2] * 3 + 2]);
      const mid = (z[0] + z[1] + z[2]) / 3;
      assert.equal(state - 1, mid < 4 ? 0 : 1);
    });
  }
  const top = [...Array(box.triangles.length / 3).keys()].filter((f) => [0, 1, 2].every((k) => box.positions[box.triangles[f * 3 + k] * 3 + 2] > 9.9));
  assert.ok(top.every((f) => split.faceMaterial[f] === 1 && !split.codes.has(f)));
});

test('beds: fits, turned to fit, too big; laid out in rows; overlaps found', () => {
  assert.ok(BEDS.length >= 15);
  const a1 = bedById('bambu-a1');
  assert.deepEqual(checkFit([200, 100, 100], a1), { fits: true, turned: false, why: '' });
  const mk4 = bedById('prusa-mk4');
  assert.equal(checkFit([200, 240, 50], mk4).turned, true);
  const big = checkFit([300, 100, 300], a1);
  assert.equal(big.fits, false);
  assert.match(big.why, /300 mm tall/);
  assert.deepEqual(bedFromId('custom-300x200x150').size, [300, 200]);
  assert.equal(bedFromId('nope').id, 'bambu-a1');
  const { placed, fits } = arrange([{ w: 100, d: 50 }, { w: 100, d: 50 }, { w: 100, d: 50 }, { w: 40, d: 120 }], a1, 5);
  assert.ok(fits);
  const rects = placed.map((p, i) => ({ x: p.x, y: p.y, w: p.turned ? [100, 100, 100, 120][i] : [100, 100, 100, 40][i], d: p.turned ? [50, 50, 50, 40][i] : [50, 50, 50, 120][i] }));
  assert.equal(clashes(rects, a1, 4.9).size, 0, JSON.stringify(placed));
  assert.equal(clashes([{ x: 0, y: 0, w: 10, d: 10 }, { x: 5, y: 0, w: 10, d: 10 }, { x: 125, y: 0, w: 10, d: 10 }], a1).size, 3);
  assert.equal(arrange([{ w: 250, d: 250 }, { w: 250, d: 250 }], a1).fits, false);
});

test('turns and mirrors; quarter turns exact', () => {
  assert.deepEqual(turnAbout('z', 90), [0, -1, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(multiply(turnAbout('x', 180), turnAbout('x', 180)), IDENTITY3);
  const r = turnAbout('y', 30);
  assert.ok(Math.abs(determinant(r) - 1) < 1e-12);
  assert.equal(determinant(mirror('x')), -1);
  assert.equal(determinant(multiply(mirror('y'), r)) < 0, true);
});

test('overhangs and the way up that needs least support', async () => {
  // a mushroom: a thin stalk under a wide cap. Upside down it stands on the cap and needs no support.
  const mesh = await solidMesh((m) => {
    const stalk = m.Manifold.cylinder(20, 3, 3, 32);
    const cap = m.Manifold.cylinder(6, 15, 15, 64).translate([0, 0, 20]);
    const u = stalk.add(cap); stalk.delete(); cap.delete();
    return u;
  });
  const angles = overhangAngles(mesh);
  const under = [...angles].filter((a) => a > 80).length;
  assert.ok(under > 10, 'the underside of the cap overhangs');
  const best = autoOrient(mesh, { threshold: 45 });
  assert.ok(best.before.supported > 500, `standing up it needs support: ${best.before.supported}`);
  assert.ok(best.supported < best.before.supported * 0.1, `turned over it needs little: ${best.supported}`);
  // the cap ends up underneath: the turn takes +Z (the cap's top) down
  const up = [best.turn[2], best.turn[5], best.turn[8]];
  assert.ok(up[2] < -0.99, `turned over: ${up}`);
});

test('wall thickness by rays, and narrow painted details', async () => {
  const plate = await solidMesh((m) => m.Manifold.cube([30, 30, 0.3]).add(m.Manifold.cube([30, 2, 10])));
  const t = wallThickness(plate);
  const thin = thinFaces(plate, t, 0.4);
  assert.ok(thin.faces > 0 && Math.abs(thin.thinnest - 0.3) < 1e-3, `the 0.3 mm plate is thin: ${thin.thinnest}`);
  const index = new RayIndex(plate);
  const hit = index.hit(15, 15, 5, 0, 0, -1);
  assert.ok(hit && Math.abs(hit.t - 4.7) < 1e-4, `a ray down meets the plate: ${hit?.t}`);
  assert.equal(index.hit(15, 15, 50, 0, 0, 1), null);
  // a 20 mm square face with a 0.2 mm painted stripe and a 6 mm painted patch
  const n = 100, P: number[] = [], T: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) P.push((i * 20) / n, (j * 20) / n, 0);
  const fm: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i;
    T.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    const x = (i + 0.5) * 0.2, y = (j + 0.5) * 0.2;
    const c = x > 10 && x < 10.2 ? 1 : x > 2 && x < 8 && y > 2 && y < 8 ? 2 : 0;
    fm.push(c, c);
  }
  const square: IndexedMesh = { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
  const narrow = narrowDetails(square, fm, 0.4);
  assert.deepEqual(narrow.map((d) => d.colour), [1], 'only the stripe is too narrow');
  assert.ok(narrow[0].width < 0.4, `${narrow[0].width}`);
  assert.ok(narrowDetails(square, fm, 7).some((d) => d.colour === 2), 'the patch is under 7 mm');
});

test('hollowing keeps the outside and its paint, with walls and a drain hole', async () => {
  const cube = await solidMesh((m) => m.Manifold.cube([30, 30, 30]));
  const cells = insideCells(cube.positions, cube.triangles, [-1, -1, -1], 1, 32, 32, 32);
  assert.equal(cells.reduce((a, b) => a + b, 0), 30 * 30 * 30, 'the cells inside the cube');
  const fin = await makeWatertight(cube, null, { fillHollows: false, hollow: 2, drainHoles: 1, drainDiameter: 4 });
  const full = 27000, wall = full - 26 * 26 * 26;
  assert.ok(fin.volume > wall * 0.8 && fin.volume < wall * 1.3, `about ${wall} mm³ of wall left: ${fin.volume}`);
  assert.ok(fin.notes.some((t) => /Hollowed with 2 mm walls/.test(t)), fin.notes.join('; '));
  assert.ok(fin.notes.some((t) => /1 drain hole/.test(t)), fin.notes.join('; '));
  // the inside is BASE (colour 1); the outside keeps the cube's own faces
  const base = fin.source.filter((s) => s === BASE).length;
  assert.ok(base > 0 && fin.source.some((s) => s >= 0));
  const solid = await toManifold(fin.mesh);
  assert.equal(solid.genus(), 0, 'one hollow opened by one hole: still a sphere-like solid');
  solid.delete();
  const none = await makeWatertight(await solidMesh((m) => m.Manifold.cube([3, 3, 3])), null, { hollow: 2 });
  assert.ok(none.notes.some((t) => /no room inside/.test(t)));
});

test('joints placed by hand go where they are put, still checked for room', async () => {
  const box = await solidMesh((m) => m.Manifold.cube([40, 20, 20], true));
  const n: [number, number, number] = [0, 0, 1];
  const [e1, e2] = planeFrame(n);
  // two pegs at x = ±12 in the model, written in the plane's frame
  const at = (x: number, y: number): [number, number] => [e1[0] * x + e1[1] * y, e2[0] * x + e2[1] * y];
  const cutter = await Cutter.of(box, { solid: true });
  const section = cutter.section({ normal: n, point: [0, 0, 0], joint: { kind: 'pegs', diameter: 4 } }, 1.6);
  assert.equal(section.outline.length, 1);
  assert.ok(section.room.length >= 1 && section.auto.length === 2);
  cutter.dispose();
  const r = await cutModel(box, { cuts: [{ normal: n, point: [0, 0, 0], joint: { kind: 'pegs', diameter: 4, depth: 5, sites: [at(-12, 0), at(12, 0), at(19.5, 0)] } }], wall: 1.6 }, { solid: true });
  assert.equal(r.joints[0].placed, 2);
  assert.equal(r.joints[0].skipped, 1, 'the one at the edge has no room');
  // the pegs stand where they were put: the top piece has material at x = ±12 below the cut
  const top = r.pieces[0];
  const below = (x: number) => { const P = top.mesh.positions; for (let i = 0; i < P.length; i += 3) if (P[i + 2] < -1 && Math.abs(P[i] - x) < 2.5) return true; return false; };
  assert.ok(below(-12) && below(12), 'pegs at the places given');
  assert.ok(!below(0), 'none in the middle');
});

test('a model mirrored keeps its paint, turned the right way out', async () => {
  const { mesh, paint } = await stripedBox([{ to: 10, colour: 0 }, { to: 31, colour: 2 }], [10, 20, 30]);
  // a spot painted in part on the +x side
  paint.brush({ x: 10, y: 10, z: 15 }, 2, 1);
  const out = mirrorModel({ original: mesh.positions, triangles: mesh.triangles, uvs: null, vertexColours: null, faceMaterial: new Uint16Array(paint.count), faceGroup: new Uint32Array(paint.count), paint: { colour: paint.faceMaterial.slice(), codes: new Map(paint.codes) } }, mirror('x'));
  const solid = await toManifold(out.mesh);
  assert.ok(solid.volume() > 5999 && solid.volume() < 6001, `still a closed solid, the right way out: ${solid.volume()}`);
  solid.delete();
  const back = new PaintModel(out.mesh);
  back.restore(out.paint!.colour, out.paint!.codes);
  const a = paint.colourAreas(4), b = back.colourAreas(4);
  for (let c = 0; c < 4; c++) assert.ok(Math.abs(a[c] - b[c]) <= 0.03 * Math.max(a[c], 1) + 0.5, `colour ${c}: ${a[c]} then ${b[c]}`);
  // the spot went to the mirrored side
  let x = 0, k = 0;
  for (let f = 0; f < back.count; f++) if (back.codes.has(f) || back.faceMaterial[f] === 1) { x += back.centroids[f * 3]; k++; }
  assert.ok(k > 0 && x / k < 0, 'the spot is at −x now');
});

test('a plate shares one palette and keeps each object its own paint', async () => {
  const s = sharePalette([{ palette: [[255, 255, 255], [255, 0, 0]], names: ['White', ''] }, { palette: [[254, 255, 255], [0, 0, 255]], names: ['', 'Blue'] }]);
  assert.equal(s.palette.length, 3);
  assert.deepEqual(s.maps, [[0, 1], [0, 2]]);
  assert.deepEqual(s.names, ['White', '', 'Blue']);
  const r = remapPaint([0, 1, 1], new Map([[2, '1C']]), [3, 5]);
  assert.deepEqual([...r.faceMaterial.slice(0, 2)], [3, 5]);
  const cube = await solidMesh((m) => m.Manifold.cube([10, 20, 5]));
  const n = cube.triangles.length / 3;
  const items = [0, 1].map((i) => ({ name: `Box ${i}`, mesh: cube, faceMaterial: new Uint8Array(n).fill(i), codes: null, palette: [[255, 255, 255], [255, 0, 0]] as RGB[], names: [] }));
  const plate = plateObjects(items, [{ x: -20, y: 0, turned: false }, { x: 20, y: 0, turned: true }], [128, 128]);
  assert.equal(plate.palette.length, 2);
  assert.deepEqual(plate.objects[0].offset, [128 - 20 - 5, 128 - 10, 0]);
  assert.deepEqual(plate.objects[1].offset, [128 + 20 + 10, 128 - 5, 0], 'turned: its box is 20 × 10 the other way');
  assert.equal(plate.objects[1].faceMaterial![0], 1);
});
