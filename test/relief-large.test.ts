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

test('the crossing search finds the same pairs as testing every pair', () => {
  // four hundred small triangles tumbled in a box, so many cross
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const P: number[] = [], T: number[] = [];
  for (let f = 0; f < 400; f++) {
    const c = [rnd() * 20, rnd() * 20, rnd() * 20];
    for (let k = 0; k < 3; k++) P.push(c[0] + (rnd() - 0.5) * 3, c[1] + (rnd() - 0.5) * 3, c[2] + (rnd() - 0.5) * 3);
    T.push(f * 3, f * 3 + 1, f * 3 + 2);
  }
  // and some sharing corners, which never count
  for (let f = 0; f < 80; f++) T.push(f * 3, (f + 1) * 3 + 1, (f + 2) * 3 + 2);
  const faces = Int32Array.from({ length: T.length / 3 }, (_, f) => f);
  const brute = new Set<string>();
  const all = crossingPairs(Float64Array.from(P), Uint32Array.from(T), faces);
  for (let f = 0; f < faces.length; f++) for (let g = f + 1; g < faces.length; g++) {
    if (crossingPairs(Float64Array.from(P), Uint32Array.from(T), [f, g]).length) brute.add(`${f},${g}`);
  }
  const got = new Set(all.map(([f, g]) => `${f},${g}`));
  assert.ok(brute.size > 50, `only ${brute.size} crossings to find`);
  assert.equal(got.size, all.length, 'a pair reported twice');
  assert.deepEqual([...got].sort(), [...brute].sort());
});

test('long spikes among small triangles fall back to the nearest few and still finish', () => {
  // 30 000 tiny triangles on a sheet and 600 spikes 100 mm long through it
  const P: number[] = [], T: number[] = [];
  const N = 120;
  const at = (i: number, j: number) => i * (N + 1) + j;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) P.push(i * 0.05, j * 0.05, 0);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) T.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  for (let s = 0; s < 600; s++) {
    const x = 0.013 + (s % 25) * 0.24, y = 0.021 + Math.floor(s / 25) * 0.24, b = P.length / 3;
    P.push(x, y, -50, x + 0.01, y + 0.003, 50, x + 0.004, y + 0.006, 0.5);
    T.push(b, b + 1, b + 2);
  }
  const faces = Int32Array.from({ length: T.length / 3 }, (_, f) => f);
  const sheet = 2 * N * N;
  const t0 = performance.now();
  const pairs = crossingPairs(Float64Array.from(P), Uint32Array.from(T), faces);
  assert.ok(performance.now() - t0 < 20_000);
  for (const [f, g] of pairs) assert.ok(f >= sheet || g >= sheet, `sheet triangles ${f} and ${g} reported crossing`);
  assert.ok(pairs.length > 0);
});
