import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TriangleIndex, pointTriangle2 } from '../src/core/bvh.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';

/** A UV sphere of radius r round (0, 0, r): rows × cols × 2 triangles. */
export function sphere(rows: number, cols: number, r = 20): IndexedMesh {
  const positions = new Float32Array((rows + 1) * (cols + 1) * 3);
  let v = 0;
  for (let i = 0; i <= rows; i++) {
    const th = (i / rows) * Math.PI;
    for (let j = 0; j <= cols; j++) {
      const ph = (j / cols) * Math.PI * 2;
      positions[v++] = r * Math.sin(th) * Math.cos(ph); positions[v++] = r * Math.sin(th) * Math.sin(ph); positions[v++] = r + r * Math.cos(th);
    }
  }
  const triangles = new Uint32Array(rows * cols * 6);
  let t = 0;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
    triangles[t++] = a; triangles[t++] = c; triangles[t++] = b;
    triangles[t++] = b; triangles[t++] = c; triangles[t++] = d;
  }
  return { positions, triangles };
}

/** The nearest triangle a ray meets, by trying every one. */
function bruteRay(mesh: IndexedMesh, o: number[], d: number[]): { face: number; t: number } | null {
  const P = mesh.positions, T = mesh.triangles;
  let best = Infinity, face = -1;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]];
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (t >= 0 && t < best) { best = t; face = f; }
  }
  return face < 0 ? null : { face, t: best };
}

test('rays find the same nearest triangle as trying every one, from outside and inside', () => {
  const mesh = sphere(24, 32);
  const index = new TriangleIndex(mesh);
  let rnd = 7;
  const random = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 200; i++) {
    const inside = i % 4 === 0;
    const o = inside ? [random() * 10 - 5, random() * 10 - 5, 20 + random() * 10 - 5] : [random() * 200 - 100, random() * 200 - 100, random() * 200 - 80];
    const target = [random() * 30 - 15, random() * 30 - 15, 20 + random() * 30 - 15];
    const d = [target[0] - o[0], target[1] - o[1], target[2] - o[2]];
    const a = index.raycast(o[0], o[1], o[2], d[0], d[1], d[2]);
    const b = bruteRay(mesh, o, d);
    assert.equal(!!a, !!b, `ray ${i} hit or miss`);
    if (a && b) assert.ok(Math.abs(a.t - b.t) < 1e-4, `ray ${i}: ${a.t} against ${b.t}`);
    if (a) {
      const w = a.weights;
      assert.ok(w.every((x) => x >= -1e-6) && Math.abs(w[0] + w[1] + w[2] - 1) < 1e-6);
    }
  }
  // straight down an axis (the slab test's divisions by zero)
  const down = index.raycast(0.3, 0.2, 100, 0, 0, -1);
  assert.ok(down && Math.abs(down.t - 60) < 0.2, `down the Z axis: ${down?.t}`);
});

test('a sphere query visits every triangle within reach, and the closest triangle is the nearest', () => {
  const mesh = sphere(30, 40);
  const index = new TriangleIndex(mesh);
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  for (const [x, y, z, r] of [[20, 0, 20, 3], [0, 0, 40, 6], [-5, 14, 5, 1.5], [0, 0, 20, 2]]) {
    const seen = new Set<number>();
    index.sphere(x, y, z, r, (f) => seen.add(f));
    for (let f = 0; f < n; f++) {
      const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
      const d2 = pointTriangle2(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]);
      if (d2 <= r * r) assert.ok(seen.has(f), `triangle ${f} is ${Math.sqrt(d2).toFixed(2)} from (${x}, ${y}, ${z}) but was not visited`);
    }
    assert.ok(seen.size < n / 4, `a small query visits few triangles (${seen.size} of ${n})`);
    let best = Infinity;
    for (let f = 0; f < n; f++) {
      const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
      best = Math.min(best, pointTriangle2(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]));
    }
    const near = index.closest(x, y, z)!;
    assert.ok(Math.abs(near.d2 - best) < 1e-6, `closest ${near.d2} against ${best}`);
  }
});

test('after the model moves the index is refitted and still finds its triangles', () => {
  const mesh = sphere(12, 16);
  const model = new PaintModel(mesh);
  assert.ok(model.raycast([0, -100, 20], [0, 1, 0]));
  for (let i = 0; i < mesh.positions.length; i += 3) mesh.positions[i] += 100; // moved 100 mm along X
  model.moved();
  assert.equal(model.raycast([0, -100, 20], [0, 1, 0]), null, 'nothing where it was');
  const hit = model.raycast([100, -100, 20], [0, 1, 0]);
  assert.ok(hit && Math.abs(hit.t - 80) < 0.5, `found where it went: ${hit?.t}`);
  const near = model.nearest(100, 0, 41)!;
  assert.ok(near.distance < 1.2 && near.weights.every((w) => w >= 0));
});

test('the brush through the index paints what visiting every triangle paints', () => {
  const a = new PaintModel(sphere(20, 28)), b = new PaintModel(sphere(20, 28));
  // b visits every triangle, as the brush did before the index
  Object.defineProperty(b, 'spatial', { get: () => ({ sphere: (_x: number, _y: number, _z: number, _r: number, visit: (f: number) => void) => { for (let f = 0; f < b.count; f++) visit(f); } }) });
  const strokes = [[{ x: 20, y: 0, z: 20 }, 4, 1], [{ x: 0, y: 20, z: 25 }, 5, 2], [{ x: -14, y: -14, z: 20 }, 6, 3], [{ x: 0, y: 0, z: 40 }, 2.5, 1]] as const;
  for (const [p, r, m] of strokes) { a.brush(p, r, m); b.brush(p, r, m); }
  assert.deepEqual([...a.faceMaterial], [...b.faceMaterial]);
  assert.deepEqual([...a.codes.entries()].sort(), [...b.codes.entries()].sort());
  assert.ok(a.codes.size > 0 && a.paintedFaces > 0);
});

test('a ray passes through the faces marked to skip (faces hidden in the view)', () => {
  const mesh = sphere(12, 16);
  const index = new TriangleIndex(mesh);
  const hit = index.raycast(0, 0, 100, 0, 0, -1);
  assert.ok(hit);
  const skip = new Uint8Array(mesh.triangles.length / 3);
  skip[hit.face] = 1;
  index.skip = skip;
  const through = index.raycast(0, 0, 100, 0, 0, -1);
  assert.ok(through);
  assert.notEqual(through.face, hit.face);
  assert.ok(through.t >= hit.t - 1e-6);
  index.skip = null;
  assert.equal(index.raycast(0, 0, 100, 0, 0, -1)?.face, hit.face);
});
