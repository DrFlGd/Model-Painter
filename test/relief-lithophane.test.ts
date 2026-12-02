// Lithophanes: a picture half dark, half light, as a flat plate and curved,
// each one closed solid of the thicknesses asked for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lithophane } from '../src/core/relief/lithophane.ts';
import { isClosed, signedVolume } from '../src/core/relief/rmesh.ts';

const halves = () => {
  const w = 40, h = 20, data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = i % w < w / 2 ? 0 : 255; data.set([v, v, v, 255], i * 4); }
  return { width: w, height: h, data };
};

test('a flat lithophane: thick where dark, thin where light, framed', () => {
  const l = lithophane(halves(), { width: 20, thinnest: 1, thickest: 3, border: 2, step: 0.25 });
  const P = l.mesh.positions, nv = P.length / 3;
  assert.ok(isClosed(l.mesh.triangles, nv), 'closed');
  const v = signedVolume(P, l.mesh.triangles);
  // frame 24 × 14 − 20 × 10 at 3 mm, the picture half at 3 and half at 1
  assert.ok(Math.abs(v - (136 * 3 + 100 * 3 + 100 * 1)) < 8, `volume ${v}`);
  assert.deepEqual(l.size.map((x) => Math.round(x * 100) / 100), [24, 14, 3]);
  // the relief side has the picture's UVs
  assert.ok(l.faceMaterial.some((m) => m === 0) && l.uvs.length === l.faceMaterial.length * 6);
  const inv = lithophane(halves(), { width: 20, thinnest: 1, thickest: 3, border: 0, step: 0.25, invert: true });
  // inverted: the light half thick; the dark half at x < 10 is thin
  let thinLeft = true;
  for (let k = 0; k < inv.mesh.positions.length / 3; k++) if (inv.mesh.positions[k * 3] < 9 && inv.mesh.positions[k * 3 + 2] > 1.01) thinLeft = false;
  assert.ok(thinLeft);
});

test('a curved lithophane is closed and bends round', () => {
  const l = lithophane(halves(), { width: 60, thinnest: 1, thickest: 3, border: 2, step: 0.5, shape: 'curved', arc: 120 });
  const P = l.mesh.positions;
  assert.ok(isClosed(l.mesh.triangles, P.length / 3));
  assert.ok(signedVolume(P, l.mesh.triangles) > 0, 'outward');
  // 64 mm round 120°: a chord of 2 R sin 60° with R = 64 / (2π / 3)
  const R = 64 / ((2 * Math.PI) / 3);
  assert.ok(Math.abs(l.size[0] - 2 * (R + 3) * Math.sin(Math.PI / 3)) < 0.5, `across ${l.size[0]}`);
});
