import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraCentre, cameraMatrix, rotation, type Pinhole, type Vec3 } from '../src/core/photo/camera.ts';
import { depthMap, photoLayer, seenAt, type PhotoPicture } from '../src/core/photo/project.ts';
import { changedFaces, joinPalettes, paintFromPhotos, photoLayers, suggestFromPhotos } from '../src/core/photo/paint.ts';
import { codeShares } from '../src/core/paint-tree.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import type { RGB } from '../src/core/colour.ts';

function lookAt(eye: Vec3, at: Vec3, f: number, cx: number, cy: number): Pinhole {
  const fw = norm(sub(at, eye));
  const right = norm(cross(fw, [0, 0, 1]));
  const down = cross(fw, right);
  const R = [...right, ...down, ...fw];
  return { R, t: [-dot(right, eye), -dot(down, eye), -dot(fw, eye)], f, cx, cy };
}
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** An axis-aligned box from lo to hi, its triangles wound outwards. */
function box(lo: Vec3, hi: Vec3, base = 0, into?: { p: number[]; t: number[] }): { p: number[]; t: number[] } {
  const out = into ?? { p: [], t: [] };
  const C = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const start = out.p.length / 3;
  for (const c of C) out.p.push(...c.map((v, d) => (v ? hi[d] : lo[d])));
  for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
    out.t.push(start + q[0], start + q[1], start + q[2], start + q[0], start + q[2], start + q[3]);
  }
  void base;
  return out;
}
const meshOf = (b: { p: number[]; t: number[] }): IndexedMesh => ({ positions: Float32Array.from(b.p), triangles: Uint32Array.from(b.t) });
const normal = (m: IndexedMesh, f: number): Vec3 => {
  const P = m.positions, T = m.triangles, a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
  return norm(cross([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]));
};

/**
 * A photo of a mesh, made by casting a ray through every pixel: the nearest
 * triangle's colour there (`colour` of the point and the triangle's normal),
 * see-through where the ray misses.
 */
function photograph(mesh: IndexedMesh, cam: Pinhole, w: number, h: number, colour: (p: Vec3, n: Vec3) => RGB): PhotoPicture {
  const data = new Uint8Array(w * h * 4);
  const C = cameraCentre(cam), Rt = [cam.R[0], cam.R[3], cam.R[6], cam.R[1], cam.R[4], cam.R[7], cam.R[2], cam.R[5], cam.R[8]];
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dc = [(x + 0.5 - cam.cx) / cam.f, (y + 0.5 - cam.cy) / cam.f, 1];
    const d: Vec3 = [Rt[0] * dc[0] + Rt[1] * dc[1] + Rt[2] * dc[2], Rt[3] * dc[0] + Rt[4] * dc[1] + Rt[5] * dc[2], Rt[6] * dc[0] + Rt[7] * dc[1] + Rt[8] * dc[2]];
    let best = Infinity, face = -1;
    for (let f = 0; f < n; f++) {
      const a: Vec3 = [P[T[f * 3] * 3], P[T[f * 3] * 3 + 1], P[T[f * 3] * 3 + 2]];
      const b: Vec3 = [P[T[f * 3 + 1] * 3], P[T[f * 3 + 1] * 3 + 1], P[T[f * 3 + 1] * 3 + 2]];
      const c: Vec3 = [P[T[f * 3 + 2] * 3], P[T[f * 3 + 2] * 3 + 1], P[T[f * 3 + 2] * 3 + 2]];
      const e1 = sub(b, a), e2 = sub(c, a), pv = cross(d, e2), det = dot(e1, pv);
      if (Math.abs(det) < 1e-12) continue;
      const tv = sub(C, a), u = dot(tv, pv) / det;
      if (u < 0 || u > 1) continue;
      const qv = cross(tv, e1), v = dot(d, qv) / det;
      if (v < 0 || u + v > 1) continue;
      const t = dot(e2, qv) / det;
      if (t > 1e-6 && t < best) { best = t; face = f; }
    }
    const i = (y * w + x) * 4;
    if (face < 0) continue;
    const c = colour([C[0] + d[0] * best, C[1] + d[1] * best, C[2] + d[2] * best], normal(mesh, face));
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { width: w, height: h, data };
}

