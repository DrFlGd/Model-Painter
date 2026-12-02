import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raiseColours, colourReliefModel } from '../src/core/relief/colour-relief.ts';
import { subdivideMaxEdge } from '../src/core/relief/subdivide.ts';
import { fromIndexed, isClosed, signedVolume, faceNormals, faceAreas } from '../src/core/relief/rmesh.ts';
import { straightenBorders } from '../src/core/relief/borders.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import { box } from './helpers/relief.ts';

const centroid = (m: IndexedMesh, f: number) => [0, 1, 2].map((d) => (m.positions[m.triangles[f * 3] * 3 + d] + m.positions[m.triangles[f * 3 + 1] * 3 + d] + m.positions[m.triangles[f * 3 + 2] * 3 + d]) / 3);

test('a colour raised on the top of a box adds its area times its height, its walls in its colour', async () => {
  const m = box(20, 20, 10, 1);
  const n = m.triangles.length / 3;
  const N = faceNormals(m.positions, m.triangles);
  const colour = new Uint8Array(n), cls = new Int32Array(n).fill(-1);
  // a 10 × 10 square in the middle of the top, colour 2 (index 1)
  for (let f = 0; f < n; f++) {
    const c = centroid(m, f);
    if (N[f * 3 + 2] > 0.9 && c[0] > 5 && c[0] < 15 && c[1] > 5 && c[1] < 15) { colour[f] = 1; cls[f] = 0; }
  }
  const out = await raiseColours({ mesh: m, colour, cls, classes: [{ height: 1.5 }] });
  assert.ok(isClosed(out.mesh.triangles, out.mesh.positions.length / 3), 'closed');
  const v = signedVolume(out.mesh.positions, out.mesh.triangles);
  assert.ok(Math.abs(v - (4000 + 150)) < 0.5, `volume ${v}`);
  // the walls and top are colour 2: everything above z = 10
  const N2 = faceNormals(out.mesh.positions, out.mesh.triangles);
  let walls = 0;
  for (let t = 0; t < out.source.length; t++) {
    const c = centroid(out.mesh, t);
    if (c[2] > 10.01) { assert.equal(out.colour[t], 1); if (Math.abs(N2[t * 3 + 2]) < 0.1) walls++; }
  }
  assert.ok(walls >= 4, 'walls');
});

test('a sunk colour is taken out, and its inlay fits the pocket with the clearance', async () => {
  const m = box(20, 20, 10, 1);
  const n = m.triangles.length / 3;
  const N = faceNormals(m.positions, m.triangles);
  const colour = new Uint8Array(n), cls = new Int32Array(n).fill(-1);
  for (let f = 0; f < n; f++) {
    const c = centroid(m, f);
    if (N[f * 3 + 2] > 0.9 && c[0] > 5 && c[0] < 15 && c[1] > 5 && c[1] < 15) { colour[f] = 2; cls[f] = 0; }
  }
  const out = await raiseColours({ mesh: m, colour, cls, classes: [{ height: -1, inlay: true }], clearance: 0.2 });
  assert.ok(isClosed(out.mesh.triangles, out.mesh.positions.length / 3));
  const v = signedVolume(out.mesh.positions, out.mesh.triangles);
  assert.ok(Math.abs(v - (4000 - 100)) < 0.5, `volume ${v}`);
  assert.equal(out.inlays.length, 1);
  assert.equal(out.inlays[0].colour, 2);
  // 9.6 × 9.6 × 0.8
  assert.ok(Math.abs(out.inlays[0].volume - 9.6 * 9.6 * 0.8) < 0.3, `inlay ${out.inlays[0].volume}`);
  // the pocket is colour 1 under its inlay
  for (let t = 0; t < out.source.length; t++) { const c = centroid(out.mesh, t); if (c[2] < 9.99 && c[2] > 9 && c[0] > 5.5 && c[0] < 14.5 && c[1] > 5.5 && c[1] < 14.5) assert.equal(out.colour[t], 0); }
});

