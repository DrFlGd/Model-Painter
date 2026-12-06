// Isotropic remeshing (Mesh's second method, as Dark STL offers it): a closed
// surface stays closed, its edges come out about the length asked for, it
// stays on the model's surface, creases stay sharp, UVs, materials and parts
// come out as the model had them on their own side of every seam, and the
// count is reached both up and down. And the Displace options Dark STL has:
// a strength per material, the normal maps' green channel forced or read from
// the picture, maps chosen per material.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isotropicRemesh } from '../src/core/relief/isotropic.ts';
import { cornerNormals, edgeForVertexCount, edgeLengths, faceAreas, fromIndexed, isClosed, surfaceArea, uniqueEdges, type RMesh } from '../src/core/relief/rmesh.ts';
import { displaceModel, overrideMaps, type DecodedMaps } from '../src/core/relief/displace.ts';
import { detectConvention } from '../src/core/relief/maps.ts';
import { importGltf } from '../src/core/import/gltf.ts';
import { sphere } from './helpers/shapes.ts';
import { glb, fileOf } from './helpers/gltf.ts';
import type { FinishSource } from '../src/core/finish-map.ts';
import type { Picture } from '../src/core/texpaint.ts';

/** A UV sphere of radius 10 (u round, v down from the top), its upper half material 0 and the lower material 1. */
function sphereMesh(nu: number, nv: number): RMesh {
  const s = sphere([0, 0, 0], 10, nu, nv);
  const P = Float32Array.from(s.v), T = Uint32Array.from(s.f), n = T.length / 3;
  const uvs = new Float32Array(n * 6), material = new Int32Array(n);
  for (let f = 0; f < n; f++) {
    const us: number[] = [];
    let cz = 0;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      us.push(Math.hypot(x, y) < 1e-6 ? NaN : Math.atan2(y, x) / (2 * Math.PI) + 0.5);
      uvs[f * 6 + k * 2 + 1] = Math.acos(Math.max(-1, Math.min(1, z / 10))) / Math.PI;
      cz += z;
    }
    // across the seam (u from 1 back to 0) the low side runs on past 1; the poles all at u 0.5
    const known = us.filter((u) => !Number.isNaN(u)), wrap = Math.max(...known) - Math.min(...known) > 0.5;
    for (let k = 0; k < 3; k++) uvs[f * 6 + k * 2] = Number.isNaN(us[k]) ? 0.5 : wrap && us[k] < 0.5 ? us[k] + 1 : us[k];
    material[f] = cz > 0 ? 0 : 1;
  }
  return fromIndexed({ positions: P, triangles: T }, { uvs, material, normals: cornerNormals(P, T, 40) });
}

/** Every triangle sound: a vertex used once, some area, facing out of the sphere. */
function sound(m: RMesh, outward: (f: number, nx: number, ny: number, nz: number) => boolean) {
  const P = m.positions, T = m.triangles, n = T.length / 3;
  const A = faceAreas(P, T), mean = surfaceArea(P, T) / n;
  for (let f = 0; f < n; f++) {
    const a = T[f * 3], b = T[f * 3 + 1], c = T[f * 3 + 2];
    assert.ok(a !== b && b !== c && a !== c, `triangle ${f} uses a vertex twice`);
    assert.ok(A[f] > 0.02 * mean, `triangle ${f} nearly flat: ${A[f] / mean} of the mean area`);
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const wx = P[c * 3] - P[a * 3], wy = P[c * 3 + 1] - P[a * 3 + 1], wz = P[c * 3 + 2] - P[a * 3 + 2];
    assert.ok(outward(f, uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx), `triangle ${f} turned over`);
  }
}

/** The edges' lengths over the length an even mesh of that many vertices has: 5th, 50th and 95th percentiles. */
function spread(m: RMesh): [number, number, number] {
  const nv = m.positions.length / 3;
  const L = Float64Array.from(edgeLengths(m.positions, uniqueEdges(m.triangles, nv).edges)).sort();
  const want = edgeForVertexCount(surfaceArea(m.positions, m.triangles), nv);
  const q = (p: number) => L[Math.floor(p * (L.length - 1))] / want;
  return [q(0.05), q(0.5), q(0.95)];
}

