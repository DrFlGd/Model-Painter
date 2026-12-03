import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWatertight, repairSolid, BASE, type RepairOp, type Repaired } from '../src/core/finish.ts';
import { mapFinished, mapRepaired, type FinishedModel } from '../src/core/finish-map.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { openEdges, type IndexedMesh } from '../src/core/mesh.ts';

// Repairs made one at a time on a model made watertight and painted since:
// each closes up, changes the volume as it should, and the paint, UVs and
// materials stay where they were on what it didn't touch.

type Box = [number, number, number, number, number, number];

/** Boxes (x0 y0 z0 x1 y1 z1) as one welded mesh each, faces outwards, cut into a grid of `n` × `n` squares a side. */
function boxes(n: number, ...list: Box[]): IndexedMesh {
  const P: number[] = [], T: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of list) {
    const lo = [x0, y0, z0], hi = [x1, y1, z1];
    const at = new Map<string, number>();
    const vertex = (p: number[]) => {
      const k = p.join(',');
      let v = at.get(k);
      if (v === undefined) { v = P.length / 3; at.set(k, v); P.push(p[0], p[1], p[2]); }
      return v;
    };
    for (let axis = 0; axis < 3; axis++) for (const side of [0, 1]) {
      const u = (axis + 1) % 3, w = (axis + 2) % 3;
      const id: number[] = [];
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
        const p = [0, 0, 0];
        p[axis] = side ? hi[axis] : lo[axis];
        p[u] = lo[u] + ((hi[u] - lo[u]) * i) / n;
        p[w] = lo[w] + ((hi[w] - lo[w]) * j) / n;
        id.push(vertex(p));
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const a = id[i * (n + 1) + j], b = id[i * (n + 1) + j + 1], c = id[(i + 1) * (n + 1) + j], d = id[(i + 1) * (n + 1) + j + 1];
        if (side) T.push(a, c, d, a, d, b); else T.push(a, d, c, a, b, d);
      }
    }
  }
  return { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
}

const uvAt = (x: number, y: number, z: number) => [x * 0.01 + z * 0.003, y * 0.01 - z * 0.005];

/** A model as opened: UVs that change evenly through space, two materials (left and right), two parts. */
function opened(mesh: IndexedMesh) {
  const n = mesh.triangles.length / 3;
  const uvs = new Float32Array(n * 6);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const v = mesh.triangles[t * 3 + k] * 3;
    const [u, w] = uvAt(mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]);
    uvs[t * 6 + k * 2] = u; uvs[t * 6 + k * 2 + 1] = w;
  }
  const faceMaterial = Uint16Array.from({ length: n }, (_, t) => (mesh.positions[mesh.triangles[t * 3] * 3] < 15 ? 0 : 1));
  const faceGroup = Uint32Array.from({ length: n }, (_, t) => (t < n / 2 ? 0 : 1));
  return { mesh, uvs, vertexColours: null, faceMaterial, faceGroup };
}

interface Painted { model: FinishedModel; paint: PaintModel }

/** The model made watertight, as the app makes it (finish-map), then painted: dabs that split triangles, and whole triangles. */
async function watertight(mesh: IndexedMesh, groups: ArrayLike<number> | null = null, settings = {}): Promise<Painted> {
  const fin = await makeWatertight(mesh, groups, settings);
  const model = mapFinished(opened(mesh), fin);
  closed(model.mesh);
  const paint = new PaintModel(model.mesh);
  paint.brush({ x: 13, y: 10, z: 20 }, 3, 1);
  paint.brush({ x: 20, y: 4, z: 14 }, 2.5, 2);
  paint.brush({ x: 5, y: 0, z: 1.5 }, 2, 3);
  paint.paintFaces([0, 5, 9], 2);
  assert.ok(paint.codes.size > 3, 'some triangles are painted in part');
  return { model, paint };
}

/** A repair on the painted model, and the result with everything carried over as the worker does. */
async function repair(p: Painted, op: RepairOp): Promise<{ r: Repaired; out: FinishedModel }> {
  const r = await repairSolid(p.model.mesh, op);
  const out = mapRepaired({
    mesh: p.model.mesh, uvs: p.model.uvs, vertexColours: null, faceMaterial: p.model.faceMaterial, faceGroup: p.model.faceGroup,
    paint: { colour: p.paint.faceMaterial, codes: p.paint.codes }, baseMaterial: 9,
  }, r);
  return { r, out };
}