test('raised and sunk neighbours and a flat patch stay one closed solid', async () => {
  const m = box(20, 20, 10, 0.8);
  const n = m.triangles.length / 3;
  const N = faceNormals(m.positions, m.triangles);
  const colour = new Uint8Array(n), cls = new Int32Array(n).fill(-1);
  for (let f = 0; f < n; f++) {
    const c = centroid(m, f);
    if (N[f * 3 + 2] > 0.9 && c[1] > 4 && c[1] < 16) { if (c[0] < 10) { colour[f] = 1; cls[f] = 0; } else { colour[f] = 2; cls[f] = 1; } }
    if (N[f * 3] > 0.9 && c[1] > 4 && c[1] < 16 && c[2] > 2 && c[2] < 8) { colour[f] = 3; cls[f] = 2; }
  }
  const out = await raiseColours({ mesh: m, colour, cls, classes: [{ height: 0.6 }, { height: -0.6 }, { height: 1, flat: [1, 0, 0] }] });
  assert.ok(isClosed(out.mesh.triangles, out.mesh.positions.length / 3));
  const v = signedVolume(out.mesh.positions, out.mesh.triangles);
  const area = [0, 0, 0];
  const A = faceAreas(m.positions, m.triangles);
  for (let f = 0; f < n; f++) if (cls[f] >= 0) area[cls[f]] += A[f];
  const want = 4000 + 0.6 * area[0] - 0.6 * area[1] + area[2];
  assert.ok(Math.abs(v - want) < 0.05, `volume ${v}, ${want}`);
});

test('the relief model carries the materials and paint', async () => {
  const m = box(10, 10, 10, 1);
  const n = m.triangles.length / 3;
  const colour = new Uint8Array(n), cls = new Int32Array(n).fill(-1);
  const N = faceNormals(m.positions, m.triangles);
  for (let f = 0; f < n; f++) if (N[f * 3 + 2] > 0.9 && centroid(m, f)[0] < 5) { colour[f] = 1; cls[f] = 0; }
  const material = Uint16Array.from({ length: n }, (_, f) => (N[f * 3 + 2] > 0.9 ? 1 : 0));
  const r = await colourReliefModel({ mesh: m, uvs: null, vertexColours: null, faceMaterial: material, faceGroup: new Uint32Array(n) },
    { mesh: m, source: Uint32Array.from({ length: n }, (_, i) => i), colour, cls }, [{ height: 1 }], { straighten: 2 });
  const out = r.model;
  assert.ok(out.paint);
  const tops = [...out.paint!.colour].filter((c) => c === 1).length;
  assert.ok(tops > 10);
  assert.ok(out.faceMaterial.some((x) => x === 1));
});

test('straightening moves a jagged border in its plane only', () => {
  // a flat square grid, colour by a staircase
  const P: number[] = [], T: number[] = [];
  const k = 10;
  for (let j = 0; j <= k; j++) for (let i = 0; i <= k; i++) P.push(i, j, 0);
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const a = j * (k + 1) + i; T.push(a, a + 1, a + k + 2, a, a + k + 2, a + k + 1); }
  const mesh = { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
  const colour = new Uint8Array(T.length / 3);
  for (let f = 0; f < colour.length; f++) { const c = centroid(mesh, f); colour[f] = c[0] + 0.3 * Math.round(c[1]) % 2 > 5 ? 1 : 0; }
  const s = straightenBorders(mesh, colour, { rounds: 3 });
  for (let i = 2; i < s.mesh.positions.length; i += 3) assert.equal(s.mesh.positions[i], 0);
});

import { decimate } from '../src/core/relief/decimate.ts';
import { subdivideToVertexCount } from '../src/core/relief/subdivide.ts';

test('decimation brings a dense sphere down to its target, staying closed and round', () => {
  // an octahedron subdivided and pushed onto a sphere of radius 10
  const P = [10, 0, 0, -10, 0, 0, 0, 10, 0, 0, -10, 0, 0, 0, 10, 0, 0, -10];
  const T = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];
  const s = subdivideToVertexCount(fromIndexed({ positions: Float32Array.from(P), triangles: Uint32Array.from(T) }), 20000);
  for (let v = 0; v < s.positions.length; v += 3) { const l = Math.hypot(s.positions[v], s.positions[v + 1], s.positions[v + 2]); for (let d = 0; d < 3; d++) s.positions[v + d] *= 10 / l; }
  const n = s.triangles.length / 3;
  // the top half colour 2: its border (the equator) must stay
  const label = Int32Array.from({ length: n }, (_, f) => (s.positions[s.triangles[f * 3] * 3 + 2] + s.positions[s.triangles[f * 3 + 1] * 3 + 2] + s.positions[s.triangles[f * 3 + 2] * 3 + 2] > 0 ? 1 : 0));
  const t0 = performance.now();
  const d = decimate({ positions: s.positions, triangles: s.triangles, label }, { target: 2000 });
  const ms = performance.now() - t0;
  const m = d.triangles.length / 3;
  assert.ok(m <= 2000 && m > 1800, `${m} triangles`);
  assert.ok(isClosed(d.triangles, d.positions.length / 3), 'closed');
  let worst = 0;
  for (let v = 0; v < d.positions.length; v += 3) worst = Math.max(worst, Math.abs(Math.hypot(d.positions[v], d.positions[v + 1], d.positions[v + 2]) - 10));
  assert.ok(worst < 0.15, `off the sphere by ${worst}`);
  // the colour border is still the equator: every triangle on one side
  for (let t = 0; t < m; t++) {
    const z = [0, 1, 2].map((k) => d.positions[d.triangles[t * 3 + k] * 3 + 2]);
    if (label[d.source[t]] === 1) assert.ok(Math.min(...z) > -1e-6); else assert.ok(Math.max(...z) < 1e-6);
  }
  assert.ok(ms < 5000, `${ms} ms`);
});