test('isotropic remeshing of a sphere: closed, sound, even, on the surface, the count reached up and down', () => {
  const src = sphereMesh(48, 24);
  const n0 = src.positions.length / 3;
  for (const target of [6000, 400]) {
    const out = isotropicRemesh(src, target);
    const P = out.positions, nv = P.length / 3, nf = out.triangles.length / 3;
    assert.equal(nv, target, `${target < n0 ? 'down' : 'up'}: ${nv} vertices for ${target}`);
    assert.ok(isClosed(out.triangles, nv), 'closed, every edge two triangles, one each way');
    assert.equal(nf, 2 * nv - 4, 'a sphere still (Euler)');
    sound(out, (f, nx, ny, nz) => {
      const T = out.triangles, a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
      return nx * (P[a] + P[b] + P[c]) + ny * (P[a + 1] + P[b + 1] + P[c + 1]) + nz * (P[a + 2] + P[b + 2] + P[c + 2]) > 0;
    });
    const [p5, p50, p95] = spread(out);
    assert.ok(p5 > 0.6 && p50 > 0.9 && p50 < 1.1 && p95 < 1.4, `edges round the target: ${p5.toFixed(2)} ${p50.toFixed(2)} ${p95.toFixed(2)}`);
    // on the model's own (faceted) surface: within its facets' sag of the sphere
    for (let v = 0; v < nv; v++) {
      const r = Math.hypot(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      assert.ok(r <= 10 + 1e-6 && r > 10 - 0.06, `vertex ${v} off the surface: r ${r}`);
    }
    // the materials' border (the equator) kept: every triangle on its own side
    for (let f = 0; f < nf; f++) {
      const T = out.triangles, cz = P[T[f * 3] * 3 + 2] + P[T[f * 3 + 1] * 3 + 2] + P[T[f * 3 + 2] * 3 + 2];
      assert.equal(out.material[f], cz > 0 ? 0 : 1, `triangle ${f}'s material`);
    }
  }
  // not exactly: within a few per cent
  const loose = isotropicRemesh(src, 6000, { exact: false });
  assert.ok(Math.abs(loose.positions.length / 3 - 6000) < 600, `${loose.positions.length / 3} vertices`);
});

/** A box (0..20, 0..20, 0..10) of square grids `step` apart, welded and facing out. */
function gridBox(step: number): { positions: Float32Array; triangles: Uint32Array } {
  const sides: [number[], number[], number[]][] = [
    [[0, 0, 0], [0, 20, 0], [20, 0, 0]], [[0, 0, 10], [20, 0, 0], [0, 20, 0]],
    [[0, 0, 0], [20, 0, 0], [0, 0, 10]], [[0, 20, 0], [0, 0, 10], [20, 0, 0]],
    [[0, 0, 0], [0, 0, 10], [0, 20, 0]], [[20, 0, 0], [0, 20, 0], [0, 0, 10]],
  ];
  const P: number[] = [], T: number[] = [], at = new Map<string, number>();
  const vertex = (x: number, y: number, z: number) => {
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    let i = at.get(key);
    if (i === undefined) { i = P.length / 3; at.set(key, i); P.push(x, y, z); }
    return i;
  };
  for (const [o, du, dv] of sides) {
    const nu = Math.round(Math.hypot(...du) / step), nv = Math.round(Math.hypot(...dv) / step);
    const v = (i: number, j: number) => vertex(o[0] + (du[0] * i) / nu + (dv[0] * j) / nv, o[1] + (du[1] * i) / nu + (dv[1] * j) / nv, o[2] + (du[2] * i) / nu + (dv[2] * j) / nv);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
      T.push(a, b, c, a, c, d);
    }
  }
  return { positions: Float32Array.from(P), triangles: Uint32Array.from(T) };
}

