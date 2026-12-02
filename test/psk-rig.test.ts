// ActorX skeletal meshes (.psk): their bones (REFSKELT) and raw weights
// (RAWWEIGHTS) read into the model's rig, mirrored in Y with the mesh, so a
// bone turned moves the points it holds and leaves the rest.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importPsk } from '../src/core/import/psk.ts';
import { posePositions } from '../src/core/pose/rig.ts';
import { fileOf } from './helpers/gltf.ts';

function chunk(id: string, size: number, count: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(32 + body.length);
  for (let i = 0; i < id.length; i++) out[i] = id.charCodeAt(i);
  const dv = new DataView(out.buffer);
  dv.setInt32(24, size, true); dv.setInt32(28, count, true);
  out.set(body, 32);
  return out;
}

/** Two bones (the spine 100 cm above the root, turned a quarter about Z), a triangle on each. */
function psk(): Uint8Array {
  const points = [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 190, 10, 0, 190, 0, 10, 190];
  const P = new DataView(new ArrayBuffer(points.length * 4));
  points.forEach((x, i) => P.setFloat32(i * 4, x, true));
  const W = new DataView(new ArrayBuffer(6 * 16));
  for (let w = 0; w < 6; w++) { W.setUint16(w * 16, w, true); W.setFloat32(w * 16 + 4, w / 6, true); }
  const F = new DataView(new ArrayBuffer(2 * 12));
  [0, 1, 2, 3, 4, 5].forEach((w, i) => F.setUint16(Math.floor(i / 3) * 12 + (i % 3) * 2, w, true));
  const M = new Uint8Array(88); M.set(new TextEncoder().encode('Body'));
  const B = new DataView(new ArrayBuffer(2 * 120));
  const bone = (i: number, name: string, parent: number, q: number[], p: number[]) => {
    new Uint8Array(B.buffer).set(new TextEncoder().encode(name), i * 120);
    B.setInt32(i * 120 + 72, parent, true);
    q.forEach((x, k) => B.setFloat32(i * 120 + 76 + k * 4, x, true));
    p.forEach((x, k) => B.setFloat32(i * 120 + 92 + k * 4, x, true));
  };
  const s = Math.SQRT1_2;
  bone(0, 'Root', 0, [0, 0, 0, 1], [0, 0, 0]);
  bone(1, 'Spine', 0, [0, 0, s, s], [0, 0, 100]);
  const R = new DataView(new ArrayBuffer(6 * 12));
  for (let p = 0; p < 6; p++) { R.setFloat32(p * 12, 1, true); R.setInt32(p * 12 + 4, p, true); R.setInt32(p * 12 + 8, p < 3 ? 0 : 1, true); }
  const parts = [
    chunk('ACTRHEAD', 0, 0, new Uint8Array(0)), chunk('PNTS0000', 12, 6, new Uint8Array(P.buffer)), chunk('VTXW0000', 16, 6, new Uint8Array(W.buffer)),
    chunk('FACE0000', 12, 2, new Uint8Array(F.buffer)), chunk('MATT0000', 88, 1, M), chunk('REFSKELT', 120, 2, new Uint8Array(B.buffer)),
    chunk('RAWWEIGHTS', 12, 6, new Uint8Array(R.buffer)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

test('an ActorX skeletal mesh: its bones and weights make a rig, mirrored with the mesh', async () => {
  const model = await importPsk(fileOf('two.psk', psk()));
  const rig = model.rig!;
  assert.deepEqual(rig.names, ['Root', 'Spine']);
  assert.deepEqual([...rig.parents], [-1, 0]);
  // the spine stands 100 cm up, as the file has it
  assert.deepEqual(Array.from(rig.bindWorld.subarray(16 + 12, 16 + 15), (x) => Math.round(x * 1e6) / 1e6), [0, 0, 100]);
  const P = model.mesh.positions;
  const before = Array.from(P);
  const posed = posePositions(rig, P, { bones: { Spine: [0, 90, 0] } });
  for (let v = 0; v < P.length / 3; v++) {
    const high = P[v * 3 + 2] > 100;
    const moved = Math.hypot(...[0, 1, 2].map((d) => posed[v * 3 + d] - before[v * 3 + d]));
    if (!high) assert.ok(moved < 1e-6, 'the root\'s points stay');
    else {
      assert.ok(moved > 1, 'the spine\'s points move');
      // turned about the spine's point: as far from it as before
      const r0 = Math.hypot(before[v * 3], before[v * 3 + 1], before[v * 3 + 2] - 100);
      const r1 = Math.hypot(posed[v * 3], posed[v * 3 + 1], posed[v * 3 + 2] - 100);
      assert.ok(Math.abs(r0 - r1) < 1e-4);
    }
  }
});