const RED: RGB = [210, 30, 30], BLUE: RGB = [30, 50, 210], WHITE: RGB = [240, 240, 240];
const hexes = (p: RGB[]) => p.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join(''));
const near = (a: RGB, b: RGB, tol = 24) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const CUBE = meshOf(box([-20, -20, 0], [20, 20, 40]));
const FRONT = lookAt([0, -200, 20], [0, 0, 20], 400, 100, 80);

test('the depth pass keeps the nearest surface, and a point behind it is not seen', () => {
  // a near square in front of a far one, both facing the camera
  const two = meshOf(box([-10, -30, 10], [10, -28, 30], 0, box([-20, 20, 0], [20, 22, 40])));
  const M = cameraMatrix(FRONT);
  const depth = depthMap(two, M, 200, 160, 1);
  // the middle of the picture is the near box's front, 170 mm away; off to the side the far box at 220
  assert.ok(Math.abs(depth[80 * 200 + 100] - 170) < 0.01, `middle ${depth[80 * 200 + 100]}`);
  assert.ok(Math.abs(depth[80 * 200 + 100 + 30] - 220) < 0.01, `side ${depth[80 * 200 + 130]}`);
  assert.equal(depth[0], Infinity);
  const layer = photoLayer(two, { picture: photograph(two, FRONT, 200, 160, () => RED), camera: FRONT });
  assert.ok(seenAt(layer, 0, -30, 20) >= 0, 'the near box\'s front is seen');
  assert.equal(seenAt(layer, 0, 20, 20), -1, 'the far box\'s front behind it is not');
  assert.ok(seenAt(layer, 15, 20, 20) >= 0, 'but its side beyond the near box is');
  assert.equal(seenAt(layer, 0, 22, 20), -1, 'and its back is hidden by its front');
});

test('each triangle counts by how squarely it faces the camera, and the back not at all', () => {
  const layer = photoLayer(CUBE, { picture: photograph(CUBE, FRONT, 200, 160, () => RED), camera: FRONT });
  for (let f = 0; f < 12; f++) {
    const n = normal(CUBE, f);
    if (n[1] < -0.9) assert.ok(layer.weights[f] > 0.9, `front ${f}: ${layer.weights[f]}`);
    else assert.equal(layer.weights[f], 0, `face ${f} facing ${n}: ${layer.weights[f]}`);
  }
});

test('a photo paints the faces it sees, split where its colours change, through the palette', () => {
  // the front: red on the left, blue on the right
  const pic = photograph(CUBE, FRONT, 200, 160, (p) => (p[0] < 0 ? RED : BLUE));
  const layers = photoLayers(CUBE, [{ picture: pic, camera: FRONT }]);
  const s = suggestFromPhotos(CUBE, layers, { colours: 2, vivid: 0 });
  assert.equal(s.palette.length, 2);
  assert.ok(s.palette.some((c) => near(c, RED)) && s.palette.some((c) => near(c, BLUE)), `suggested ${s.palette.map(String)}`);
  const r = paintFromPhotos(CUBE, layers, { palette: hexes([WHITE, RED, BLUE]), feature: 0.5, smoothing: 0, speck: 0 });
  let front = 0;
  for (let f = 0; f < 12; f++) {
    const n = normal(CUBE, f);
    if (n[1] < -0.9) {
      front++;
      assert.equal(r.seen[f], 1);
      const code = r.codes.get(f);
      assert.ok(code, `front triangle ${f} is split`);
      const shares = new Float64Array(4);
      codeShares(code!, shares);
      // states are colour + 1: red is 2, blue 3, nothing white
      assert.ok(shares[2] > 0.15 && shares[3] > 0.15 && shares[1] < 0.02, `shares ${[...shares].map((v) => v.toFixed(2))}`);
    } else assert.equal(r.seen[f], 0, `face ${f} is not seen`);
  }
  assert.equal(front, 2);
  // the split follows x = 0 across the front: half red, half blue, to within a feature
  assert.ok(Math.abs(r.coverage[1] - r.coverage[2]) < 0.05, `coverage ${r.coverage}`);
  // only what the photo sees changes: the rest keep their paint
  const now = { faceMaterial: new Uint8Array(12).fill(0), codes: new Map<number, string>() };
  const changed = changedFaces(now, r);
  assert.deepEqual(changed.map(([f]) => f).sort(), [...Array(12).keys()].filter((f) => r.seen[f]));
});