/** Which side a direction is (0 −z, 1 +z, 2 −y, 3 +y, 4 −x, 5 +x), and the chart a point of it lies in: the top cut in two at x = 10. */
const sideOf = (n: number[]) => { const a = n.map(Math.abs), k = a.indexOf(Math.max(...a)); return k === 2 ? (n[2] < 0 ? 0 : 1) : k === 1 ? (n[1] < 0 ? 2 : 3) : n[0] < 0 ? 4 : 5; };
const chartOf = (side: number, x: number) => (side === 1 && x > 10 ? 6 : side);
/** The UV a chart gives a point: each chart its own corner of the picture, so every box edge and the top's middle is a seam. */
function uvAt(chart: number, x: number, y: number, z: number): [number, number] {
  switch (chart) {
    case 0: return [x / 80, 0.5 + y / 80];
    case 1: return [x / 80, y / 80];
    case 6: return [0.75 + (x - 10) / 80, y / 80];
    case 2: return [0.3 + x / 80, 0.6 + z / 80];
    case 3: return [0.3 + x / 80, 0.8 + z / 80];
    case 4: return [0.6 + y / 80, 0.6 + z / 80];
    default: return [0.6 + y / 80, 0.8 + z / 80];
  }
}

/** The box as a textured model: UVs by chart, the top material 0 and the rest 1, the lower half (z < 5) part 1. */
function texturedBox(step: number): RMesh {
  const mesh = gridBox(step), P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const uvs = new Float32Array(n * 6), material = new Int32Array(n), group = new Int32Array(n);
  for (let f = 0; f < n; f++) {
    const c = [0, 1, 2].map((d) => (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3);
    const nrm = normalOf(P, T, f), side = sideOf(nrm), chart = chartOf(side, c[0]);
    for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; uvs.set(uvAt(chart, P[v * 3], P[v * 3 + 1], P[v * 3 + 2]), f * 6 + k * 2); }
    material[f] = side === 1 ? 0 : 1;
    group[f] = c[2] < 5 ? 1 : 0;
  }
  return fromIndexed(mesh, { uvs, material, group, normals: cornerNormals(P, T, 40) });
}

