// The section view's geometry: a plane square to X, Y or Z that cuts the
// model to show inside it, keeping the side its normal points to (a point p
// is kept where normal · p + constant ≥ 0, as three.js clips). What the tools
// need to leave the cut-away side alone: where along a ray the kept side is,
// which triangles show on it at all, and a paint field that paints only
// there. Pure.

import type { IndexedMesh, V3 } from './mesh.ts';
import { KEEP, type Field } from './paint-ops/field.ts';

export type Axis = 0 | 1 | 2;

export interface HalfSpace {
  /** unit normal, pointing into the kept side */
  normal: V3;
  constant: number;
}

/** The cut across `axis` at `at` (mm), keeping the side above it (`keep` 1) or below it (−1). */
export function sectionPlane(axis: Axis, at: number, keep: 1 | -1): HalfSpace {
  const normal: V3 = [0, 0, 0];
  normal[axis] = keep;
  return { normal, constant: -keep * at };
}

/** The signed distance of (x, y, z) from the plane: ≥ 0 on the kept side. */
export const side = (h: HalfSpace, x: number, y: number, z: number) => h.normal[0] * x + h.normal[1] * y + h.normal[2] * z + h.constant;

/**
 * The part of the ray o + t·d (t from `near` to `far`) on the kept side,
 * as [near, far], or null where none of it is.
 */
export function keptInterval(h: HalfSpace, o: ArrayLike<number>, d: ArrayLike<number>, near = 0, far = Infinity): [number, number] | null {
  const s0 = side(h, o[0], o[1], o[2]);
  const k = h.normal[0] * d[0] + h.normal[1] * d[1] + h.normal[2] * d[2];
  if (Math.abs(k) < 1e-12) return s0 >= 0 ? [near, far] : null;
  const t = -s0 / k;
  if (k > 0) near = Math.max(near, t); else far = Math.min(far, t);
  return near <= far ? [near, far] : null;
}

/** 1 for each triangle with any of it on the kept side (so it shows, whole or in part), else 0. */
export function keptFaces(mesh: IndexedMesh, h: HalfSpace): Uint8Array {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const [a, b, c] = h.normal, k = h.constant;
  const out = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < 3; i++) {
      const v = T[f * 3 + i] * 3;
      if (a * P[v] + b * P[v + 1] + c * P[v + 2] + k >= 0) { out[f] = 1; break; }
    }
  }
  return out;
}

/** The lowest and highest the model reaches along `axis`, mm ([0, 0] for none). */
export function extentAlong(positions: ArrayLike<number>, axis: Axis): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = axis; i < positions.length; i += 3) { const v = positions[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  return hi >= lo ? [lo, hi] : [0, 0];
}

/**
 * `field` on the kept side only: KEEP (left alone) on the cut-away side, so
 * paintField splits a triangle the plane crosses along it and paints only
 * what shows.
 */
export function clipField(field: Field, h: HalfSpace): Field {
  return {
    at(x, y, z, nx, ny, nz) { return side(h, x, y, z) < 0 ? KEEP : field.at(x, y, z, nx, ny, nz); },
    ball(x, y, z, r, nx, ny, nz) {
      const s = side(h, x, y, z);
      if (s < -r) return KEEP;
      const q = field.ball ? field.ball(x, y, z, r, nx, ny, nz) : undefined;
      if (q === KEEP) return KEEP;
      return s < r ? undefined : q; // the plane runs through it: split it
    },
    feature: field.feature,
    bounds: field.bounds,
  };
}
