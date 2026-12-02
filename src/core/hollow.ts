// Hollowing a solid: the space inside it deeper than the wall thickness taken
// out, and drain holes from each hollow straight down through the bottom, so
// a print uses less material (and resin can run out). The inside is found on
// a voxel grid (a ray up every column says which cells are inside), each cell
// is given its distance to the outside, and the hollow is the surface where
// that distance is the wall (manifold's levelSet), so the outside surface,
// and its paint, is not touched. Pure apart from manifold's WebAssembly.

import type { Manifold, ManifoldToplevel, Vec3 } from 'manifold-3d';
import { distance2, grid } from './voxels.ts';

export interface HollowSettings {
  /** the wall left all round, mm */
  wall: number;
  /** drain holes per hollow (0 to 2) */
  holes: number;
  /** mm */
  holeDiameter: number;
}

export const HOLLOW_DEFAULTS: HollowSettings = { wall: 2, holes: 1, holeDiameter: 3 };

/** cells at most: about 250 a side */
export const MAX_HOLLOW_CELLS = 16_000_000;

/** Which cells of a grid over the box are inside the closed surface: a ray up each column, inside between each crossing and the next. */
export function insideCells(P: ArrayLike<number>, T: ArrayLike<number>, lo: number[], h: number, nx: number, ny: number, nz: number): Uint8Array {
  const out = new Uint8Array(nx * ny * nz);
  const cols = new Map<number, number[]>();
  // the columns run a hair off the cell middles, so they don't run along edges
  const ox = lo[0] + h * (0.5 + 1.37e-4), oy = lo[1] + h * (0.5 + 2.71e-4);
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    const ax = P[a], ay = P[a + 1], bx = P[b], by = P[b + 1], cx = P[c], cy = P[c + 1];
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(det) < 1e-14) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - ox) / h)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - ox) / h));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - oy) / h)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - oy) / h));
    for (let i = i0; i <= i1; i++) {
      const x = ox + i * h;
      for (let j = j0; j <= j1; j++) {
        const y = oy + j * h;
        const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / det;
        const v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / det;
        const w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        const z = u * P[a + 2] + v * P[b + 2] + w * P[c + 2];
        const k = i * ny + j;
        let list = cols.get(k);
        if (!list) cols.set(k, (list = []));
        list.push(z);
      }
    }
  }
  for (const [k, zs] of cols) {
    zs.sort((p, q) => p - q);
    for (let e = 0; e + 1 < zs.length; e += 2) {
      const k0 = Math.max(0, Math.ceil((zs[e] - lo[2]) / h - 0.5)), k1 = Math.min(nz - 1, Math.floor((zs[e + 1] - lo[2]) / h - 0.5));
      for (let kk = k0; kk <= k1; kk++) out[k * nz + kk] = 1;
    }
  }
  return out;
}

export interface Hollow {
  /** the space taken out (with the drain holes), or null when there is no room for one */
  cavity: Manifold | null;
  holes: Manifold[];
  /** hollows made */
  count: number;
  /** cell size used, mm */
  cell: number;
  notes: string[];
}