function normalOf(P: ArrayLike<number>, T: ArrayLike<number>, f: number): number[] {
  const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
  const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
  const x = u[1] * w[2] - u[2] * w[1], y = u[2] * w[0] - u[0] * w[2], z = u[0] * w[1] - u[1] * w[0], l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

test('a textured box remeshed: creases sharp, UVs exact on their own side of every seam, materials and parts kept, up and down', () => {
  for (const [step, target] of [[2.5, 3000], [0.5, 1500]] as const) {
    const src = texturedBox(step);
    const out = isotropicRemesh(src, target);
    const P = out.positions, T = out.triangles, nv = P.length / 3, nf = T.length / 3;
    assert.equal(nv, target);
    assert.ok(isClosed(T, nv), 'closed');
    sound(out, (f) => {
      const n = normalOf(P, T, f), c = [0, 1, 2].map((d) => (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3);
      return n[0] * (c[0] - 10) + n[1] * (c[1] - 10) + n[2] * (c[2] - 5) > 0;
    });
    let worst = 0;
    for (let f = 0; f < nf; f++) {
      // creases sharp: every triangle flat on one side of the box (none cuts a corner off)
      const n = normalOf(P, T, f);
      assert.ok(Math.max(...n.map(Math.abs)) > 1 - 1e-9, `triangle ${f} across a crease: normal ${n.map((x) => x.toFixed(3))}`);
      const c = [0, 1, 2].map((d) => (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3);
      const side = sideOf(n), chart = chartOf(side, c[0]);
      assert.equal(out.material[f], side === 1 ? 0 : 1, `triangle ${f}'s material`);
      assert.equal(out.group[f], c[2] < 5 ? 1 : 0, `triangle ${f}'s part`);
      // the top's seam at x = 10 is not crossed
      if (side === 1) assert.ok([0, 1, 2].every((k) => (P[T[f * 3 + k] * 3] - 10) * (c[0] - 10) >= -1e-9), `triangle ${f} across the seam`);
      for (let k = 0; k < 3; k++) {
        const v = T[f * 3 + k], want = uvAt(chart, P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        worst = Math.max(worst, Math.abs(out.uvs![f * 6 + k * 2] - want[0]), Math.abs(out.uvs![f * 6 + k * 2 + 1] - want[1]));
      }
      // each corner's place on the model: in its parent, the same point
      const g = out.parent![f], S = src.positions, ST = src.triangles;
      for (let k = 0; k < 3; k++) {
        const v = T[f * 3 + k];
        for (let d = 0; d < 3; d++) {
          let x = 0;
          for (let j = 0; j < 3; j++) x += out.bary![f * 9 + k * 3 + j] * S[ST[g * 3 + j] * 3 + d];
          assert.ok(Math.abs(x - P[v * 3 + d]) < 1e-6, `triangle ${f} corner ${k}: its place on the model is off by ${x - P[v * 3 + d]}`);
        }
      }
    }
    assert.ok(worst < 1e-5, `UVs off by up to ${worst}`);
    // the box's corners stay where they are
    for (const [x, y, z] of [[0, 0, 0], [20, 20, 10], [20, 0, 10], [0, 20, 0]]) {
      let near = Infinity;
      for (let v = 0; v < nv; v++) near = Math.min(near, Math.hypot(P[v * 3] - x, P[v * 3 + 1] - y, P[v * 3 + 2] - z));
      assert.ok(near < 1e-9, `corner (${x}, ${y}, ${z}) kept`);
    }
  }
});

test('an open surface keeps its border: Mesh by isotropic remeshing on a box without its top', () => {
  const box = texturedBox(1);
  const keep: number[] = [];
  for (let f = 0; f < box.material.length; f++) if (box.material[f] !== 0) keep.push(f);
  const pick = <A extends Float32Array | Int32Array>(d: A, w: number): A => { const o = new (d.constructor as new (n: number) => A)(keep.length * w); keep.forEach((f, i) => { for (let k = 0; k < w; k++) o[i * w + k] = d[f * w + k]; }); return o; };
  const T = pick(Int32Array.from(box.triangles), 3);
  const src: FinishSource = {
    mesh: { positions: Float32Array.from(box.positions), triangles: Uint32Array.from(T) }, uvs: pick(box.uvs!, 6), vertexColours: null,
    faceMaterial: Uint16Array.from(pick(box.material, 1)), faceGroup: Uint32Array.from(pick(box.group, 1)), paint: null,
  };
  const out = displaceModel(src, new Map(), { targetVertices: 1200, method: 'isotropic', smooth: 0 });
  assert.equal(out.vertices, 1200);
  const P = out.model.mesh.positions;
  let rim = 0;
  for (let i = 0; i < P.length; i += 3) {
    const on = Math.min(Math.abs(P[i]), Math.abs(P[i] - 20), Math.abs(P[i + 1]), Math.abs(P[i + 1] - 20), Math.abs(P[i + 2]));
    assert.ok(on < 1e-4 && P[i + 2] <= 10 + 1e-4, `vertex ${i / 3} on the surface: ${P[i]}, ${P[i + 1]}, ${P[i + 2]}`);
    if (Math.abs(P[i + 2] - 10) < 1e-4) rim++;
  }
  assert.ok(rim > 40, `${rim} vertices along the open top's rim`);
  assert.ok(!isClosed(out.model.mesh.triangles, P.length / 3), 'still open');
});

const picture = (w: number, h: number, px: (x: number, y: number) => [number, number, number]): Picture => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...px(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
};

/** A normal map of heights `h` (texels, at texel centres), drawn OpenGL style (green up) or DirectX style (green down). */
function normalMap(W: number, h: (x: number, y: number) => number, convention: 'opengl' | 'directx' = 'opengl'): Picture {
  return picture(W, W, (x, y) => {
    const p = (h(x + 0.51, y + 0.5) - h(x + 0.49, y + 0.5)) / 0.02, q = (h(x + 0.5, y + 0.51) - h(x + 0.5, y + 0.49)) / 0.02;
    const inv = 1 / Math.sqrt(1 + p * p + q * q), g = convention === 'opengl' ? q : -q;
    return [Math.round((-p * inv * 0.5 + 0.5) * 255), Math.round((g * inv * 0.5 + 0.5) * 255), Math.round((inv * 0.5 + 0.5) * 255)];
  });
}

/** A 20 × 20 × 10 box as a model: UVs planar from above, its top material 0, the rest 1, painted: x > 10 colour 2. */
function boxModel(): FinishSource {
  const mesh = gridBox(2.5), P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const uvs = new Float32Array(n * 6), faceMaterial = new Uint16Array(n), colour = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    let cx = 0;
    for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; uvs[f * 6 + k * 2] = P[v * 3] / 20; uvs[f * 6 + k * 2 + 1] = 1 - P[v * 3 + 1] / 20; cx += P[v * 3] / 3; }
    faceMaterial[f] = normalOf(P, T, f)[2] > 0.9 ? 0 : 1;
    colour[f] = cx > 10 ? 2 : 0;
  }
  return { mesh, uvs, vertexColours: null, faceMaterial, faceGroup: new Uint32Array(n), paint: { colour, codes: new Map() } };
}

/** The top's heights (z − 10) where a vertex lies away from its edges, against `want` (mm) there: correlation and gain. */
function topFit(out: { model: { mesh: { positions: Float32Array } } }, want: (x: number, y: number) => number) {
  const P = out.model.mesh.positions;
  let sxy = 0, sxx = 0, syy = 0;
  for (let v = 0; v < P.length / 3; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (z < 9 || x < 3 || x > 17 || y < 3 || y > 17) continue;
    const w = want(x, y), g = z - 10;
    sxy += w * g; sxx += w * w; syy += g * g;
  }
  return { corr: sxy / Math.sqrt(sxx * syy || 1), gain: sxy / sxx };
}

test('Displace on an isotropic mesh: the method passes through, the relief lands, the paint carries', () => {
  const src = boxModel();
  const pic = picture(64, 64, (x, y) => (Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 16 ? [255, 255, 255] : [128, 128, 128]));
  const out = displaceModel(src, new Map([[0, { height: { pic, midLevel: 128 / 255, depth: 1 } }]]), { targetVertices: 8000, method: 'isotropic' });
  const m = out.model.mesh, P = m.positions;
  assert.equal(out.vertices, 8000);
  assert.ok(isClosed(m.triangles, P.length / 3), 'closed');
  assert.ok(Math.abs(out.most - (1 - 128 / 255)) < 0.03, `most ${out.most}`);
  for (let f = 0; f < m.triangles.length / 3; f++) {
    const cx = (P[m.triangles[f * 3] * 3] + P[m.triangles[f * 3 + 1] * 3] + P[m.triangles[f * 3 + 2] * 3]) / 3;
    if (Math.abs(cx - 10) > 0.8) assert.equal(out.model.paint!.colour[f], cx > 10 ? 2 : 0);
  }
  // below the model's own count too (subdivision would keep it as it is)
  const fewer = displaceModel(src, new Map(), { targetVertices: 150, method: 'isotropic', smooth: 0 });
  assert.equal(fewer.vertices, 150);
  assert.ok(isClosed(fewer.model.mesh.triangles, fewer.model.mesh.positions.length / 3));
});

test('a strength per material: 0 leaves that material flat, others keep theirs; source none is Mesh alone', () => {
  const src = boxModel();
  const pic = picture(64, 64, (x, y) => (Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 16 ? [255, 255, 255] : [128, 128, 128]));
  const maps = new Map<number, DecodedMaps>([[0, { height: { pic, midLevel: 128 / 255, depth: 1 } }], [1, { height: { pic, midLevel: 128 / 255, depth: 1 } }]]);
  const settings = { targetVertices: 6000, thinParts: false };
  const top = (out: ReturnType<typeof displaceModel>) => { let most = 0; const P = out.model.mesh.positions; for (let v = 0; v < P.length / 3; v++) if (P[v * 3 + 2] > 9 && P[v * 3] > 1 && P[v * 3] < 19 && P[v * 3 + 1] > 1 && P[v * 3 + 1] < 19) most = Math.max(most, Math.abs(P[v * 3 + 2] - 10)); return most; };
  const both = displaceModel(src, maps, settings);
  assert.ok(top(both) > 0.4, `the top raised: ${top(both)}`);
  const flatTop = displaceModel(src, maps, { ...settings, materialStrength: { 0: 0 } });
  assert.ok(top(flatTop) < 1e-9, `the top flat: ${top(flatTop)}`);
  assert.ok(flatTop.most > 0.4, 'the sides still raised');
  const half = displaceModel(src, maps, { ...settings, materialStrength: { 0: 0.5 } });
  assert.ok(Math.abs(top(half) - top(both) / 2) < 0.03, `half as high: ${top(half)} of ${top(both)}`);
  const none = displaceModel(src, new Map([[0, { height: { pic } }]]), { ...settings, materialStrength: { 0: 0 } });
  assert.equal(none.most, 0);
  assert.ok(none.notes.some((t) => /strength of 0/.test(t)), none.notes.join(' '));
  const meshOnly = displaceModel(src, maps, { ...settings, source: 'none' });
  assert.equal(meshOnly.most, 0);
  assert.equal(meshOnly.vertices, 6000);
});

test('the normal maps\' green channel: forcing it the other way turns the relief inside out', () => {
  const src = boxModel();
  // ridges along x: h (texels) = A sin(2π y / 32); read with green flipped, the slopes say −h
  const W = 64, A = 3, texel = 20 / W;
  const hOf = (_x: number, y: number) => A * Math.sin((2 * Math.PI * y) / 32);
  const pic = normalMap(W, hOf);
  const maps = new Map<number, DecodedMaps>([[0, { normal: { pic } }]]);
  const want = (x: number, y: number) => hOf(x / texel, (20 - y) / texel) * texel;
  const settings = { targetVertices: 12_000, thinParts: false, detailFraction: 0.5 };
  const gl = topFit(displaceModel(src, maps, { ...settings, green: 'opengl' }), want);
  const dx = topFit(displaceModel(src, maps, { ...settings, green: 'directx' }), want);
  assert.ok(gl.corr > 0.95, `OpenGL as drawn: correlation ${gl.corr}`);
  assert.ok(dx.corr < -0.95, `DirectX: inside out, correlation ${dx.corr}`);
  assert.ok(Math.abs(gl.gain + dx.gain) < 0.1 * Math.abs(gl.gain), `as deep either way: ${gl.gain} and ${dx.gain}`);
});

test('the green channel read from the picture: a bump drawn either way is told apart, and Displace raises it either way', () => {
  const W = 64;
  const bump = (x: number, y: number) => 6 * Math.exp(-((x - 32) ** 2 + (y - 32) ** 2) / (2 * 6 * 6));
  const gl = normalMap(W, bump, 'opengl'), dx = normalMap(W, bump, 'directx');
  const a = detectConvention(gl), b = detectConvention(dx);
  assert.equal(a.convention, 'opengl');
  assert.equal(b.convention, 'directx');
  assert.ok(a.ratio > 1.3 && b.ratio > 1.3, `clear: ${a.ratio}, ${b.ratio}`);
  // nothing to tell them apart by: OpenGL, as glTF has it
  assert.equal(detectConvention(picture(8, 8, () => [128, 128, 255])).convention, 'opengl');
  const src = boxModel(), texel = 20 / W;
  const want = (x: number, y: number) => bump(x / texel, (20 - y) / texel) * texel;
  const settings = { targetVertices: 12_000, thinParts: false, detailFraction: 0.5, green: 'auto' as const };
  for (const [pic, stated] of [[gl, undefined], [dx, undefined], [dx, 'directx' as const]] as const) {
    const fit = topFit(displaceModel(src, new Map([[0, { normal: { pic, green: stated } }]]), settings), want);
    assert.ok(fit.corr > 0.9, `raised: correlation ${fit.corr}`);
  }
  // what the file states wins over the picture in 'auto' (here wrongly, to tell)
  const told = topFit(displaceModel(src, new Map([[0, { normal: { pic: gl, green: 'directx' } }]]), settings), want);
  assert.ok(told.corr < 0.5, `the file's word taken: correlation ${told.corr}`);
});

test('a file with the interchange marker states its normal maps are OpenGL; one without leaves it to Displace', async () => {
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
  const file = (marked: boolean) => glb({
    asset: { version: '2.0', ...(marked ? { extras: { modelWorkshop: { version: 1 } } } : {}) },
    images: [{ uri: png, name: 'normal.png' }, { uri: png, name: 'detail.png' }], textures: [{ source: 0 }, { source: 1 }],
    materials: [{ name: 'Skin', normalTexture: { index: 0 }, extras: { modelWorkshop: { detailNormal: { index: 1, repeat: [8, 8] } } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: { $: 0 } }, material: 0 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
  }, [{ data: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), type: 'VEC3' }]);
  const marked = (await importGltf(fileOf('m.glb', file(true)))).materials[0].maps!;
  assert.equal(marked.normal!.green, 'opengl');
  assert.equal(marked.detailNormal!.green, 'opengl');
  const plain = (await importGltf(fileOf('m.glb', file(false)))).materials[0].maps!;
  assert.equal(plain.normal!.green, undefined);
});

test('maps chosen per material in place of the model\'s own, or none', () => {
  const mk = (material: number, kind: 'normal' | 'height' | 'detailNormal', name: string) => ({ material, kind, name, bytes: new Uint8Array(1) });
  const own = [mk(0, 'normal', 'a'), mk(0, 'detailNormal', 'b'), mk(1, 'normal', 'c')];
  assert.equal(overrideMaps(own), own);
  const out = overrideMaps(own, [
    { material: 0, kind: 'normal', map: { name: 'other', bytes: new Uint8Array(2) } },
    { material: 1, kind: 'normal', map: null },
    { material: 2, kind: 'height', map: { name: 'h', bytes: new Uint8Array(3) } },
  ]);
  const names = out.map((m) => `${m.material}:${m.kind}:${m.name}`).sort();
  assert.deepEqual(names, ['0:detailNormal:b', '0:normal:other', '2:height:h']);
});

test('the index\'s nearest with a distance of one\'s own finds what trying every triangle finds', async () => {
  const { TriangleIndex, pointTriangle2 } = await import('../src/core/bvh.ts');
  const src = sphereMesh(24, 12), P = src.positions, T = src.triangles, n = T.length / 3;
  const index = new TriangleIndex({ positions: Float32Array.from(P), triangles: T });
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 30 - 15;
  for (let i = 0; i < 200; i++) {
    const x = rnd(), y = rnd(), z = rnd();
    // only the lower half's triangles count
    const d2 = (f: number) => src.material[f] !== 1 ? Infinity : pointTriangle2(x, y, z, P[T[f * 3] * 3], P[T[f * 3] * 3 + 1], P[T[f * 3] * 3 + 2], P[T[f * 3 + 1] * 3], P[T[f * 3 + 1] * 3 + 1], P[T[f * 3 + 1] * 3 + 2], P[T[f * 3 + 2] * 3], P[T[f * 3 + 2] * 3 + 1], P[T[f * 3 + 2] * 3 + 2]);
    let best = Infinity;
    for (let f = 0; f < n; f++) best = Math.min(best, d2(f));
    const got = index.nearest(x, y, z, d2)!;
    assert.ok(Math.abs(got.d2 - best) <= 1e-6 * (1 + best), `${got.d2} vs ${best}`);
    assert.equal(src.material[got.face], 1);
  }
});

test('a model that isn\'t a clean surface (two boxes sharing an edge, a stray triangle) is remeshed without coming apart', async () => {
  const { weld } = await import('../src/core/mesh.ts');
  const a = gridBox(2.5), b = gridBox(2.5);
  const P = new Float32Array(a.positions.length * 2 + 9);
  P.set(a.positions);
  for (let i = 0; i < b.positions.length; i += 3) P.set([b.positions[i] + 20, b.positions[i + 1] + 20, b.positions[i + 2]], a.positions.length + i);
  P.set([50, 50, 50, 54, 50, 50, 50, 54, 50], a.positions.length * 2);
  const nva = a.positions.length / 3;
  const T = Uint32Array.from([...a.triangles, ...Array.from(b.triangles, (v) => v + nva), nva * 2, nva * 2 + 1, nva * 2 + 2]);
  const joined = weld({ positions: P, triangles: T }).mesh;
  const m = fromIndexed(joined, { normals: cornerNormals(joined.positions, joined.triangles, 40) });
  for (const target of [3000, 300]) {
    const out = isotropicRemesh(m, target);
    const Q = out.positions, U = out.triangles;
    assert.equal(Q.length / 3, target);
    for (let f = 0; f < U.length / 3; f++) assert.ok(U[f * 3] !== U[f * 3 + 1] && U[f * 3 + 1] !== U[f * 3 + 2] && U[f * 3] !== U[f * 3 + 2]);
    assert.ok(Q.every(Number.isFinite));
    // the shared edge's ends are still there, once each
    for (const z of [0, 10]) {
      let at = 0;
      for (let v = 0; v < Q.length / 3; v++) if (Math.hypot(Q[v * 3] - 20, Q[v * 3 + 1] - 20, Q[v * 3 + 2] - z) < 1e-9) at++;
      assert.equal(at, 1, `(20, 20, ${z})`);
    }
    // the stray triangle's corners are kept
    assert.ok([[50, 50], [54, 50], [50, 54]].every(([x, y]) => { for (let v = 0; v < Q.length / 3; v++) if (Math.hypot(Q[v * 3] - x, Q[v * 3 + 1] - y, Q[v * 3 + 2] - 50) < 1e-9) return true; return false; }));
  }
});

test('seams too many to follow at the count (every triangle its own UV island) are let go, said so, and no triangle spreads across the picture', () => {
  const src = texturedBox(1), n = src.triangles.length / 3;
  for (let f = 0; f < n; f++) {
    const bu = (f % 100) / 100, bv = Math.floor(f / 100) / 100;
    src.uvs!.set([bu, bv, bu + 0.005, bv, bu, bv + 0.005], f * 6);
  }
  for (const target of [500, 4000]) {
    const notes: string[] = [];
    const out = isotropicRemesh(src, target, { notes });
    assert.equal(out.positions.length / 3, target);
    assert.ok(isClosed(out.triangles, target));
    assert.ok(notes.includes('Some triangles may cross texture seams. Increase the vertex count to keep more seams.'), notes.join(' '));
    let widest = 0;
    for (let f = 0; f < out.triangles.length / 3; f++) {
      const U = out.uvs!.subarray(f * 6, f * 6 + 6);
      widest = Math.max(widest, Math.hypot(U[0] - U[2], U[1] - U[3]), Math.hypot(U[2] - U[4], U[3] - U[5]), Math.hypot(U[4] - U[0], U[5] - U[1]));
    }
    assert.ok(widest < 0.05, `a triangle ${widest} across the picture`);
  }
  // the box with its few seams keeps them, and says nothing
  const notes: string[] = [];
  isotropicRemesh(texturedBox(1), 500, { notes });
  assert.deepEqual(notes, []);
});
