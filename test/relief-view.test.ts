// The view of Displace on the model (Remesh, Displace, Show on the model):
// the map each material is displaced by, chosen as Displace chooses it, and
// the heights it works out to with the strengths, agreeing with what
// Displace itself does; greys for the heights; small power-of-two pictures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box } from './helpers/relief.ts';
import { chosenMaps, displaceModel, type DecodedMaps } from '../src/core/relief/displace.ts';
import { reliefGreys, reliefView, viewPicture, type ViewMesh } from '../src/core/relief/relief-view.ts';
import { faceNormals } from '../src/core/relief/rmesh.ts';
import type { FinishSource } from '../src/core/finish-map.ts';
import type { Picture } from '../src/core/texpaint.ts';

/** A 20 × 20 × 10 box, UVs planar from above (u = x / 20, v = 1 − y / 20), its top material 0, the rest 1. */
function boxModel(): FinishSource {
  const mesh = box(20, 20, 10, 2);
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const N = faceNormals(P, T);
  const uvs = new Float32Array(n * 6), faceMaterial = new Uint16Array(n);
  for (let f = 0; f < n; f++) {
    for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; uvs[f * 6 + k * 2] = P[v * 3] / 20; uvs[f * 6 + k * 2 + 1] = 1 - P[v * 3 + 1] / 20; }
    faceMaterial[f] = N[f * 3 + 2] > 0.9 ? 0 : 1;
  }
  return { mesh, uvs, vertexColours: null, faceMaterial, faceGroup: new Uint32Array(n), paint: null };
}
const viewMesh = (s: FinishSource): ViewMesh => ({ positions: s.mesh.positions, triangles: s.mesh.triangles, uvs: s.uvs, faceMaterial: s.faceMaterial });

const picture = (w: number, h: number, px: (x: number, y: number) => [number, number, number]): Picture => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = px(x, y); data.set([...c, 255], (y * w + x) * 4); }
  return { width: w, height: h, data };
};
const at = (g: { width: number; data: Float32Array }, x: number, y: number) => g.data[y * g.width + x];

test('the map used follows Heights from, as Displace chooses it', () => {
  const pic = picture(4, 4, () => [128, 128, 128]);
  const both: DecodedMaps = { height: { pic }, normal: { pic } };
  assert.equal(chosenMaps(both, 'auto').height?.pic, pic);
  assert.equal(chosenMaps(both, 'auto').normal, undefined);
  assert.equal(chosenMaps(both, 'normal').normal?.pic, pic);
  assert.equal(chosenMaps(both, 'normal').height, undefined);
  assert.equal(chosenMaps({ normal: { pic } }, 'height').normal, undefined);
  assert.deepEqual(chosenMaps(both, 'none'), {});
});

test('a height map shows the heights Displace moves by, with each strength; a material without a map stays as it is', () => {
  const src = boxModel();
  const pic = picture(64, 64, (x, y) => (Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 16 ? [255, 255, 255] : [128, 128, 128]));
  const maps = new Map<number, DecodedMaps>([[0, { height: { pic, midLevel: 128 / 255, depth: 1 } }]]);
  const v = reliefView(viewMesh(src), maps, { strength: 2 }, 2);
  assert.equal(v.materials.length, 2);
  const top = v.materials[0];
  assert.equal(top.kind, 'height');
  assert.equal(top.picture, pic);
  assert.ok(Math.abs(at(top.heights!, 32, 32) - 2 * (1 - 128 / 255)) < 1e-5, `centre ${at(top.heights!, 32, 32)}`);
  assert.ok(Math.abs(at(top.heights!, 2, 2)) < 1e-6, 'mid grey stays');
  assert.equal(v.materials[1].kind, null);
  assert.equal(v.materials[1].heights, null);
  assert.ok(Math.abs(v.most - 2 * (1 - 128 / 255)) < 1e-5, `most ${v.most}`);
  // the material's own strength on top; 0 leaves it flat; Heights from Nothing moves nothing
  const half = reliefView(viewMesh(src), maps, { strength: 2, materialStrength: { 0: 0.5 } }, 2);
  assert.ok(Math.abs(at(half.materials[0].heights!, 32, 32) - (1 - 128 / 255)) < 1e-5);
  const flat = reliefView(viewMesh(src), maps, { materialStrength: { 0: 0 } }, 2);
  assert.equal(flat.materials[0].kind, 'height');
  assert.equal(flat.materials[0].heights, null);
  assert.equal(flat.most, 0);
  assert.equal(reliefView(viewMesh(src), maps, { source: 'none' }, 2).materials[0].kind, null);
  assert.equal(reliefView(viewMesh(src), maps, { source: 'normal' }, 2).materials[0].kind, null);
  // Most displacement caps it
  assert.ok(Math.abs(at(reliefView(viewMesh(src), maps, { strength: 2, maxDisplacement: 0.25 }, 2).materials[0].heights!, 32, 32) - 0.25) < 1e-6);
});

