import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edt, thinPixels } from '../src/core/thin.ts';

test('the distance transform gives each pixel its squared distance to the nearest seed', () => {
  const w = 9, h = 7, g = new Float64Array(w * h).fill(Infinity);
  g[3 * w + 4] = 0; // the middle
  g[0] = 0; // a corner
  edt(g, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const want = Math.min((x - 4) ** 2 + (y - 3) ** 2, x * x + y * y);
    assert.equal(g[y * w + x], want, `(${x}, ${y})`);
  }
});

/** A label picture: colour 0 everywhere, a vertical stripe of colour 1 `width` pixels wide, nothing in the top rows. */
function stripe(width: number, w = 60, h = 40) {
  const labels = new Int16Array(w * h);
  const x0 = 20;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = y < 3 ? -1 : x >= x0 && x < x0 + width ? 1 : 0;
  return { labels, w, h, x0 };
}

test('a stripe narrower than the nozzle is too thin, a wider one is not', () => {
  for (const [width, nozzle, thin] of [[4, 8, true], [6, 8, true], [8, 8, false], [12, 8, false], [3, 2.5, false]] as const) {
    const s = stripe(width);
    const out = thinPixels(s.labels, s.w, s.h, nozzle);
    const mid = 20 * s.w + s.x0 + Math.floor(width / 2);
    assert.equal(!!out[mid], thin, `a ${width} px stripe with a ${nozzle} px nozzle`);
    // the wide colour round it is never thin, nor the empty rows
    assert.equal(out[20 * s.w + 5], 0);
    assert.equal(out[s.w + 30], 0);
  }
});

test('a corner of a wide area stays printable, a thin spike off it does not', () => {
  const w = 50, h = 50, labels = new Int16Array(w * h);
  // colour 1: a 20 × 20 block with a 2 px spike 15 px long out of its right side
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) labels[y * w + x] = 1;
  for (let y = 19; y < 21; y++) for (let x = 30; x < 45; x++) labels[y * w + x] = 1;
  const out = thinPixels(labels, w, h, 6);
  assert.equal(out[20 * w + 20], 0, 'the block');
  assert.equal(out[11 * w + 11], 0, 'its corner');
  assert.equal(out[19 * w + 40], 1, 'the spike');
});
