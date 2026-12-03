import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWatertight, gapCell, narrowestGap, BASE, capTriangles, facesDown, finishGroups } from '../src/core/finish.ts';
import { openEdges, type IndexedMesh } from '../src/core/mesh.ts';

type Box = [number, number, number, number, number, number];

/** Boxes (x0 y0 z0 x1 y1 z1) as one mesh, faces outwards, each box its own vertices. */
function boxes(...list: Box[]): IndexedMesh {
  const P: number[] = [], T: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of list) {
    const b = P.length / 3;
    for (let i = 0; i < 8; i++) P.push(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0);
    // two triangles per side, wound outwards
    const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    for (const [a, c, d, e] of quads) T.push(b + a, b + c, b + d, b + a, b + d, b + e);
  }
  return { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
}

/** The mesh without some of its triangles. */
function without(mesh: IndexedMesh, drop: number[]): IndexedMesh {
  const T: number[] = [];
  for (let f = 0; f < mesh.triangles.length / 3; f++) if (!drop.includes(f)) T.push(mesh.triangles[f * 3], mesh.triangles[f * 3 + 1], mesh.triangles[f * 3 + 2]);
  return { positions: mesh.positions, triangles: Uint32Array.from(T) };
}

function closed(mesh: IndexedMesh) {
  const { open, overused } = openEdges(mesh);
  assert.equal(open, 0, 'no open edges');
  assert.equal(overused, 0, 'no edge shared by more than two triangles');
}