test('photos from two sides: each triangle takes the colours of the one facing it more squarely', () => {
  const side = lookAt([170, -100, 20], [0, 0, 20], 400, 100, 80);
  const front = photograph(CUBE, FRONT, 200, 160, () => RED);
  const angled = photograph(CUBE, side, 200, 160, () => BLUE);
  const layers = photoLayers(CUBE, [{ picture: front, camera: FRONT }, { picture: angled, camera: side }]);
  const r = paintFromPhotos(CUBE, layers, { palette: hexes([WHITE, RED, BLUE]), smoothing: 0, speck: 0 });
  for (let f = 0; f < 12; f++) {
    const n = normal(CUBE, f);
    // the front is seen by both, more squarely from the front: red; the right side only from the angle: blue
    if (n[1] < -0.9) { assert.ok(layers[1].weights[f] > 0 && layers[0].weights[f] > layers[1].weights[f]); assert.equal(r.faceMaterial[f], 1, `front ${f}`); assert.equal(r.codes.get(f), undefined); }
    else if (n[0] > 0.9) assert.equal(r.faceMaterial[f], 2, `right ${f}`);
    else assert.equal(r.seen[f], 0, `face ${f}`);
  }
});

test('a photo turned about its camera still lands where it should', () => {
  // the same front view, the camera rolled 90°: left is up the picture now
  const rolled = { ...FRONT, R: (() => { const Z = rotation([0, 0, Math.PI / 2]), R = FRONT.R, o: number[] = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(Z[r * 3] * R[c] + Z[r * 3 + 1] * R[3 + c] + Z[r * 3 + 2] * R[6 + c]); return o; })() };
  rolled.t = [-dot([rolled.R[0], rolled.R[1], rolled.R[2]], [0, -200, 20]), -dot([rolled.R[3], rolled.R[4], rolled.R[5]], [0, -200, 20]), -dot([rolled.R[6], rolled.R[7], rolled.R[8]], [0, -200, 20])];
  rolled.cx = 80; rolled.cy = 100;
  const pic = photograph(CUBE, rolled, 160, 200, (p) => (p[2] > 20 ? RED : BLUE));
  const r = paintFromPhotos(CUBE, photoLayers(CUBE, [{ picture: pic, camera: rolled }]), { palette: hexes([WHITE, RED, BLUE]), smoothing: 0, speck: 0 });
  // the top half of the front red, the bottom blue
  assert.ok(Math.abs(r.coverage[1] - 0.5) < 0.05 && Math.abs(r.coverage[2] - 0.5) < 0.05, `coverage ${r.coverage}`);
});

test('the suggested colours join the palette the model has', () => {
  // a near white, and a shaded white (darker, as a photo has it), are the white there already
  const j = joinPalettes([WHITE, [20, 20, 20]], [RED, [241, 239, 240], [215, 215, 215], BLUE]);
  assert.deepEqual(j.palette, [WHITE, [20, 20, 20], RED, BLUE]);
  assert.equal(j.added, 2);
  const full = joinPalettes(Array.from({ length: 15 }, (_, i): RGB => [i * 16, 0, 0]), [[0, 200, 0], [0, 0, 250]]);
  assert.equal(full.palette.length, 16);
  assert.equal(full.dropped, 1);
});

test('no photo that sees the model: says so', () => {
  const away = lookAt([0, 200, 20], [0, 400, 20], 400, 100, 80);
  const layers = photoLayers(CUBE, [{ picture: photograph(CUBE, away, 200, 160, () => RED), camera: away }]);
  assert.throws(() => suggestFromPhotos(CUBE, layers, {}), /None of the photos sees the model/);
  assert.throws(() => paintFromPhotos(CUBE, layers, { palette: ['#ff0000'] }), /None of the photos/);
});
