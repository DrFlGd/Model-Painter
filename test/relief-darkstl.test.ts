// The Relief tab's Mesh and Displace engine against Dark STL's own:
// fixtures/relief_darkstl.py ran Dark STL's subdivide.py, seams.py,
// integrate.py, room.py and textures/heightmap.py on small models and wrote
// what it started from and what came out to fixtures/relief-darkstl.json; the
// same steps run here on the same input and are compared.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { RMesh } from '../src/core/relief/rmesh.ts';
import { faceNormals, signedVolume, uniqueEdges, edgeLengths, vertexNormals } from '../src/core/relief/rmesh.ts';
import { subdivideMaxEdge, subdivideToVertexCount } from '../src/core/relief/subdivide.ts';
import { seamConsistentHeights } from '../src/core/relief/seams.ts';
import { integrateOnMesh } from '../src/core/relief/integrate.ts';
import { normalSlopes, slopeBias, integrateSlopes, gaussian, heightFromNormalMap, sampleBicubic, sampleBilinear, median, type Grid } from '../src/core/relief/maps.ts';
import { measureRoom, keepThinParts, thickness } from '../src/core/relief/room.ts';

const ref = JSON.parse(readFileSync(new URL('./fixtures/relief-darkstl.json', import.meta.url), 'utf8'));

interface Dumped { v: number[]; f: number[]; uv: number[] | null; n: number[] | null; mat: number[] }
const meshOf = (d: Dumped): RMesh => ({
  positions: Float64Array.from(d.v), triangles: Uint32Array.from(d.f),
  uvs: d.uv ? Float32Array.from(d.uv) : null, normals: d.n ? Float32Array.from(d.n) : null,
  material: Int32Array.from(d.mat), group: new Int32Array(d.mat.length), parent: null, bary: null,
});

function stats(m: RMesh) {
  const P = m.positions, n = P.length / 3;
  const sum = [0, 0, 0];
  let sq = 0;
  for (let i = 0; i < n * 3; i++) { sum[i % 3] += P[i]; sq += P[i] * P[i]; }
  const e = edgeLengths(P, uniqueEdges(m.triangles, n).edges);
  return { vertices: n, faces: m.triangles.length / 3, volume: signedVolume(P, m.triangles), sum, sq, edgeMax: Math.max(...e), edgeMedian: median(e) };
}
const radial = (m: RMesh) => { const r: number[] = []; for (let v = 0; v < m.positions.length / 3; v++) r.push(Math.hypot(m.positions[v * 3], m.positions[v * 3 + 1])); return r; };
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs Dark STL's ${b}`);

function sameStats(m: RMesh, want: any, what: string, rel = 1e-9, layout = true) {
  const s = stats(m);
  assert.equal(s.vertices, want.vertices, `${what}: vertices`);
  // a split on the open border adds one face, inside two: on an open mesh the face count too follows the choice
  if (layout) assert.equal(s.faces, want.faces, `${what}: faces`);
  else near(s.faces, want.faces, 0.01 * want.faces, `${what}: faces`);
  near(s.volume, want.volume, (layout ? rel : 1e-4) * Math.abs(want.volume) + 1e-12, `${what}: volume`);
  // which of several equally long edges a last partial pass splits is numpy's argpartition's arbitrary choice
  if (layout) {
    for (let d = 0; d < 3; d++) near(s.sum[d], want.sum[d], rel * Math.max(1, Math.abs(want.sum[d])) * 10, `${what}: sum ${d}`);
    near(s.sq, want.sq, rel * want.sq, `${what}: sum of squares`);
  }
  near(s.edgeMax, want.edge_max, rel * want.edge_max, `${what}: longest edge`);
  near(s.edgeMedian, want.edge_median, rel * want.edge_median, `${what}: median edge`);
}

