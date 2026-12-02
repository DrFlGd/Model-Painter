// Surface patterns for texture relief, drawn here rather than shipped as
// pictures: each is a height from 0 (deepest) to 1 (highest) on a square
// tile that repeats seamlessly, so it can be laid over any surface at any
// size. Knurling, hexagons, bricks, dots, ribs, a basket weave, diamond
// plate, sand, hammered metal, stone, leather and wood grain; the last few
// from cells (Voronoi) and smooth noise that repeat with the tile. A picture
// the person picks becomes a pattern the same way (its brightness). Pure.

import type { Grid } from './maps.ts';
import type { Picture } from '../texpaint.ts';

export type PatternId = 'knurl' | 'diamond' | 'hex' | 'bricks' | 'dots' | 'ribs' | 'weave' | 'sand' | 'hammered' | 'stone' | 'leather' | 'wood';

export const PATTERNS: { id: PatternId; name: string }[] = [
  { id: 'knurl', name: 'Knurling' }, { id: 'diamond', name: 'Diamond plate' }, { id: 'hex', name: 'Hexagons' },
  { id: 'bricks', name: 'Bricks' }, { id: 'dots', name: 'Dots' }, { id: 'ribs', name: 'Ribs' }, { id: 'weave', name: 'Basket weave' },
  { id: 'sand', name: 'Sand' }, { id: 'hammered', name: 'Hammered' }, { id: 'stone', name: 'Stone' },
  { id: 'leather', name: 'Leather' }, { id: 'wood', name: 'Wood grain' },
];

