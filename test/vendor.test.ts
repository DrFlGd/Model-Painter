// The code vendored from Print Factory: SVG to contours, the contour helpers,
// and the picture tracing (quantise, clean up, trace) that Prepare image uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSvg, pathToContours, parseTransform } from '../src/vendor/svg.ts';
import {
  area, bounds, centerOn, centroid, clean, fitInto, islands, orient, perimeter, pointAlong, pointCount, pointInside, rectSize, reverse, rotate, signedArea, simplify, weld,
} from '../src/vendor/contour.ts';
import { adjust, cleanLabels, createRaster, downscale, mapToPalette, oklab, oklabToRgb, quantize, removeBackground, traceImage, traceLabels, traceMask } from '../src/vendor/trace.ts';

const near = (a: number, b: number, tol = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≈ ${b}`);

test('contours: area, orientation, bounds, inside, centroid, perimeter', () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10]; // counter-clockwise
  near(signedArea(square), 100);
  near(signedArea(reverse(square)), -100);
  near(signedArea(orient(reverse(square))), 100);
  assert.equal(pointCount(square), 4);
  const hole = reverse([3, 3, 7, 3, 7, 7, 3, 7]);
  near(area([square, hole]), 84);
  assert.deepEqual(bounds([square]), { minX: 0, minY: 0, maxX: 10, maxY: 10 });
  assert.ok(pointInside([square, hole], 1, 1));
  assert.ok(!pointInside([square, hole], 5, 5), 'inside the hole');
  assert.deepEqual(centroid(square).map((v) => +v.toFixed(6)), [5, 5]);
  near(perimeter(square), 40);
  const p = pointAlong(square, 0.125); // 5 along the first side
  near(p.x, 5); near(p.y, 0);
  const groups = islands([square, hole, [20, 0, 22, 0, 22, 2, 20, 2]]);
  assert.equal(groups.length, 2);
  assert.equal(groups.find((g) => g.holes.length)?.holes.length, 1);
  const r = rectSize(bounds(rotate([square], 90, 5, 5)));
  near(r.width, 10, 1e-9); near(r.cx, 5, 1e-9);
  const c = rectSize(bounds(centerOn([square], 0, 0)));
  near(c.cx, 0); near(c.cy, 0);
  const fit = fitInto([square], 5, 2);
  near(fit.scale, 0.2);
});

test('contours: weld, simplify and clean', () => {
  assert.equal(pointCount(weld([0, 0, 0, 0, 1, 0, 1, 1, 1, 1 + 1e-6, 0, 1])), 4);
  // points along a straight side go
  const wobbly = [0, 0, 5, 0.01, 10, 0, 10, 10, 0, 10];
  assert.equal(pointCount(simplify(wobbly, 0.1)), 4);
  assert.equal(clean([[0, 0, 1, 0, 1, 1e-9], [0, 0, 1, 0, 1, 1, 0, 1]]).length, 1, 'a sliver goes');
});

test('SVG: shapes, transforms, viewBox, fills and Y up', () => {
  const doc = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="200mm">
    <defs><rect id="hidden" width="5" height="5"/></defs>
    <g transform="translate(10 5)" fill="#ff0000">
      <rect x="0" y="0" width="20" height="10"/>
      <circle cx="40" cy="10" r="5" fill="blue"/>
    </g>
    <path id="tri" d="M0 50 L10 40 L20 50 Z" fill-rule="evenodd"/>
    <polygon points="60,0 70,0 70,10" fill="none"/>
  </svg>`, 0.01);
  assert.deepEqual(doc.viewBox, [0, 0, 100, 50]);
  const fills = doc.shapes.map((s) => s.fill);
  assert.ok(fills.includes('#ff0000') && fills.includes('blue'), `fills: ${fills.join(', ')}`);
  assert.ok(!doc.shapes.some((s) => s.contours.some((c) => Math.abs(signedArea(c)) === 25)), 'nothing from <defs>');
  const rect = doc.shapes.find((s) => s.fill === '#ff0000')!;
  near(Math.abs(area(rect.contours)), 200, 1e-6, 'rect area');
  const b = bounds(rect.contours);
  // moved by the group (10, 5) and Y flipped to point up
  near(b.minX, 10); near(b.maxX, 30);
  near(Math.abs(b.maxY - b.minY), 10);
  const circle = doc.shapes.find((s) => s.fill === 'blue')!;
  near(Math.abs(area(circle.contours)), Math.PI * 25, 0.4, 'circle area');
  const tri = doc.shapes.find((s) => s.id === 'tri')!;
  assert.equal(tri.fillRule, 'evenodd');
  near(Math.abs(area(tri.contours)), 100, 1e-6);
});