function closed(mesh: IndexedMesh) {
  const { open, overused } = openEdges(mesh);
  assert.equal(open, 0, 'no open edges');
  assert.equal(overused, 0, 'no edge shared by more than two triangles');
}

/** Random points on a triangle, as corner weights. */
function* samples(count: number, seed = 1): Generator<[number, number, number]> {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < count; i++) {
    let a = rnd(), b = rnd();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    yield [1 - a - b, a, b];
  }
}

/**
 * The paint, UVs and materials of every triangle of the repair that is a piece
 * of one of the model's are the model's there; returns how many triangles kept
 * their split paint code as it was.
 */
function carried(p: Painted, r: Repaired, out: FinishedModel): number {
  const P = p.model.mesh.positions, T = p.model.mesh.triangles;
  const painted = new PaintModel(out.mesh);
  painted.restore(out.paint!.colour, out.paint!.codes);
  let wrong = 0, all = 0, copied = 0;
  const Q = out.mesh.positions, U = out.mesh.triangles;
  for (let t = 0; t < r.source.length; t++) {
    const s = r.source[t];
    if (s < 0) continue;
    assert.equal(out.faceMaterial[t], p.model.faceMaterial[s], `material of triangle ${t}`);
    assert.equal(out.faceGroup[t], p.model.faceGroup[s], `part of triangle ${t}`);
    if (p.paint.codes.has(s) && out.paint!.codes.get(t) === p.paint.codes.get(s)) copied++;
    for (const w of samples(20, t + 1)) {
      const q = painted.point(t, w);
      const a = T[s * 3] * 3, b = T[s * 3 + 1] * 3, c = T[s * 3 + 2] * 3;
      const e0 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e1 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const d = [q[0] - P[a], q[1] - P[a + 1], q[2] - P[a + 2]];
      const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
      const d00 = dot(e0, e0), d01 = dot(e0, e1), d11 = dot(e1, e1), d20 = dot(d, e0), d21 = dot(d, e1), den = d00 * d11 - d01 * d01;
      const bv = (d11 * d20 - d01 * d21) / den, bw = (d00 * d21 - d01 * d20) / den;
      all++;
      if (painted.colourAt(t, w) !== p.paint.colourAt(s, [1 - bv - bw, bv, bw])) wrong++;
    }
    // the UVs are the model's at every corner (they change evenly through space), bar on a triangle with no area
    // (manifold leaves a few: finish-map gives one the middle of its source's UVs)
    const x = [0, 1, 2].map((k) => U[t * 3 + k] * 3);
    const e0 = [0, 1, 2].map((d) => Q[x[1] + d] - Q[x[0] + d]), e1 = [0, 1, 2].map((d) => Q[x[2] + d] - Q[x[0] + d]);
    if (Math.hypot(e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]) < 1e-9) continue;
    for (let k = 0; k < 3; k++) {
      const v = U[t * 3 + k] * 3;
      const [u, w] = uvAt(Q[v], Q[v + 1], Q[v + 2]);
      assert.ok(Math.abs(out.uvs![t * 6 + k * 2] - u) < 1e-4 && Math.abs(out.uvs![t * 6 + k * 2 + 1] - w) < 1e-4, `uv of triangle ${t}`);
    }
  }
  assert.ok(all > 0);
  assert.ok(wrong / all < 0.01, `${wrong} of ${all} points changed colour`);
  return copied;
}

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a}, want ${b}`);

// two boxes pushed into each other: 2 × 8000 − 1000 mm³
const BODY: Box[] = [[0, 0, 0, 20, 20, 20], [10, 10, 10, 30, 30, 30]];

test('nothing to do: the model comes back as it was, paint and all', async () => {
  const p = await watertight(boxes(3, ...BODY));
  const { r, out } = await repair(p, { kind: 'removeLoose', percent: 5 });
  assert.equal(r.changed, false);
  assert.equal(r.remade, false);
  assert.equal(r.looseRemoved, 0);
  assert.ok(r.notes.some((n) => n.includes('No loose bits smaller than 5%')), r.notes.join(' / '));
  assert.equal(r.mesh.triangles.length, p.model.mesh.triangles.length);
  assert.deepEqual([...r.mesh.triangles], [...p.model.mesh.triangles]);
  assert.ok(r.source.every((s, i) => s === i), "each triangle its own source");
  near(r.volume, 15000, 1e-2, 'volume');
  assert.equal(r.shells, 1);
  // every split paint code copied as it was
  assert.equal(carried(p, r, out), p.paint.codes.size);
  assert.deepEqual([...out.paint!.colour], [...p.paint.faceMaterial]);
  // the mesh given back is a copy: handing it on leaves the model's alone
  assert.notEqual(r.mesh.positions, p.model.mesh.positions);
  // fill hollows on a model with none, and gaps where there are none, leave it as it was too
  const f = await repairSolid(p.model.mesh, { kind: 'fillHollows' });
  assert.equal(f.changed, false);
  assert.ok(f.notes.some((n) => n.includes('No hollows')), f.notes.join(' / '));
  const g = await repairSolid(p.model.mesh, { kind: 'closeGaps', width: 1 });
  // (closing rounds the inside corner where the boxes meet, so bridges are found there, but they add nothing)
  assert.equal(g.changed, false);
  assert.ok(g.notes.some((n) => n.includes('No gaps up to 1 mm')), g.notes.join(' / '));
});

test('remove loose bits: a small detached box goes, the rest and its paint stay', async () => {
  const p = await watertight(boxes(3, ...BODY, [40, 0, 0, 41, 1, 1]));
  near(signed(p.model.mesh), 15001, 1e-2, 'before');
  const { r, out } = await repair(p, { kind: 'removeLoose', percent: 1 });
  closed(r.mesh);
  assert.equal(r.changed, true);
  assert.equal(r.looseRemoved, 1);
  assert.equal(r.shells, 1);
  near(r.volume, 15000, 1e-2, 'volume');
  assert.ok(r.notes.some((n) => n.includes('1 loose bit smaller than 1%')), r.notes.join(' / '));
  assert.ok([...r.source].every((s) => s >= 0), 'nothing new');
  assert.ok(carried(p, r, out) > 0, 'split paint codes copied');
});

test('close gaps: a slit between two boxes is bridged', async () => {
  const p = await watertight(boxes(3, [0, 0, 0, 20, 20, 20], [20.6, 0, 0, 40.6, 20, 20]));
  const { r, out } = await repair(p, { kind: 'closeGaps', width: 1 });
  closed(r.mesh);
  assert.equal(r.shells, 1, r.notes.join(' / '));
  assert.ok(r.gapVolume > 20 * 20 * 0.6 * 0.5, `bridge ${r.gapVolume}`);
  assert.ok(r.volume > 16000 + 100, `volume ${r.volume}`);
  assert.ok(r.notes.some((n) => n.startsWith('Gaps up to 1 mm wide closed')), r.notes.join(' / '));
  assert.ok(r.source.some((s) => s < 0), 'the bridge is new');
  carried(p, r, out);
});

test('fill hollows: a hollow sealed inside, kept when the model was made, is filled', async () => {
  const walls: Box[] = [
    [0, 0, 0, 20, 20, 2], [0, 0, 18, 20, 20, 20],
    [0, 0, 0, 2, 20, 20], [18, 0, 0, 20, 20, 20],
    [0, 0, 0, 20, 2, 20], [0, 18, 0, 20, 20, 20],
  ];
  const mesh = boxes(2, ...walls);
  const groups = Uint16Array.from({ length: mesh.triangles.length / 3 }, (_, t) => Math.floor(t / 48));
  const p = await watertight(mesh, groups, { fillHollows: false });
  near(signed(p.model.mesh), 8000 - 4096, 1e-2, 'walls');
  const { r, out } = await repair(p, { kind: 'fillHollows' });
  closed(r.mesh);
  assert.equal(r.hollows, 1);
  near(r.volume, 8000, 1e-2, 'filled');
  assert.ok(r.notes.some((n) => n.includes('1 hollow sealed inside the model filled (4.1 cm³)')), r.notes.join(' / '));
  // the outside is all still there, as it was
  assert.ok([...r.source].every((s) => s >= 0));
  assert.ok(carried(p, r, out) > 0);
});

test('cut the bottom flat: less volume, the cut face new, the paint above it kept', async () => {
  const p = await watertight(boxes(3, ...BODY));
  const { r, out } = await repair(p, { kind: 'flatten', depth: 2 });
  closed(r.mesh);
  near(r.volume, 15000 - 20 * 20 * 2, 1e-2, 'volume');
  let low = Infinity;
  for (let i = 2; i < r.mesh.positions.length; i += 3) low = Math.min(low, r.mesh.positions[i]);
  near(low, 2, 1e-4, 'the bottom');
  assert.ok(r.notes.some((n) => n.startsWith('The bottom 2 mm cut off')), r.notes.join(' / '));
  assert.ok(carried(p, r, out) > 0);
  await assert.rejects(repairSolid(p.model.mesh, { kind: 'flatten', depth: 31 }), /would leave nothing/);
});

test('add a base: more volume, the base in its own material and colour 1', async () => {
  const p = await watertight(boxes(3, ...BODY));
  const { r, out } = await repair(p, { kind: 'base', shape: 'square', height: 2, margin: 1 });
  closed(r.mesh);
  assert.equal(r.shells, 1);
  // the base reaches 1 mm past the foot (the lowest tenth: the first box, 20 × 20), 2 mm thick, the model sunk 0.5 mm in
  near(r.volume, 15000 + 22 * 22 * 2.5 - 20 * 20 * 0.5, 1e-2, 'volume');
  assert.ok(r.notes.some((n) => n.startsWith('A square base 22.0 × 22.0 mm and 2 mm thick')), r.notes.join(' / '));
  let base = 0;
  for (let t = 0; t < r.source.length; t++) {
    if (r.source[t] !== BASE) continue;
    base++;
    assert.equal(out.faceMaterial[t], 9);
    assert.equal(out.paint!.colour[t], 0);
    assert.equal(out.faceGroup[t], 2, 'a part of its own');
  }
  assert.ok(base >= 10);
  assert.ok(carried(p, r, out) > 0);
});

test('hollow it out: less volume, the inside in the base material, the outside and its paint as they were', async () => {
  const p = await watertight(boxes(3, ...BODY));
  const { r, out } = await repair(p, { kind: 'hollow', wall: 2, drainHoles: 1, drainDiameter: 3 });
  closed(r.mesh);
  assert.ok(r.volume < 0.6 * 15000 && r.volume > 0.2 * 15000, `volume ${r.volume}`);
  assert.ok(r.notes.some((n) => n.startsWith('Hollowed with 2 mm walls (1 hollow, 1 drain hole 3 mm wide')), r.notes.join(' / '));
  assert.ok(r.source.some((s) => s === BASE));
  for (let t = 0; t < r.source.length; t++) if (r.source[t] === BASE) assert.equal(out.faceMaterial[t], 9);
  assert.ok(carried(p, r, out) > 0);
});

test('repairs one after another keep a hollow made before: loose bits and gaps leave it be', async () => {
  // a box with a loose bit, and one a slit away: hollowed with no drain holes, so the hollow is sealed in
  const p = await watertight(boxes(2, [0, 0, 0, 20, 20, 20], [20.6, 0, 0, 40.6, 20, 20], [60, 0, 0, 61, 1, 1]));
  const hollow = await repairSolid(p.model.mesh, { kind: 'hollow', wall: 2, drainHoles: 0, drainDiameter: 3 });
  closed(hollow.mesh);
  const shut = 16001 - hollow.volume;
  assert.ok(shut > 0.5 * 16000, `hollowed by ${shut}`);
  // the loose bit goes, the hollows stay
  const loose = await repairSolid(hollow.mesh, { kind: 'removeLoose', percent: 1 });
  closed(loose.mesh);
  assert.equal(loose.looseRemoved, 1, loose.notes.join(' / '));
  near(loose.volume, hollow.volume - 1, 1e-2, 'volume');
  assert.equal(loose.shells, 2);
  // the slit is bridged; the hollows aren't filled
  const gaps = await repairSolid(loose.mesh, { kind: 'closeGaps', width: 1 });
  closed(gaps.mesh);
  assert.equal(gaps.shells, 1, gaps.notes.join(' / '));
  assert.ok(gaps.volume - loose.volume < 20 * 20 * 3, `added ${gaps.volume - loose.volume}`);
  assert.ok(gaps.volume < 0.6 * 16000, `still hollow: ${gaps.volume}`);
  // filling hollows fills them
  const filled = await repairSolid(gaps.mesh, { kind: 'fillHollows' });
  assert.equal(filled.hollows, 2);
  assert.ok(filled.volume > 16000, `filled ${filled.volume}`);
});

test('a model that is no longer closed is made solid again first, and says so', async () => {
  const p = await watertight(boxes(3, ...BODY));
  // a triangle gone from the top of the second box (as a step might leave it)
  const T = p.model.mesh.triangles;
  let top = -1;
  for (let t = 0; t < T.length / 3 && top < 0; t++) if ([0, 1, 2].every((k) => p.model.mesh.positions[T[t * 3 + k] * 3 + 2] === 30)) top = t;
  const torn: IndexedMesh = { positions: p.model.mesh.positions, triangles: Uint32Array.from([...T.subarray(0, top * 3), ...T.subarray(top * 3 + 3)]) };
  assert.ok(openEdges(torn).open > 0);
  const r = await repairSolid(torn, { kind: 'removeLoose', percent: 1 });
  closed(r.mesh);
  assert.equal(r.remade, true);
  assert.equal(r.changed, true);
  assert.ok(r.notes[0].startsWith("The model wasn't a clean closed solid"), r.notes.join(' / '));
  near(r.volume, 15000, 1e-2, 'volume');
  // its triangles still come from the torn model's
  assert.ok(r.source.filter((s) => s >= 0).length > 0.9 * r.source.length);
  // a model whose triangles are apart (each its own corners) is joined up, not made again
  const apart: IndexedMesh = {
    positions: Float32Array.from([...T].flatMap((v) => [p.model.mesh.positions[v * 3], p.model.mesh.positions[v * 3 + 1], p.model.mesh.positions[v * 3 + 2]])),
    triangles: Uint32Array.from(T, (_, i) => i),
  };
  const a = await repairSolid(apart, { kind: 'flatten', depth: 1 });
  assert.equal(a.remade, false);
  closed(a.mesh);
  near(a.volume, 15000 - 400, 1e-2, 'volume');
});

function signed(mesh: IndexedMesh): number {
  const P = mesh.positions, T = mesh.triangles;
  let v = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

test('close the underside of a model made with open bottoms left open: as the one run would have', async () => {
  // two halves of a building, each open at the bottom and along the side tucked into the other (finish.test.ts)
  const a = boxes(1, [0, 0, 0, 12, 20, 10]), b = boxes(1, [8, 0, 0, 20, 20, 10]);
  const drop = (m: IndexedMesh, side: (x: number[]) => boolean) => {
    const T: number[] = [];
    for (let t = 0; t < m.triangles.length / 3; t++) {
      const c = [0, 1, 2].map((k) => [...m.positions.subarray(m.triangles[t * 3 + k] * 3, m.triangles[t * 3 + k] * 3 + 3)]);
      if (!c.every(side)) T.push(m.triangles[t * 3], m.triangles[t * 3 + 1], m.triangles[t * 3 + 2]);
    }
    return { positions: m.positions, triangles: Uint32Array.from(T) };
  };
  const half1 = drop(drop(a, (x) => x[2] === 0), (x) => x[0] === 12), half2 = drop(drop(b, (x) => x[2] === 0), (x) => x[0] === 8);
  const P = [...half1.positions, ...half2.positions], off = half1.positions.length / 3;
  const model: IndexedMesh = { positions: Float32Array.from(P), triangles: Uint32Array.from([...half1.triangles, ...[...half2.triangles].map((v) => v + off)]) };
  const one = await makeWatertight(model, null);
  near(one.volume, 4000, 1e-2, 'one run');
  const left = await makeWatertight(model, null, { capBottoms: false });
  assert.ok(left.volume < 2000, `left open: ${left.volume}`);
  const r = await repairSolid(mapFinished(opened(model), left).mesh, { kind: 'closeUnderside', fill: true });
  closed(r.mesh);
  near(r.volume, one.volume, 1e-2, 'closed after');
  assert.ok(r.notes.some((n) => n.includes('open underside closed with a floor')), r.notes.join(' / '));
  // on the model made with them closed, there's nothing left to do
  const again = await repairSolid(one.mesh, { kind: 'closeUnderside', fill: true });
  assert.equal(again.changed, false, again.notes.join(' / '));
  // a piece stopping just above the bottom is carried down
  const hover = await makeWatertight(boxes(1, [0, 0, 0, 10, 10, 10], [20, 0, 0.8, 30, 10, 10]), null, { capBottoms: false });
  const down = await repairSolid(hover.mesh, { kind: 'closeUnderside', fill: false });
  assert.ok(down.notes.some((n) => n.includes('1 piece stopping just above the bottom carried down')), down.notes.join(' / '));
  near(down.volume, 2000, 0.5, 'carried down');
});