test('a stamp\'s layers and its flat sticker border take their own heights over the colours\'', async () => {
  const { PaintModel } = await import('../src/core/paint-model.ts');
  const { StampStack, makeStamp, withBorder } = await import('../src/core/stamps.ts');
  const { reliefClasses } = await import('../src/core/relief/relief-classes.ts');
  const m = box(20, 20, 10, 1);
  const paint = new PaintModel(m);
  const stack = new StampStack(paint);
  // the triangle under the middle of the top
  let face = 0, bd = Infinity;
  for (let f = 0; f < m.triangles.length / 3; f++) { const c = centroid(m, f); const d = Math.hypot(c[0] - 10, c[1] - 10, c[2] - 10); if (d < bd) { bd = d; face = f; } }
  const sq = (h: number) => [-h, -h, h, -h, h, h, -h, h];
  let r = makeStamp(paint, { name: 's', kind: 'picture', layers: [{ contours: [sq(4)], rule: 'nonzero', colour: 1 }, { contours: [sq(2)], rule: 'nonzero', colour: 2 }], width: 8, angle: 0, mode: 'projection', face, weights: [1 / 3, 1 / 3, 1 / 3], up: [0, 1, 0], look: [0, 0, -1] });
  r = await withBorder(r, 1, 0, 3);
  r = { ...r, relief: [1, -0.5], border: { ...r.border!, relief: 0.4, flat: true } };
  stack.add(r);
  const baked = paint.baked();
  // colour 1 is raised 2 mm everywhere else; the stamp's layers say otherwise
  const { cls, classes, byStamps } = reliefClasses({ baked, painted: m, colours: [null, { height: 2 }], stamps: stack });
  assert.ok(byStamps > 0);
  const heightAt = (x: number, y: number) => {
    for (let t = 0; t < cls.length; t++) {
      const c = centroid(baked.mesh, t);
      if (c[2] > 9.99 && Math.abs(c[0] - x) < 0.35 && Math.abs(c[1] - y) < 0.35) return cls[t] < 0 ? 0 : classes[cls[t]].height;
    }
    return NaN;
  };
  assert.equal(heightAt(10, 10), -0.5);
  assert.equal(heightAt(13, 10), 1);
  assert.equal(heightAt(14.5, 10), 0.4);
  assert.equal(heightAt(17, 10), 0);
  const flat = classes.find((c) => c.flat)!;
  assert.ok(flat.flat![2] > 0.99, `the border lies square to the stamp: ${flat.flat}`);
  const out = await raiseColours({ mesh: baked.mesh, colour: baked.faceMaterial, cls, classes });
  assert.ok(isClosed(out.mesh.triangles, out.mesh.positions.length / 3), 'closed');
  // + the ring (64 − 16 mm²) × 1, − the middle 16 × 0.5, + the border (100 − 64) × 0.4
  const v = signedVolume(out.mesh.positions, out.mesh.triangles);
  assert.ok(Math.abs(v - (4000 + 48 - 8 + 14.4)) < 1.5, `volume ${v}`);
});

test('raised over a crease of big and small triangles, every face moves its height along its own normal', async () => {
  const m = box(20, 20, 10, 100); // 12 triangles
  const n = m.triangles.length / 3, N = faceNormals(m.positions, m.triangles);
  const cls = new Int32Array(n).fill(-1);
  // the top and the +x side raised, the +y side only half (one triangle)
  let half = false;
  for (let f = 0; f < n; f++) {
    if (N[f * 3 + 2] > 0.9 || N[f * 3] > 0.9) cls[f] = 0;
    else if (N[f * 3 + 1] > 0.9 && !half) { cls[f] = 0; half = true; }
  }
  const out = await raiseColours({ mesh: m, colour: new Uint8Array(n), cls, classes: [{ height: 1.5 }] });
  const P = out.mesh.positions, hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) hi[i % 3] = Math.max(hi[i % 3], P[i]);
  assert.ok(Math.abs(hi[0] - 21.5) < 1e-3 && Math.abs(hi[1] - 21.5) < 1e-3 && Math.abs(hi[2] - 11.5) < 1e-3, `reaches ${hi}`);
  assert.ok(isClosed(out.mesh.triangles, P.length / 3));
});
