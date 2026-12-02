// Pattern fills: stripes, checks, hexagons, dots, camouflage and Voronoi
// cells in two or more colours, over the whole model, a part, a fill region
// or a selection. The flat patterns are laid on from three sides at once
// (triplanar): each piece takes the pattern as seen along the axis its
// surface faces most, a blend zone choosing between the two nearest axes by
// ordered dithering, so the sides meet without a visible stretch. The patterns
// with depth (camouflage, cells) are made in 3D and need no mapping. Scale,
// angle and offset move them. Pure.

import { bayer, fbm3, hash3, type Field } from './field.ts';

export const PATTERNS = ['stripes', 'checker', 'hexagons', 'dots', 'camo', 'cells'] as const;
export type PatternKind = (typeof PATTERNS)[number];

export interface PatternSettings {
  kind: PatternKind;
  /** palette colours, in order (two or more) */
  colours: number[];
  /** the repeat, mm */
  scale: number;
  /** degrees, in each side's plane */
  angle?: number;
  /** mm, along the pattern's own across and up */
  offset?: [number, number];
  /** how wide the zone where two sides' patterns mix is (0: a hard seam, 1: wide) */
  blend?: number;
  /** a number to vary camouflage and cells */
  seed?: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Which of `k` colours the flat pattern has at (u, v) (in repeats). */
export function flatIndex(kind: PatternKind, u: number, v: number, k: number): number {
  switch (kind) {
    case 'stripes': return Math.min(k - 1, Math.floor(mod(u, 1) * k));
    case 'checker': return mod(Math.floor(u) + Math.floor(v), k);
    case 'hexagons': {
      // pointy hexagons one repeat across; axial cell coordinates by cube rounding
      const q = (Math.sqrt(3) / 3) * u - v / 3, r = (2 / 3) * v;
      let x = q, z = r, y = -x - z;
      let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
      const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
      if (dx > dy && dx > dz) rx = -ry - rz; else if (dy > dz) ry = -rx - rz; else rz = -rx - ry;
      if (k >= 3) return mod(rx - rz, 3) % k;
      // two colours: the cells in the first, a lattice between them in the second
      x -= rx; z -= rz; y = -x - z;
      const edge = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
      return edge > 0.4 ? 1 : 0;
    }
    case 'dots': {
      // a dot in each cell of a staggered grid, a third of a repeat across
      const row = Math.floor(v), du = mod(u + (row & 1 ? 0.5 : 0), 1) - 0.5, dv = mod(v, 1) - 0.5;
      if (du * du + dv * dv > 0.3 * 0.3) return 0;
      const col = Math.floor(u + (row & 1 ? 0.5 : 0));
      return k <= 2 ? 1 : 1 + mod(col + row * 2, k - 1);
    }
    default: return 0;
  }
}

/** Which of `k` colours the 3D pattern has at (x, y, z) (in repeats). */
export function solidIndex(kind: PatternKind, x: number, y: number, z: number, k: number, seed = 0): number {
  if (kind === 'camo') {
    // layered blobs: each colour after the first takes the noise above its level
    const n = fbm3(x, y, z, seed);
    return Math.max(0, Math.min(k - 1, Math.floor(((n - 0.22) / 0.56) * k)));
  }
  // cells: the nearest of one jittered point per unit cube, its colour from its cube
  const i = Math.floor(x), j = Math.floor(y), l = Math.floor(z);
  let best = Infinity, colour = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
    const px = i + a + hash3(i + a, j + b, l + c, seed), py = j + b + hash3(i + a, j + b, l + c, seed + 1), pz = l + c + hash3(i + a, j + b, l + c, seed + 2);
    const d = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
    if (d < best) { best = d; colour = Math.floor(hash3(i + a, j + b, l + c, seed + 3) * k); }
  }
  return Math.min(k - 1, colour);
}

const SOLID = new Set<PatternKind>(['camo', 'cells']);

export function patternField(s: PatternSettings): Field {
  const colours = s.colours.length ? s.colours : [0];
  const k = colours.length, scale = Math.max(0.05, s.scale);
  const a = ((s.angle ?? 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const [ou, ov] = s.offset ?? [0, 0];
  const blend = Math.max(0, Math.min(1, s.blend ?? 0.3)), seed = s.seed ?? 0;
  const solid = SOLID.has(s.kind);
  const grain = Math.min(0.5, scale / 8);
  return {
    at(x, y, z, nx, ny, nz) {
      if (solid) return colours[solidIndex(s.kind, (x - ou) / scale, (y - ov) / scale, z / scale, k, seed)];
      // the side the surface faces most; where the next one is nearly as much, a dithered mix of the two
      const order: [number, number][] = [[Math.abs(nx), 0], [Math.abs(ny), 1], [Math.abs(nz), 2]];
      order.sort((p, q) => q[0] - p[0]);
      let side = order[0][1];
      if (blend > 0) {
        const t = order[1][0] / (order[0][0] + order[1][0] || 1); // 0 (one side only) to 0.5 (two sides alike)
        const p = Math.max(0, Math.min(1, (t - 0.5 + 0.5 * blend) / (0.5 * blend))) * 0.5;
        if (p > bayer(x, y, z, nx, ny, nz, grain)) side = order[1][1];
      }
      let u: number, v: number;
      if (side === 2) { u = x; v = y; } else if (side === 0) { u = y; v = z; } else { u = x; v = z; }
      const ru = (u * ca + v * sa - ou) / scale, rv = (-u * sa + v * ca - ov) / scale;
      return colours[flatIndex(s.kind, ru, rv, k)];
    },
    feature: scale / 6,
  };
}