/** Every triangle that says it came from one of the model's lies in that triangle's plane, within `tol`. */
function inPlane(model: IndexedMesh, out: IndexedMesh, source: Int32Array, tol = 1e-3) {
  const P = model.positions, T = model.triangles, Q = out.positions, U = out.triangles;
  let checked = 0;
  for (let t = 0; t < source.length; t++) {
    const s = source[t];
    if (s < 0) continue;
    const a = T[s * 3] * 3, b = T[s * 3 + 1] * 3, c = T[s * 3 + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    for (let k = 0; k < 3; k++) {
      const q = U[t * 3 + k] * 3;
      const d = ((Q[q] - P[a]) * n[0] + (Q[q + 1] - P[a + 1]) * n[1] + (Q[q + 2] - P[a + 2]) * n[2]) / l;
      assert.ok(Math.abs(d) < tol, `triangle ${t} lies ${d} off the plane of the model's triangle ${s}`);
    }
    checked++;
  }
  return checked;
}

test('overlapping parts become one solid: only the outside stays, every piece of it from the model', async () => {
  const model = boxes([0, 0, 0, 20, 20, 20], [10, 10, 10, 30, 30, 30]);
  const r = await makeWatertight(model, null);
  closed(r.mesh);
  assert.equal(r.shells, 1);
  assert.ok(Math.abs(r.volume - (2 * 8000 - 1000)) < 1e-3, `volume ${r.volume}`);
  assert.ok(r.notes.some((n) => n.includes('2 parts joined')), r.notes.join(' / '));
  // nothing finishing made: every triangle is a piece of one of the model's, in its plane
  assert.ok([...r.source].every((s) => s >= 0));
  assert.equal(inPlane(model, r.mesh, r.source), r.source.length);
});

test('a part with a small opening is closed flat; an open sheet is thickened', async () => {
  // a box without its top: the opening is a sixth of it, closed with a fan
  const open = without(boxes([0, 0, 0, 20, 20, 20]), [2, 3]);
  const a = await makeWatertight(open, null);
  closed(a.mesh);
  assert.ok(Math.abs(a.volume - 8000) < 1e-3, `volume ${a.volume}`);
  assert.ok(a.notes.some((n) => n.includes('openings, closed flat')), a.notes.join(' / '));
  assert.ok(a.source.some((s) => s < 0), 'the lid is new');
  inPlane(open, a.mesh, a.source);
  // one side of a box alone: a sheet, made 1.5 mm thick
  const sheet = without(boxes([0, 0, 0, 20, 20, 20]), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const b = await makeWatertight(sheet, null, { sheet: 1.5 });
  closed(b.mesh);
  assert.ok(Math.abs(b.volume - 400 * 1.5) < 1, `volume ${b.volume}`);
  assert.ok(b.notes.some((n) => n.includes('thickened to 1.5 mm')), b.notes.join(' / '));
  // the front and back are the model's triangles, the strip round the edge new
  assert.ok(b.source.some((s) => s >= 0) && b.source.some((s) => s < 0));
});

test('solids that touch along an edge are taken apart there, not rebuilt from voxels', async () => {
  const r = await makeWatertight(boxes([0, 0, 0, 10, 10, 10], [10, 10, 0, 20, 20, 10]), null);
  assert.ok(!r.notes.some((n) => n.includes('voxels')), r.notes.join(' / '));
  assert.ok(Math.abs(r.volume - 2000) < 1e-3, `volume ${r.volume}`);
  assert.ok([...r.source].every((s) => s >= 0));
});

test('a hollow sealed inside the model is filled', async () => {
  // six walls 2 mm thick, overlapping at the edges: a closed box with air inside
  const walls: Box[] = [
    [0, 0, 0, 20, 20, 2], [0, 0, 18, 20, 20, 20],
    [0, 0, 0, 2, 20, 20], [18, 0, 0, 20, 20, 20],
    [0, 0, 0, 20, 2, 20], [0, 18, 0, 20, 20, 20],
  ];
  // each wall its own sub-mesh, as a game model's parts are: they overlap where they meet, sharing edges
  const groups = Uint16Array.from({ length: 72 }, (_, t) => Math.floor(t / 12));
  const kept = await makeWatertight(boxes(...walls), groups, { fillHollows: false });
  assert.ok(Math.abs(kept.volume - (8000 - 16 * 16 * 16)) < 1e-2, `walls ${kept.volume}`);
  assert.equal(kept.hollows, 0);
  const r = await makeWatertight(boxes(...walls), groups);
  closed(r.mesh);
  assert.equal(r.hollows, 1);
  assert.ok(Math.abs(r.volume - 8000) < 1e-2, `filled ${r.volume}`);
  assert.ok(r.notes.some((n) => n.includes('1 hollow sealed inside the model filled (4.1 cm³)')), r.notes.join(' / '));
});

test('a narrow gap is bridged, and the bridge stays inside the gap', async () => {
  const model = boxes([0, 0, 0, 20, 20, 20], [20.6, 0, 0, 40.6, 20, 20]);
  const apart = await makeWatertight(model, null);
  assert.equal(apart.shells, 2);
  assert.ok(apart.notes.some((n) => n.includes("2 separate pieces")));
  const r = await makeWatertight(model, null, { closeGaps: 1 });
  closed(r.mesh);
  assert.equal(r.shells, 1, r.notes.join(' / '));
  assert.ok(r.gapVolume > 20 * 20 * 0.6 * 0.5, `bridge ${r.gapVolume}`);
  // nothing outside the boxes' outline (bar the bridge's rounding)
  const P = r.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    assert.ok(P[i] > -0.2 && P[i] < 40.8 && P[i + 1] > -0.2 && P[i + 1] < 20.2 && P[i + 2] > -0.2 && P[i + 2] < 20.2, `vertex at ${P[i]}, ${P[i + 1]}, ${P[i + 2]}`);
  }
  assert.ok(r.notes.some((n) => n.startsWith('Gaps up to 1 mm wide closed')), r.notes.join(' / '));
  // too narrow a gap for the model's size is refused with what can be done
  assert.equal(gapCell([2000, 2000, 2000], 0.1), null);
  assert.ok(narrowestGap([2000, 2000, 2000]) > 0.1);
});

test('loose bits smaller than a share of the model are removed', async () => {
  const model = boxes([0, 0, 0, 20, 20, 20], [40, 0, 0, 41, 1, 1], [40, 10, 0, 50, 20, 10]);
  const r = await makeWatertight(model, null, { loose: 1 });
  closed(r.mesh);
  assert.equal(r.looseRemoved, 1);
  assert.equal(r.shells, 2);
  assert.ok(Math.abs(r.volume - 9000) < 1e-3, `volume ${r.volume}`);
});

test('a broken part is rebuilt from voxels', async () => {
  // a box with one side twice over and an extra triangle hanging off an edge: no clean surface
  const base = boxes([0, 0, 0, 20, 20, 20]);
  const T = Array.from(base.triangles);
  const P = Array.from(base.positions);
  T.push(T[0], T[1], T[2]);
  P.push(10, -10, 0);
  T.push(T[3], T[4], P.length / 3 - 1);
  const r = await makeWatertight({ positions: Float32Array.from(P), triangles: Uint32Array.from(T) }, null);
  closed(r.mesh);
  assert.ok(r.notes.some((n) => n.includes('rebuilt from voxels')), r.notes.join(' / '));
  assert.ok(r.volume > 6000 && r.volume < 11000, `volume ${r.volume}`);
});

test('the bottom is cut flat, and a base added under the foot', async () => {
  const box = boxes([0, 0, 0, 10, 10, 10]);
  const cut = await makeWatertight(box, null, { flatten: 2 });
  closed(cut.mesh);
  assert.ok(Math.abs(cut.volume - 800) < 1e-3, `cut ${cut.volume}`);
  assert.ok(cut.notes.some((n) => n.startsWith('The bottom 2 mm cut off')));
  await assert.rejects(makeWatertight(box, null, { flatten: 12 }), /would leave nothing/);
  // a round base round the foot (a 10 mm square: 14.1 mm across) with 3 mm to spare, 3 mm thick, the box sunk 0.5 mm into it
  const round = await makeWatertight(box, null, { base: 'round', baseHeight: 3, baseMargin: 3 });
  closed(round.mesh);
  assert.equal(round.shells, 1);
  const r = Math.hypot(5, 5) + 3;
  const segments = Math.max(48, Math.min(256, Math.round((2 * Math.PI * r) / 0.6)));
  const disc = 0.5 * segments * r * r * Math.sin((2 * Math.PI) / segments);
  assert.ok(Math.abs(round.volume - (disc * 3.5 + 1000 - 50)) < 0.1, `round ${round.volume}`);
  assert.ok(round.source.some((s) => s === BASE) && round.source.some((s) => s >= 0));
  let low = Infinity;
  for (let i = 2; i < round.mesh.positions.length; i += 3) low = Math.min(low, round.mesh.positions[i]);
  assert.ok(Math.abs(low + 3) < 1e-4, `the base's bottom at ${low}`);
  assert.ok(round.notes.some((n) => n.startsWith('A round base 20.1 mm across and 3 mm thick')), round.notes.join(' / '));
  const square = await makeWatertight(box, null, { base: 'square', baseHeight: 2, baseMargin: 1 });
  closed(square.mesh);
  assert.ok(Math.abs(square.volume - (12 * 12 * 2.5 + 1000 - 50)) < 1e-3, `square ${square.volume}`);
});

/**
 * A prism standing on the floor with no bottom, as games leave buildings: its outline `ring` (x, y, counter-
 * clockwise from above, each corner's z given, so the bottom rim can be uneven), `h` tall, a lid on top.
 */
function openPrism(ring: [number, number, number][], h: number): IndexedMesh {
  const n = ring.length, P: number[] = [], T: number[] = [];
  for (const [x, y, z] of ring) P.push(x, y, z);
  for (const [x, y] of ring) P.push(x, y, h);
  const c = ring.reduce((s, [x, y]) => [s[0] + x / n, s[1] + y / n], [0, 0]);
  P.push(c[0], c[1], h);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    T.push(i, j, n + j, i, n + j, n + i); // the side, facing out
    T.push(n + i, n + j, 2 * n); // the lid, facing up
  }
  return { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
}

const star = (points: number, outer: number, inner: number, z = (_i: number) => 0): [number, number, number][] =>
  Array.from({ length: points * 2 }, (_, i) => { const r = i % 2 ? inner : outer, a = (i / (points * 2)) * Math.PI * 2; return [r * Math.cos(a), r * Math.sin(a), z(i)]; });

test('an open bottom is capped flat along its outline; one facing up is left to the rest', async () => {
  // a low box with no bottom: the opening is half of what's left, so without capping it's an open surface
  const low = without(boxes([0, 0, 0, 20, 20, 5]), [0, 1]);
  const a = await makeWatertight(low, null);
  closed(a.mesh);
  assert.ok(Math.abs(a.volume - 2000) < 1e-3, `volume ${a.volume}`);
  assert.ok(a.notes.some((n) => n.includes('1 opening facing down closed flat')), a.notes.join(' / '));
  assert.ok(!a.notes.some((n) => n.includes('thickened')), a.notes.join(' / '));
  inPlane(low, a.mesh, a.source);
  // the cap adds no corner of its own: the bottom is the outline's, flat at z = 0
  let lowest = Infinity;
  for (let v = 0; v < a.mesh.positions.length / 3; v++) lowest = Math.min(lowest, a.mesh.positions[v * 3 + 2]);
  assert.ok(Math.abs(lowest) < 1e-6, `lowest ${lowest}`);
  // turned off, it's thickened as an open surface, as before
  const off = await makeWatertight(low, null, { capBottoms: false });
  assert.ok(off.volume < 1500 && off.notes.some((n) => n.includes('thickened')), `${off.volume} ${off.notes.join(' / ')}`);
  // the same box with no top: that opening faces up, so it isn't capped
  const up = await makeWatertight(without(boxes([0, 0, 0, 20, 20, 5]), [2, 3]), null);
  assert.ok(!up.notes.some((n) => n.includes('facing down')), up.notes.join(' / '));
  assert.ok(up.volume < 1500, `volume ${up.volume}`);
});

test('a building of overlapping shells, each open at the bottom, becomes one solid', async () => {
  // a body and two pylons pushed into it, as a StarCraft II building is made
  const body = without(boxes([0, 0, 0, 30, 20, 12]), [0, 1]);
  const left = without(boxes([-6, 4, 0, 4, 16, 18]), [0, 1]);
  const right = without(boxes([26, 4, 0, 36, 16, 18]), [0, 1]);
  const P: number[] = [], T: number[] = [];
  for (const m of [body, left, right]) {
    const b = P.length / 3;
    P.push(...m.positions);
    for (const t of m.triangles) T.push(t + b);
  }
  const r = await makeWatertight({ positions: Float32Array.from(P), triangles: Uint32Array.from(T) }, null);
  closed(r.mesh);
  assert.equal(r.shells, 1);
  const want = 30 * 20 * 12 + 2 * (10 * 12 * 18) - 2 * (4 * 12 * 12);
  assert.ok(Math.abs(r.volume - want) < 1e-2, `volume ${r.volume}, want ${want}`);
  assert.ok(r.notes.some((n) => n.includes('3 openings facing down closed flat on 3 parts')), r.notes.join(' / '));
});

test('an uneven, star-shaped rim is capped without spikes', async () => {
  const ring = star(8, 12, 5, (i) => (i % 3) * 0.3); // a rim that rises and falls by up to 0.6 mm
  const r = await makeWatertight(openPrism(ring, 10), null);
  closed(r.mesh);
  assert.ok(r.notes.some((n) => n.includes('1 opening facing down closed flat')), r.notes.join(' / '));
  let lowest = Infinity;
  for (let v = 0; v < r.mesh.positions.length / 3; v++) lowest = Math.min(lowest, r.mesh.positions[v * 3 + 2]);
  assert.ok(lowest > -1e-6, `nothing below the rim: lowest ${lowest}`);
});

test('caps follow the outline: ear clipping a concave shape, and which openings face down', () => {
  // an L-shaped opening in the bottom of a surface facing out: its open edge runs counter-clockwise seen from above
  const L: [number, number][] = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]];
  const P = Float32Array.from(L.flatMap(([x, y]) => [x, y, 0]));
  const loop = [0, 1, 2, 3, 4, 5];
  assert.ok(facesDown(P, loop));
  const tris = capTriangles(P, loop)!;
  assert.equal(tris.length, 4 * 3);
  let total = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const z = (P[b * 3] - P[a * 3]) * (P[c * 3 + 1] - P[a * 3 + 1]) - (P[b * 3 + 1] - P[a * 3 + 1]) * (P[c * 3] - P[a * 3]);
    assert.ok(z < 0, 'each triangle faces down');
    total -= z / 2;
  }
  assert.ok(Math.abs(total - 300) < 1e-6, `area ${total}`);
  // the same opening the other way round faces up; one tipped 60° from flat faces sideways
  assert.ok(!facesDown(P, [5, 4, 3, 2, 1, 0]));
  const tipped = Float32Array.from([[0, 0], [10, 0], [10, 10], [0, 10]].flatMap(([x, y]) => [x, y * 0.5, y * Math.sin(Math.PI / 3)]));
  assert.ok(!facesDown(tipped, [0, 1, 2, 3]));
  // a ragged edge far from any plane (a cape's hem) isn't an opening to cap
  const ragged = Float32Array.from([0, 0, 0, 10, 0, 8, 10, 10, 0, 0, 10, 8]);
  assert.ok(!facesDown(ragged, [0, 1, 2, 3]));
  assert.ok(facesDown(Float32Array.from([0, 0, 0, 10, 0, 0.5, 10, 10, 0, 0, 10, 0.5]), [0, 1, 2, 3]), 'a slightly uneven rim still is');
});