test('a normal map shows the relief Displace makes from it: out where it moves out, in where it moves in, about as far', () => {
  const src = boxModel();
  const W = 64, A = 3;
  const hOf = (x: number, y: number) => A * Math.sin((2 * Math.PI * x) / 32) * Math.sin((2 * Math.PI * y) / 32);
  const pic = picture(W, W, (x, y) => {
    const p = (hOf(x + 0.5 + 0.01, y + 0.5) - hOf(x + 0.5 - 0.01, y + 0.5)) / 0.02, q = (hOf(x + 0.5, y + 0.5 + 0.01) - hOf(x + 0.5, y + 0.5 - 0.01)) / 0.02;
    const inv = 1 / Math.sqrt(1 + p * p + q * q);
    return [Math.round((-p * inv * 0.5 + 0.5) * 255), Math.round((q * inv * 0.5 + 0.5) * 255), Math.round((inv * 0.5 + 0.5) * 255)];
  });
  const maps = new Map<number, DecodedMaps>([[0, { normal: { pic } }]]);
  const settings = { detailFraction: 0.5 };
  const v = reliefView(viewMesh(src), maps, settings, 2);
  const g = v.materials[0].heights!;
  assert.equal(v.materials[0].kind, 'normal');
  // against what Displace does: the vertices of the top, read at their UVs on the view's heights
  const out = displaceModel(src, maps, { targetVertices: 20_000, thinParts: false, ...settings });
  const P = out.model.mesh.positions;
  let sxy = 0, sxx = 0, syy = 0;
  for (let k = 0; k < P.length / 3; k++) {
    const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
    if (z < 9 || x < 3 || x > 17 || y < 3 || y > 17) continue;
    const gx = Math.min(W - 1, Math.floor((x / 20) * W)), gy = Math.min(W - 1, Math.floor((1 - y / 20) * W));
    const view = at(g, gx, gy), got = z - 10;
    sxy += view * got; sxx += view * view; syy += got * got;
  }
  const corr = sxy / Math.sqrt(sxx * syy), gain = sxy / sxx;
  assert.ok(corr > 0.9, `correlation ${corr}`);
  assert.ok(gain > 0.6 && gain < 1.5, `gain ${gain}`);
  // twice the strength, twice the heights
  const twice = reliefView(viewMesh(src), maps, { ...settings, strength: 2 }, 2).materials[0].heights!;
  assert.ok(Math.abs(at(twice, 8, 8) - 2 * at(g, 8, 8)) < 1e-6);
});

test('greys: mid grey does not move, white is pushed out the most, black pushed in', () => {
  const g = { width: 3, height: 1, data: Float32Array.from([0, 0.5, -0.5]) };
  const c = reliefGreys(g, 0.5);
  assert.deepEqual([c[0], c[4], c[8]], [128, 255, 0]);
  assert.equal(c[3], 255);
  assert.deepEqual([...reliefGreys(g, 0).filter((_, i) => i % 4 === 0)], [128, 128, 128]);
});

test('pictures for the view are made small, at a power of two across', () => {
  const p = viewPicture(picture(1000, 300, (x) => [x % 256, 0, 0]), 512);
  assert.deepEqual([p.width, p.height], [512, 256]);
  const same = picture(64, 64, () => [1, 2, 3]);
  assert.equal(viewPicture(same), same);
});

test('the cosine transform comes back to where it started at every size, a power of two too (normal maps are integrated by it)', async () => {
  const { dct2 } = await import('../src/core/relief/maps.ts');
  for (const [w, h] of [[2, 2], [8, 4], [64, 64], [15, 6]]) {
    const d = Float64Array.from({ length: w * h }, (_, i) => Math.sin(i * 1.3) + 0.2 * i);
    const back = dct2(dct2(d, w, h, false), w, h, true);
    let worst = 0;
    for (let i = 0; i < d.length; i++) worst = Math.max(worst, Math.abs(back[i] - d[i]));
    assert.ok(worst < 1e-9, `${w} × ${h}: ${worst}`);
  }
});

test('Show on the model leaves a material flat, as Displace does, when its normal map has a mask in red', () => {
  const src = boxModel();
  // red a mask (mostly 250), green some grooves, blue worked out from the two
  const pic = picture(64, 64, (x, y) => {
    const r = x > 4 && x < 12 && y > 4 && y < 12 ? 90 : 250, g = y % 16 === 0 ? 200 : y % 16 === 1 ? 60 : 128;
    const nx = r / 127.5 - 1, ny = g / 127.5 - 1, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    return [r, g, Math.round((nz * 0.5 + 0.5) * 255)];
  });
  const v = reliefView(viewMesh(src), new Map<number, DecodedMaps>([[0, { normal: { pic } }]]), { materialNames: ['Top', 'Sides'] }, 2);
  assert.equal(v.materials[0].kind, null);
  assert.equal(v.most, 0);
  assert.match(v.notes.join(' '), /^The normal map of Top doesn't read as a normal map/);
});