test('SVG path data: relative commands, curves, arcs and glued arc flags', () => {
  const [sq] = pathToContours('m0 0 h10 v10 h-10 z');
  near(Math.abs(signedArea(sq)), 100);
  const arc = pathToContours('M0 0 a5 5 0 00 10 0 a5 5 0 00-10 0z', 0.001);
  near(Math.abs(area(arc)), Math.PI * 25, 0.05, 'two half circles');
  const curve = pathToContours('M0 0 C0 10 10 10 10 0 Q5 -5 0 0', 0.01);
  assert.ok(pointCount(curve[0]) > 10, 'curves are flattened to many points');
  const m = parseTransform('translate(5,6) scale(2)');
  assert.deepEqual(m, [2, 0, 0, 2, 5, 6]);
  near(parseTransform('rotate(90)')[1], 1);
});

test('tracing: a picture of two colours on a background becomes two regions with the right areas', () => {
  // 64 × 64: white background, a red 30 × 20 block and a blue disc of radius 10
  const img = createRaster(64, 64, [255, 255, 255, 255]);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const i = (y * 64 + x) * 4;
    if (x >= 4 && x < 34 && y >= 4 && y < 24) img.data.set([220, 30, 30, 255], i);
    if ((x - 44) ** 2 + (y - 44) ** 2 < 100) img.data.set([30, 60, 220, 255], i);
  }
  const q = quantize(removeBackground(img), 2);
  assert.equal(q.palette.length, 2, 'the white background is taken away');
  const red = q.palette.findIndex((c) => c[0] > 150);
  assert.ok(red >= 0);
  near(q.counts[red], 600, 0, 'red pixels');
  const traced = traceLabels(cleanLabels(q, { passes: 1, minPixels: 4 }), { smooth: 0.5, simplify: 0.3, minArea: 4 });
  assert.equal(traced.regions.length, 2);
  const redRegion = traced.regions.find((r) => r.color[0] > 150)!;
  near(area(redRegion.contours), 600, 30, 'red block area');
  const blue = traced.regions.find((r) => r.color[2] > 150)!;
  near(area(blue.contours), Math.PI * 100, 30, 'blue disc area');
  // Y up: the red block is near the top of the picture, so high in the contours
  const b = bounds(redRegion.contours);
  assert.ok(b.minY > 30, `red block's bottom ${b.minY}`);
  assert.ok(traced.silhouette.length >= 2);
  const all = traceImage(img, { colors: 2 });
  assert.equal(all.regions.length, 2);
});

test('tracing: a mask with a hole keeps the hole, and holes can be filled', () => {
  const w = 40, h = 40, mask = new Float32Array(w * h);
  for (let y = 5; y < 35; y++) for (let x = 5; x < 35; x++) if (!(x >= 15 && x < 25 && y >= 15 && y < 25)) mask[y * w + x] = 1;
  const withHole = traceMask(mask, w, h, { smooth: 0, simplify: 0, minArea: 1 });
  assert.equal(withHole.length, 2);
  near(area(withHole), 800, 25, 'ring area');
  const filled = traceMask(mask, w, h, { smooth: 0, simplify: 0, minArea: 1, fillHoles: true });
  assert.equal(filled.length, 1);
  near(area(filled), 900, 25);
});

test('picture helpers: palette mapping, adjustments, downscale and Oklab round trip', () => {
  const img = createRaster(4, 2, [250, 10, 10, 255]);
  img.data.set([10, 10, 250, 255], 0);
  const q = mapToPalette(img, [[255, 0, 0], [0, 0, 255]]);
  assert.deepEqual([...q.labels], [1, 0, 0, 0, 0, 0, 0, 0]);
  const darker = adjust(img, { exposure: -1 });
  assert.ok(darker.data[4] < img.data[4]);
  const small = downscale(createRaster(100, 50, [1, 2, 3, 255]), 10);
  assert.deepEqual([small.width, small.height], [10, 5]);
  const back = oklabToRgb(...oklab(200, 100, 50));
  assert.deepEqual(back.map((v) => Math.round(v)), [200, 100, 50]);
});