test('subdivision to a longest edge: the same mesh as Dark STL makes, flat and smooth', () => {
  const cube = meshOf(ref.meshes.cube), tube = meshOf(ref.meshes.tube), capped = meshOf(ref.meshes.capped);
  sameStats(subdivideMaxEdge(cube, 0.1), ref.subdivide['cube_0.1'], 'cube');
  sameStats(subdivideMaxEdge(cube, 0.1, { smooth: 0.5 }), ref.subdivide['cube_0.1_smooth'], 'cube, smooth');
  const flat = subdivideMaxEdge(tube, 0.004);
  sameStats(flat, ref.subdivide.tube_flat, 'tube');
  near(Math.min(...radial(flat)), ref.subdivide.tube_flat.rmin, 1e-12, 'tube: radius');
  const round = subdivideMaxEdge(tube, 0.004, { smooth: 0.5 });
  sameStats(round, ref.subdivide.tube_round, 'tube, smooth', 1e-7);
  near(Math.min(...radial(round)), ref.subdivide.tube_round.rmin, 1e-9, 'tube, smooth: radius');
  const rim = subdivideMaxEdge(capped, 0.004, { smooth: 0.5 });
  sameStats(rim, ref.subdivide.capped_round, 'capped tube, smooth', 1e-7);
  near(Math.max(...radial(rim)), ref.subdivide.capped_round.rmax, 1e-9, 'capped tube: radius');
});

test('subdivision to a vertex count: exactly the count, the same spacing', () => {
  for (const name of ['cube', 'tube']) for (const target of [2000, 5000]) {
    const s = subdivideToVertexCount(meshOf(ref.meshes[name]), target, { smooth: 0.5 });
    sameStats(s, ref.subdivide[`${name}_to_${target}`], `${name} to ${target}`, 1e-7, false);
  }
});

function cubeIslands(edge: number, offsets: number[]) {
  const c = subdivideMaxEdge(meshOf(ref.meshes.cube), edge);
  const P = c.positions, T = c.triangles, nf = T.length / 3;
  const fn = faceNormals(P, T);
  const corner = new Float64Array(nf * 3);
  const uv = Float32Array.from(c.uvs!);
  for (let f = 0; f < nf; f++) {
    const a = [Math.abs(fn[f * 3]), Math.abs(fn[f * 3 + 1]), Math.abs(fn[f * 3 + 2])];
    const ax = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
    const side = ax * 2 + (Math.max(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]) > 0.5 ? 1 : 0);
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      corner[f * 3 + k] = 0.01 * Math.sin(4 * P[v * 3]) * Math.cos(3 * P[v * 3 + 1]) + offsets[side];
      uv[f * 6 + k * 2] = Math.fround((Math.fround(0.8 * uv[f * 6 + k * 2]) + 0.1 + side) / 6);
    }
  }
  return { mesh: { ...c, uvs: uv }, corner };
}

test('heights made to agree along UV seams as Dark STL does', () => {
  for (const target of ['0.1', '0.04']) {
    const want = ref.seams[target];
    const { mesh, corner } = cubeIslands(+target, want.offsets);
    const h = seamConsistentHeights(mesh, corner);
    const { edges } = uniqueEdges(mesh.triangles, h.length);
    let step = 0, mean = 0;
    for (let e = 0; e < edges.length / 2; e++) step = Math.max(step, Math.abs(h[edges[e * 2]] - h[edges[e * 2 + 1]]));
    for (const x of h) mean += x / h.length;
    near(step, want.step_fixed, 0.02 * want.step_fixed, `${target}: largest step`);
    near(mean, want.mean, 2e-4, `${target}: mean`);
    assert.ok(step < 0.15 * want.step_naive);
    if (want.heights) {
      let worst = 0;
      for (let v = 0; v < h.length; v++) worst = Math.max(worst, Math.abs(h[v] - want.heights[v]));
      assert.ok(worst < 2e-4, `per vertex ${worst}`);
    }
  }
});

const gridOf = (data: number[], w: number, h = w): Grid => ({ width: w, height: h, data: Float32Array.from(data) });

