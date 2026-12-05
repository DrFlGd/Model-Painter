// Texture relief: patterns that repeat seamlessly, laid on a part of a box
// (fading in at its border) and round a cylinder (fitted round with no seam).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box } from './helpers/relief.ts';
import { patternGrid, PATTERNS } from '../src/core/relief/patterns.ts';
import { textureRelief } from '../src/core/relief/texture-relief.ts';
import { isClosed, faceNormals, uniqueEdges } from '../src/core/relief/rmesh.ts';
import type { FinishSource } from '../src/core/finish-map.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';

const sourceOf = (mesh: IndexedMesh): FinishSource => {
  const n = mesh.triangles.length / 3;
  return { mesh, uvs: null, vertexColours: null, faceMaterial: new Uint16Array(n), faceGroup: new Uint32Array(n), paint: { colour: new Uint8Array(n), codes: new Map() } };
};

test('every pattern repeats seamlessly and spans 0 to 1', () => {
  for (const { id } of PATTERNS) {
    const g = patternGrid(id, 64);
    let lo = Infinity, hi = -Infinity;
    for (const x of g.data) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    assert.ok(lo >= 0 && hi <= 1 && hi - lo > 0.5, `${id}: ${lo}..${hi}`);
    // drawn twice as fine, the tile's last column leads into its first as its middle columns do into each other
    const f = patternGrid(id, 256);
    const step = (x0: number, x1: number) => { let s = 0; for (let y = 0; y < 256; y++) s += Math.abs(f.data[y * 256 + x1] - f.data[y * 256 + x0]); return s / 256; };
    const inside = Math.max(...[40, 90, 150, 200].map((x) => step(x, x + 1)));
    assert.ok(step(255, 0) < 3 * inside + 0.02, `${id}: the tile's edge ${step(255, 0)} vs ${inside}`);
  }
});

test('ribs on the top of a box only, fading in at its edge; the box stays closed', () => {
  const mesh = box(20, 20, 10, 2);
  const N = faceNormals(mesh.positions, mesh.triangles);
  const top = (f: number) => N[f * 3 + 2] > 0.9;
  const out = textureRelief(sourceOf(mesh), patternGrid('ribs', 128), top, { scale: 12, depth: 0.5, blend: 1, targetVertices: 80_000, projection: 'planar', axis: 'z' });
  const m = out.model.mesh, P = m.positions;
  assert.ok(isClosed(m.triangles, P.length / 3), 'closed');
  // (a pattern finer than the vertices is blurred a little first)
  assert.ok(out.most > 0.42 && out.most <= 0.5, `deepest ${out.most}`);
  let lo = Infinity, hi = -Infinity;
  for (let v = 0; v < P.length / 3; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    // the sides and bottom don't move
    if (z < 9.9) assert.ok(x > -1e-3 && x < 20.001 && y > -1e-3 && y < 20.001 && z > -1e-3, `moved: ${x} ${y} ${z}`);
    if (z > 9.9 && x > 3 && x < 17 && y > 3 && y < 17) { lo = Math.min(lo, z); hi = Math.max(hi, z); }
    // at the edge of the top the relief has faded out
    if (z > 9.99 && (x < 0.01 || x > 19.99)) assert.ok(Math.abs(z - 10) < 1e-3, `at the edge: ${x} ${y} ${z}`);
  }
  assert.ok(lo < 10.08 && hi > 10.42, `top from ${lo} to ${hi}`);
  // the paint carried
  assert.equal(out.model.paint!.colour.length, m.triangles.length / 3);
});

/** A closed cylinder round z: radius `r`, height `h`. */
function cylinder(r: number, h: number, n: number, rings: number): IndexedMesh {
  const P: number[] = [], T: number[] = [];
  for (let j = 0; j <= rings; j++) for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; P.push(r * Math.cos(a), r * Math.sin(a), (h * j) / rings); }
  for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + ((i + 1) % n), c = a + n, d = b + n; T.push(a, b, d, a, d, c); }
  const bottom = P.length / 3, topC = bottom + 1;
  P.push(0, 0, 0, 0, 0, h);
  for (let i = 0; i < n; i++) { T.push(bottom, (i + 1) % n, i); T.push(topC, rings * n + i, rings * n + ((i + 1) % n)); }
  return { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
}

test('knurling round a cylinder: fitted a whole number of times round, no seam', () => {
  const mesh = cylinder(10, 20, 48, 8);
  const N = faceNormals(mesh.positions, mesh.triangles);
  const side = (f: number) => Math.abs(N[f * 3 + 2]) < 0.5;
  const out = textureRelief(sourceOf(mesh), patternGrid('knurl', 128), side, { scale: 5, depth: 0.6, blend: 0.5, targetVertices: 40_000, projection: 'cylinder', axis: 'z' });
  const m = out.model.mesh, P = m.positions, nv = P.length / 3;
  assert.ok(isClosed(m.triangles, nv));
  // how far each vertex stands out from the radius, and the largest step along an edge, all round and at the seam (x > 0, y ≈ 0)
  const rise = (v: number) => Math.hypot(P[v * 3], P[v * 3 + 1]) - 10;
  const { edges } = uniqueEdges(m.triangles, nv);
  let all = 0, seam = 0;
  for (let e = 0; e < edges.length / 2; e++) {
    const a = edges[e * 2], b = edges[e * 2 + 1];
    if (P[a * 3 + 2] < 2 || P[a * 3 + 2] > 18 || Math.hypot(P[a * 3], P[a * 3 + 1]) < 9) continue;
    const d = Math.abs(rise(a) - rise(b));
    all = Math.max(all, d);
    if (P[a * 3] > 0 && Math.abs(P[a * 3 + 1]) < 0.5 && Math.abs(P[b * 3 + 1]) < 0.5 && Math.sign(P[a * 3 + 1]) !== Math.sign(P[b * 3 + 1])) seam = Math.max(seam, d);
  }
  assert.ok(seam <= all + 1e-9 && all < 0.6, `steps: ${seam} at the seam, ${all} anywhere`);
});

test('one selected triangle can take Bump with its three original edges fixed', () => {
  const src = sourceOf(box(20, 20, 10, 2));
  const selection = new Uint8Array(src.faceMaterial.length);
  selection[0] = 1;
  const out = textureRelief(src, patternGrid('ribs', 64), (f) => !!selection[f], { selection, targetVertices: 3000, thinParts: false });
  assert.ok(out.most > 0);
  const mesh = out.model.mesh;
  assert.ok(isClosed(mesh.triangles, mesh.positions.length / 3));
  assert.deepEqual(mesh.triangles.subarray(0, src.mesh.triangles.length - 3), src.mesh.triangles.subarray(3));
  assert.deepEqual(mesh.positions.subarray(0, src.mesh.positions.length), src.mesh.positions);
});