/** The hollow of `solid` with `wall` mm all round, and its drain holes (as solids to take away). */
export function hollowOf(m: ManifoldToplevel, solid: Manifold, s: HollowSettings): Hollow {
  const notes: string[] = [];
  const wall = Math.max(0.4, s.wall);
  const bb = solid.boundingBox();
  const size = [0, 1, 2].map((d) => bb.max[d] - bb.min[d]);
  // a cell a third of the wall, or coarser when the model is big
  let h = wall / 3;
  const cells = (hh: number) => size.reduce((p, x) => p * (Math.ceil(x / hh) + 4), 1);
  while (cells(h) > MAX_HOLLOW_CELLS) h *= 1.15;
  if (h > wall / 1.5) notes.push(`The model is big for a ${wall} mm wall: the hollow is made on ${h.toFixed(2)} mm cells, so the wall may be up to ${(h / 2).toFixed(1)} mm off.`);
  const lo = [0, 1, 2].map((d) => bb.min[d] - 2 * h);
  const [nx, ny, nz] = size.map((x) => Math.ceil(x / h) + 4);
  const mesh = solid.getMesh();
  const np = mesh.numProp;
  const P = new Float32Array(mesh.numVert * 3);
  for (let v = 0; v < mesh.numVert; v++) for (let d = 0; d < 3; d++) P[v * 3 + d] = mesh.vertProperties[v * np + d];
  const g = grid(nx, ny, nz);
  g.data.set(insideCells(P, mesh.triVerts, lo, h, nx, ny, nz));
  const d2 = distance2(g, (on) => on === 0);
  // signed distance of the hollow's surface (positive deeper than the wall), at the cell middles
  const sd = new Float32Array(d2.length);
  for (let i = 0; i < d2.length; i++) sd[i] = g.data[i] ? (Math.sqrt(d2[i]) - 0.5) * h - wall : -wall - 0.5 * h;
  let deep = false;
  for (let i = 0; i < sd.length && !deep; i++) if (sd[i] > h * 0.5) deep = true;
  if (!deep) return { cavity: null, holes: [], count: 0, cell: h, notes: [...notes, `There is no room inside for a hollow with ${wall} mm walls.`] };
  const at = (i: number, j: number, k: number) => sd[(Math.max(0, Math.min(nx - 1, i)) * ny + Math.max(0, Math.min(ny - 1, j))) * nz + Math.max(0, Math.min(nz - 1, k))];
  const sdf = (p: Vec3) => {
    const x = (p[0] - lo[0]) / h - 0.5, y = (p[1] - lo[1]) / h - 0.5, z = (p[2] - lo[2]) / h - 0.5;
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    const fx = x - i, fy = y - j, fz = z - k;
    let v = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
      v += at(i + a, j + b, k + c) * (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (c ? fz : 1 - fz);
    }
    return v;
  };
  const hi = lo.map((x, d) => x + ([nx, ny, nz][d] - 1) * h + h / 2) as Vec3;
  const raw = m.Manifold.levelSet(sdf, { min: lo.map((x) => x + h / 2) as Vec3, max: hi }, h);
  if (raw.status() !== 'NoError' || raw.isEmpty()) { raw.delete(); return { cavity: null, holes: [], count: 0, cell: h, notes: [...notes, 'The hollow could not be made.'] }; }
  const cavity = raw.simplify(h * 0.1);
  raw.delete();
  const parts = cavity.decompose();
  const holes: Manifold[] = [];
  const r = Math.max(0.5, s.holeDiameter / 2);
  const count = Math.max(0, Math.min(2, Math.round(s.holes)));
  for (const part of parts) {
    if (count) {
      // at the hollow's lowest point, and the second as far from the first as its bottom allows
      const g2 = part.getMesh(), pp = g2.numProp;
      let zmin = Infinity;
      for (let v = 0; v < g2.numVert; v++) zmin = Math.min(zmin, g2.vertProperties[v * pp + 2]);
      const low: [number, number][] = [];
      for (let v = 0; v < g2.numVert; v++) if (g2.vertProperties[v * pp + 2] <= zmin + Math.max(h * 1.5, r)) low.push([g2.vertProperties[v * pp], g2.vertProperties[v * pp + 1]]);
      const mid = low.reduce((acc, p) => [acc[0] + p[0] / low.length, acc[1] + p[1] / low.length], [0, 0]);
      // the low point nearest the middle of the hollow's floor
      let first = low[0];
      for (const p of low) if (Math.hypot(p[0] - mid[0], p[1] - mid[1]) < Math.hypot(first[0] - mid[0], first[1] - mid[1])) first = p;
      const places = [first];
      if (count > 1) {
        let far = first, fd = 0;
        for (const p of low) { const d = Math.hypot(p[0] - first[0], p[1] - first[1]); if (d > fd) { fd = d; far = p; } }
        if (fd > 2 * r + 1) places.push(far);
      }
      for (const [x, y] of places) {
        const height = zmin - bb.min[2] + Math.max(h, 0.6) + 1;
        const c = m.Manifold.cylinder(height, r, r, 32);
        holes.push(c.translate([x, y, bb.min[2] - 1]));
        c.delete();
      }
    }
    part.delete();
  }
  if (count && !holes.length) notes.push('No drain holes were made.');
  return { cavity, holes, count: parts.length, cell: h, notes };
}