test('slopes integrated on the mesh as Dark STL does, screened and edge-keeping', () => {
  const I = ref.integrate;
  const plane = meshOf(I.plane);
  const layers = new Map([[0, { p: gridOf(I.p, I.size), q: gridOf(I.q, I.size), texel: I.texel }]]);
  for (const [name, screen, ek] of [['screen_0.5', 0.5, 0], ['screen_0.1', 0.1, 0], ['edge_keeping', 0.5, 0.7]] as const) {
    const h = integrateOnMesh(plane, layers, screen, { edgeKeeping: ek });
    const want: number[] = I[name];
    const scale = Math.max(...want.map(Math.abs));
    let worst = 0;
    for (let v = 0; v < h.length; v++) worst = Math.max(worst, Math.abs(h[v] - want[v]));
    assert.ok(worst < 1e-5 * scale + 1e-9, `${name}: ${worst} of ${scale}`);
  }
});

test('normal maps read, integrated and blurred as Dark STL does', () => {
  const M = ref.maps, W = M.size;
  const pic = { width: W, height: W, data: Uint8Array.from(M.rgba) };
  const { p, q } = normalSlopes(pic, 'opengl');
  const worstOf = (a: ArrayLike<number>, b: number[]) => { let w = 0; for (let i = 0; i < b.length; i++) w = Math.max(w, Math.abs(a[i] - b[i])); return w; };
  assert.ok(worstOf(p.data, M.p) < 1e-6 && worstOf(q.data, M.q) < 1e-6, 'slopes');
  const [bp, bq] = slopeBias(p, q);
  near(bp, M.bias[0], 1e-7, 'bias p'); near(bq, M.bias[1], 1e-7, 'bias q');
  assert.ok(worstOf(integrateSlopes(p, q).data, M.integrated) < 1e-4, 'integrated');
  const hh = gridOf(Array.from({ length: W * W }, (_, i) => 3 * Math.sin((2 * Math.PI * (i % W)) / W) + 2 * Math.cos((4 * Math.PI * Math.floor(i / W)) / W)), W);
  assert.ok(worstOf(gaussian(hh, 1.7, 'reflect').data, M.gauss_reflect) < 1e-5, 'reflect blur');
  assert.ok(worstOf(gaussian(hh, 2.3, 'wrap').data, M.gauss_wrap) < 1e-5, 'wrap blur');
  assert.ok(worstOf(heightFromNormalMap(pic, 'opengl', 1 / 16).data, M.height_detail) < 1e-4, 'detail height');
  const bic: number[] = [], bil: number[] = [];
  for (let i = 0; i < M.uv.length / 2; i++) { bic.push(sampleBicubic(hh, M.uv[i * 2], M.uv[i * 2 + 1])); bil.push(sampleBilinear(hh, M.uv[i * 2], M.uv[i * 2 + 1])); }
  assert.ok(worstOf(bic, M.bicubic) < 1e-5, 'bicubic');
  assert.ok(worstOf(bil, M.bilinear) < 1e-5, 'bilinear');
});

test('room, thin parts kept and thickness on a thin plate as Dark STL measures them', () => {
  const R = ref.room;
  const plate = meshOf(R.plate);
  const P = plate.positions, n = P.length / 3;
  const room = measureRoom(plate, 0.3);
  near(median(room.inward), R.inward_median, 0.03 * R.inward_median, 'inward room');
  let topIn = 0, tops = 0;
  for (let v = 0; v < n; v++) if (P[v * 3 + 2] > 0.025) { topIn += room.inward[v]; tops++; }
  near(topIn / tops, R.inward_top_mean, 0.03 * R.inward_top_mean, 'inward room on top');
  const heights = Float64Array.from({ length: n }, (_, v) => (P[v * 3 + 2] < 0.025 ? -0.04 : 0.04));
  const kept = keepThinParts(plate, heights, vertexNormals(P, plate.triangles));
  let mean = 0, most = 0;
  for (const x of kept.heights) { mean += Math.abs(x) / n; most = Math.max(most, Math.abs(x)); }
  near(most, R.kept_max, 1e-9, 'kept: largest');
  near(mean, R.kept_mean, 0.03 * R.kept_mean, 'kept: mean');
  near(kept.info.capped, R.capped, 0.03 * R.capped, 'kept: capped');
  assert.equal(kept.info.crossingsLeft, 0);
  const th = thickness(plate, { closed: true });
  near(median(th), R.thickness_median, 0.03 * R.thickness_median, 'thickness');
});