/** A small fast seeded random number source (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const tri = (x: number) => 1 - 2 * Math.abs(x - Math.floor(x) - 0.5); // 0 at whole numbers, 1 halfway
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Smooth value noise repeating every `period` cells, at (x, y) in cells. */
function noise(period: number, seed: number) {
  const r = random(seed), lat = Float32Array.from({ length: period * period }, r);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = smooth(x - xi), fy = smooth(y - yi);
    const at = (i: number, j: number) => lat[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

/** Noise of several octaves, 0..1, repeating over the tile (u, v in 0..1). */
function fbm(base: number, octaves: number, seed: number) {
  const layers = Array.from({ length: octaves }, (_, o) => ({ n: noise(base << o, seed + o * 101), p: base << o, w: 0.5 ** o }));
  const total = layers.reduce((s, l) => s + l.w, 0);
  return (u: number, v: number) => layers.reduce((s, l) => s + l.w * l.n(u * l.p, v * l.p), 0) / total;
}

/** Cells round `count` random points repeating over the tile: the distances to the nearest two (in tile units). */
function cells(count: number, seed: number) {
  const r = random(seed);
  // each point and its eight copies a tile away
  // one point jittered in each cell of a grid, so no two crowd together
  const pts: number[] = [], g = Math.max(1, Math.round(Math.sqrt(count)));
  for (let gy = 0; gy < g; gy++) for (let gx = 0; gx < g; gx++) {
    const x = (gx + 0.1 + 0.8 * r()) / g, y = (gy + 0.1 + 0.8 * r()) / g;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) pts.push(x + i, y + j);
  }
  return (u: number, v: number): [number, number] => {
    let d1 = Infinity, d2 = Infinity;
    for (let k = 0; k < pts.length; k += 2) {
      const dx = pts[k] - u, dy = pts[k + 1] - v, d = dx * dx + dy * dy;
      if (d < d2) { if (d < d1) { d2 = d1; d1 = d; } else d2 = d; }
    }
    return [Math.sqrt(d1), Math.sqrt(d2)];
  };
}

/** The height of a pattern at (u, v) of its tile, 0..1. */
function patternAt(id: PatternId, seed: number): (u: number, v: number) => number {
  switch (id) {
    // pyramids: the crossing grooves of a diamond knurl
    case 'knurl': return (u, v) => Math.min(tri(4 * (u + v)), tri(4 * (u - v)));
    // raised lozenges in a herringbone, as on a floor plate
    case 'diamond': return (u, v) => {
      const x = (u * 4) % 1 - 0.5, y = (v * 4) % 1 - 0.5, flip = (Math.floor(u * 4) + Math.floor(v * 4)) & 1;
      const a = (x + (flip ? -y : y)) / Math.SQRT2, b = (x - (flip ? -y : y)) / Math.SQRT2;
      const r = (a / 0.48) ** 2 + (b / 0.15) ** 2;
      return r < 1 ? Math.sqrt(1 - r) : 0;
    };
    // hexagonal cells parted by grooves: 7 across and 8 rows, which tile the square within 1 %
    case 'hex': return (u, v) => {
      const cols = 7, rows = 8, h = Math.sqrt(3) / 2;
      const X = u * cols, Y = v * rows, row = Math.floor(Y);
      let d1 = Infinity, d2 = Infinity;
      for (let j = row - 1; j <= row + 1; j++) for (let i = Math.floor(X) - 1; i <= Math.floor(X) + 1; i++) {
        const cx = i + 0.5 + (((j % 2) + 2) % 2) * 0.5, cy = j + 0.5;
        const d = Math.hypot(X - cx, (Y - cy) * h);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      return clamp01((d2 - d1) / 0.12);
    };
    case 'bricks': return (u, v) => {
      const rows = 6, cols = 3, y = v * rows, row = Math.floor(y), x = u * cols + (row & 1 ? 0.5 : 0);
      const fy = y - row, fx = x - Math.floor(x);
      const m = Math.min(fy, 1 - fy) * 2, n = Math.min(fx, 1 - fx) * 2 * (cols / rows) * 2;
      return clamp01(Math.min(m, n) / 0.18);
    };
    case 'dots': return (u, v) => {
      const x = (u * 6) % 1 - 0.5, y = (v * 6) % 1 - 0.5, r = Math.hypot(x, y) / 0.35;
      return r < 1 ? Math.sqrt(1 - r * r) : 0;
    };
    case 'ribs': return (u) => 0.5 + 0.5 * Math.cos(2 * Math.PI * 6 * u);
    // strands across and down, each passing over and under the other in turn
    case 'weave': return (u, v) => {
      const x = u * 4, y = v * 4;
      const across = Math.sin(Math.PI * (y - Math.floor(y))) * (0.6 + 0.4 * Math.cos(Math.PI * (x - 0.5 + Math.floor(y))));
      const down = Math.sin(Math.PI * (x - Math.floor(x))) * (0.6 - 0.4 * Math.cos(Math.PI * (y - 0.5 + Math.floor(x))));
      return clamp01(Math.max(across, down));
    };
    case 'sand': { const f = fbm(16, 3, seed); return (u, v) => clamp01((f(u, v) - 0.5) * 2.2 + 0.5); }
    case 'hammered': {
      const c = cells(48, seed);
      return (u, v) => { const [d1, d2] = c(u, v); return clamp01((d1 / (0.5 * (d1 + d2))) ** 2); };
    }
    case 'stone': {
      const c = cells(14, seed), f = fbm(8, 4, seed + 7);
      return (u, v) => { const [d1, d2] = c(u, v); return clamp01(Math.min(1, (d2 - d1) / 0.06) * (0.75 + 0.25 * f(u, v))); };
    }
    case 'leather': {
      const c = cells(160, seed), f = fbm(12, 3, seed + 3);
      return (u, v) => { const [d1, d2] = c(u, v); return clamp01(Math.min(1, (d2 - d1) / 0.012) * (0.7 + 0.3 * f(u, v)) - 0.15 * (d1 / 0.06)); };
    }
    case 'wood': {
      const f = fbm(4, 4, seed);
      // rings across v, bent by noise; lines along u
      return (u, v) => {
        const w = 8 * v + 1.6 * f(u, v);
        const ring = 0.5 + 0.5 * Math.cos(2 * Math.PI * w);
        return clamp01(0.15 + 0.7 * ring ** 3 + 0.15 * f(u * 2, v * 8));
      };
    }
  }
}

/** A pattern drawn on a `size` × `size` tile. */
export function patternGrid(id: PatternId, size = 256, seed = 1): Grid {
  const at = patternAt(id, seed);
  const data = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data[y * size + x] = at((x + 0.5) / size, (y + 0.5) / size);
  return { width: size, height: size, data };
}

/** A picture as a pattern: its brightness 0..1 (light is high). */
export function pictureGrid(pic: Picture): Grid {
  const n = pic.width * pic.height, data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = (0.2126 * pic.data[i * 4] + 0.7152 * pic.data[i * 4 + 1] + 0.0722 * pic.data[i * 4 + 2]) / 255;
  return { width: pic.width, height: pic.height, data };
}
