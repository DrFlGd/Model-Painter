// How fast the brush is on a big model, in Node (no page, no GPU): a sphere
// of about 1.5 million triangles (100 mm across), a stroke of 300 dabs
// round it, the paint info after the stroke, and finding the triangle under
// a pixel by casting a ray. Run with `npm run bench` (or
// `node scripts/bench-brush.ts [triangles]`). MODEL_PAINTER_CORE=<folder>
// runs it against another copy of src/core (an older version, to compare).

import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const want = Number(process.argv[2]) || 1_500_000;
const core = process.env.MODEL_PAINTER_CORE ? resolve(process.env.MODEL_PAINTER_CORE) : resolve(import.meta.dirname, '../src/core');
const { PaintModel } = await import(pathToFileURL(`${core}/paint-model.ts`).href) as typeof import('../src/core/paint-model.ts');

/** A UV sphere of radius `r` with about `n` triangles. */
function sphere(n: number, r = 50) {
  const k = Math.max(4, Math.round(Math.sqrt(n / 2)));
  const rows = k, cols = k;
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

const ms = (t: number) => `${t.toFixed(2)} ms`;
const mesh = sphere(want);
const n = mesh.triangles.length / 3;
console.log(`core: ${core}`);
console.log(`model: a sphere of ${n.toLocaleString()} triangles, 100 mm across`);
const paint = new PaintModel(mesh);

// the index (only in versions that have one): built on the first dab otherwise
const p = paint as unknown as { spatial?: unknown; raycast?: (o: number[], d: number[]) => { face: number } | null };
if ('spatial' in paint) {
  const t0 = performance.now();
  void p.spatial;
  console.log(`index built: ${ms(performance.now() - t0)}`);
}

// a stroke round the sphere's equator: 300 dabs 1.2 mm apart, radius 3 mm
const dabs = 300, radius = 3;
const times: number[] = [];
paint.snapshot();
for (let i = 0; i < dabs; i++) {
  const a = (i / dabs) * Math.PI * 0.7;
  const at = { x: 50 * Math.cos(a), y: 50 * Math.sin(a), z: 50 };
  const t0 = performance.now();
  paint.brush(at, radius, 1 + (i % 3));
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
const mean = times.reduce((a, b) => a + b, 0) / times.length;
console.log(`brush, ${dabs} dabs of ${radius} mm: mean ${ms(mean)}, median ${ms(times[dabs >> 1])}, 95th ${ms(times[Math.floor(dabs * 0.95)])}, slowest ${ms(times[dabs - 1])} per dab`);
console.log(`  dabs a 60 Hz frame holds: ${Math.floor(16.7 / mean)}`);

// the paint info after a stroke: leaves, painted triangles and each colour's area
{
  paint.leafCount(); paint.colourAreas(); void paint.paintedFaces; // the first time walks everything
  paint.snapshot();
  paint.brush({ x: 0, y: -50, z: 50 }, 6, 2);
  const t0 = performance.now();
  const leaves = paint.leafCount();
  const areas = paint.colourAreas(4);
  const painted = paint.paintedFaces;
  console.log(`paint info after a dab: ${ms(performance.now() - t0)} (${leaves.toLocaleString()} leaves, ${painted.toLocaleString()} painted, colour 2 ${areas[1].toFixed(1)} mm²)`);
}

// undo of the stroke and its redo
{
  const t0 = performance.now();
  paint.undo(); paint.undo();
  const t1 = performance.now();
  paint.redo(); paint.redo();
  console.log(`undo of the stroke: ${ms(t1 - t0)}, redo: ${ms(performance.now() - t1)}`);
}

// picking by ray: the camera 300 mm away looking at the middle, rays through a 40 × 40 grid of pixels
if (p.raycast) {
  let hits = 0;
  const t0 = performance.now();
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const dx = (i - 20) / 400, dz = (j - 20) / 400, dy = 1;
    if (p.raycast([0, -300, 50], [dx, dy, dz])) hits++;
  }
  console.log(`pick by ray: ${ms((performance.now() - t0) / 1600)} per pixel (${hits} of 1600 hit)`);
}