test('a tube open at both ends gets its bottom capped and its top closed; a flat sheet lying face up is thickened', async () => {
  const tube = await makeWatertight(without(boxes([0, 0, 0, 10, 10, 18]), [0, 1, 2, 3]), null);
  closed(tube.mesh);
  assert.ok(Math.abs(tube.volume - 1800) < 1e-3, `volume ${tube.volume}`);
  assert.ok(tube.notes.some((n) => n.includes('1 opening facing down closed flat')), tube.notes.join(' / '));
  // only the top of a box: its edge faces down seen from below, but a cap would shut nothing in
  const sheet = await makeWatertight(without(boxes([0, 0, 0, 20, 20, 20]), [0, 1, 4, 5, 6, 7, 8, 9, 10, 11]), null, { sheet: 1.5 });
  closed(sheet.mesh);
  assert.ok(Math.abs(sheet.volume - 400 * 1.5) < 1, `volume ${sheet.volume}`);
  assert.ok(!sheet.notes.some((n) => n.includes('facing down')), sheet.notes.join(' / '));
});

/** Meshes as one, each keeping its own vertices. */
function joined(...meshes: IndexedMesh[]): IndexedMesh {
  const P: number[] = [], T: number[] = [];
  for (const m of meshes) {
    const b = P.length / 3;
    P.push(...m.positions);
    for (const t of m.triangles) T.push(t + b);
  }
  return { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
}

/** The area of the result's triangles facing straight down at its lowest height. */
function bottomArea(mesh: IndexedMesh): number {
  const P = mesh.positions, T = mesh.triangles;
  let z0 = Infinity;
  for (let v = 0; v < P.length / 3; v++) z0 = Math.min(z0, P[v * 3 + 2]);
  let total = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    if (Math.max(P[a + 2], P[b + 2], P[c + 2]) > z0 + 1e-3) continue;
    const nz = (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
    if (nz < 0) total += -nz / 2;
  }
  return total;
}

test('shells that only close up together get a floor, and the inside under their roof is filled', async () => {
  // two halves of a building, each open at the bottom and along the side tucked into the other (as the
  // dome and plates of a StarCraft II building are): neither has an opening of its own to cap
  const a = without(boxes([0, 0, 0, 12, 20, 10]), [0, 1, 10, 11]);
  const b = without(boxes([8, 0, 0, 20, 20, 10]), [0, 1, 8, 9]);
  const model = joined(a, b);
  const off = await makeWatertight(model, null, { capBottoms: false });
  assert.ok(off.volume < 2000, `without it, two shells: volume ${off.volume}`);
  const r = await makeWatertight(model, null);
  closed(r.mesh);
  assert.equal(r.shells, 1);
  assert.ok(r.notes.some((n) => n.includes('open underside closed with a floor')), r.notes.join(' / '));
  assert.ok(r.volume > 0.9 * 4000 && r.volume <= 4000 + 1e-3, `volume ${r.volume}`);
  assert.ok(bottomArea(r.mesh) > 0.95 * 400, `bottom ${bottomArea(r.mesh)}`);
  // nothing of it outside the building
  const P = r.mesh.positions;
  for (let v = 0; v < P.length / 3; v++) {
    assert.ok(P[v * 3] > -1e-3 && P[v * 3] < 20 + 1e-3 && P[v * 3 + 1] > -1e-3 && P[v * 3 + 1] < 20 + 1e-3 && P[v * 3 + 2] < 10 + 1e-3, `corner ${v} outside`);
  }
  // kept hollow when hollows aren't filled: the floor alone
  const hollow = await makeWatertight(model, null, { fillHollows: false });
  closed(hollow.mesh);
  assert.ok(hollow.volume < 0.6 * 4000 && bottomArea(hollow.mesh) > 0.95 * 400, `volume ${hollow.volume}, bottom ${bottomArea(hollow.mesh)}`);
});

test('no floor where nothing roofs the space: a ring lying flat keeps its hole', async () => {
  const ring = boxes([0, 0, 0, 30, 5, 4], [0, 25, 0, 30, 30, 4], [0, 0, 0, 5, 30, 4], [25, 0, 0, 30, 30, 4]);
  const r = await makeWatertight(ring, Uint32Array.from({ length: 48 }, (_, f) => Math.floor(f / 12)));
  assert.ok(Math.abs(r.volume - (900 - 400) * 4) < 1e-2, `volume ${r.volume}`);
  assert.ok(!r.notes.some((n) => n.includes('floor')), r.notes.join(' / '));
});

test('a piece stopping just above the bottom is carried down to it', async () => {
  const r = await makeWatertight(boxes([0, 0, 0, 10, 10, 10], [20, 0, 0.8, 30, 10, 10]), null);
  closed(r.mesh);
  assert.ok(r.notes.some((n) => n.includes('1 piece stopping just above the bottom carried down')), r.notes.join(' / '));
  let low = Infinity;
  for (let v = 0; v < r.mesh.positions.length / 3; v++) if (r.mesh.positions[v * 3] > 15) low = Math.min(low, r.mesh.positions[v * 3 + 2]);
  assert.ok(Math.abs(low) < 1e-6, `lowest of the second box ${low}`);
  assert.ok(Math.abs(r.volume - 2000) < 0.5, `volume ${r.volume}`);
  // standing on the bottom already, nothing changes
  const both = await makeWatertight(boxes([0, 0, 0, 10, 10, 10], [20, 0, 0, 30, 10, 8]), null);
  assert.ok(!both.notes.some((n) => n.includes('carried down')), both.notes.join(' / '));
  assert.ok(Math.abs(both.volume - 1800) < 1e-2, `volume ${both.volume}`);
});

test('pieces of one mesh told apart by material keep their detail when they tangle', async () => {
  // a box, and a panel of another material laid along one of its top edges, running the same way as the
  // box's triangle there (as a glowing panel on a building does): the edge has three triangles
  const box = boxes([0, 0, 0, 10, 10, 10]);
  const P = [...box.positions, 5, -5, 15];
  const T = [...box.triangles, 4, 5, 8];
  const model = { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
  const materials = [...new Array(12).fill(0), 1];
  const together = await makeWatertight(model, null);
  assert.ok(together.notes.some((n) => n.includes('rebuilt from voxels')), together.notes.join(' / '));
  const groups = finishGroups(new Uint32Array(13), materials);
  assert.deepEqual([...new Set(groups)], [0, 1]);
  const r = await makeWatertight(model, groups);
  assert.ok(!r.notes.some((n) => n.includes('voxels')), r.notes.join(' / '));
  // the box's own sides are all still there, from its triangles
  assert.ok([...r.source].filter((f) => f >= 0 && f < 12).length >= 12);
  assert.ok(r.volume > 1000 - 1e-3, `volume ${r.volume}`);
});

test('slivers with next to no volume are removed, not left as separate pieces', async () => {
  const r = await makeWatertight(boxes([0, 0, 0, 10, 10, 10], [20, 0, 0, 20.1, 0.1, 0.1]), null, { capBottoms: false });
  closed(r.mesh);
  assert.equal(r.shells, 1);
  assert.ok(r.notes.some((n) => n.includes('1 sliver with no volume')), r.notes.join(' / '));
  assert.ok(Math.abs(r.volume - 1000) < 1e-3, `volume ${r.volume}`);
});

// a closed box with air inside: six walls 2 mm thick, each its own sub-mesh, overlapping at the edges (8000 − 4096 mm³)
const WALLS: Box[] = [
  [0, 0, 0, 20, 20, 2], [0, 0, 18, 20, 20, 20],
  [0, 0, 0, 2, 20, 20], [18, 0, 0, 20, 20, 20],
  [0, 0, 0, 20, 2, 20], [0, 18, 0, 20, 20, 20],
];
const byBox = (n: number) => Uint16Array.from({ length: n * 12 }, (_, t) => Math.floor(t / 12));

test('a hollow kept inside is not one of the separate pieces', async () => {
  const r = await makeWatertight(boxes(...WALLS), byBox(6), { fillHollows: false });
  closed(r.mesh);
  assert.ok(Math.abs(r.volume - (8000 - 4096)) < 1e-2, `volume ${r.volume}`);
  assert.equal(r.shells, 1);
  assert.ok(!r.notes.some((n) => n.includes('separate pieces')), r.notes.join(' / '));
});

test('removing loose bits leaves a hollow kept inside as it is', async () => {
  const r = await makeWatertight(boxes(...WALLS, [40, 0, 0, 41, 1, 1]), byBox(7), { fillHollows: false, loose: 1 });
  closed(r.mesh);
  assert.equal(r.looseRemoved, 1, r.notes.join(' / '));
  assert.ok(Math.abs(r.volume - (8000 - 4096)) < 1e-2, `volume ${r.volume}`);
  assert.ok(r.notes.some((n) => n.includes('1 loose bit smaller than 1%')), r.notes.join(' / '));
});

test('removing a sliver leaves a hollow kept inside as it is', async () => {
  const r = await makeWatertight(boxes(...WALLS, [30, 0, 0, 30.1, 0.1, 0.1]), byBox(7), { fillHollows: false, capBottoms: false });
  closed(r.mesh);
  assert.ok(r.notes.some((n) => n.includes('1 sliver with no volume')), r.notes.join(' / '));
  assert.ok(Math.abs(r.volume - (8000 - 4096)) < 1e-2, `volume ${r.volume}`);
  assert.equal(r.shells, 1);
});
