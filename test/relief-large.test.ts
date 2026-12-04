// Displace's "Keep thin parts from passing through themselves" on a mesh the
// size a refined game model reaches: the crossing search must finish (it once
// spread every triangle's size into Math.max, which overflows the call stack
// past roughly a hundred thousand triangles) and still find the crossings.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crossingPairs } from '../src/core/relief/room.ts';

test('crossing triangles are found on a mesh of a few hundred thousand triangles', () => {
  // one upright triangle through a flat 400 × 400 mm sheet of 1 mm squares (320 000 triangles)
  const N = 400;
  const P: number[] = [100.3, 100.4, -5, 103.3, 100.4, -5, 101.8, 100.4, 5];
  const T: number[] = [0, 1, 2];
  const at = (i: number, j: number) => 3 + i * (N + 1) + j;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) P.push(i, j, 0);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) T.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  const faces = Int32Array.from({ length: T.length / 3 }, (_, f) => f);
  assert.ok(faces.length > 300_000);
  const t0 = performance.now();
  const pairs = crossingPairs(Float64Array.from(P), Uint32Array.from(T), faces);
  const ms = performance.now() - t0;
  // the upright triangle's two slanted edges pass through the sheet; nothing else crosses
  assert.ok(pairs.length >= 2, `found ${pairs.length}`);
  for (const [f, g] of pairs) assert.ok(f === 0 || g === 0, `sheet triangles ${f} and ${g} reported crossing`);
  assert.ok(ms < 30_000, `took ${Math.round(ms)} ms`);
});
