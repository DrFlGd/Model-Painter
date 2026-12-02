// Measuring on the model, and snapping a stamp to the model's middle: the
// straight distance between two points, the distance over the surface
// (surface-map.ts), and which of the model's centre planes (its box's middle
// across X, Y and Z) a point is close enough to snap onto. Pure.

import type { IndexedMesh } from './mesh.ts';
import { surfaceDistance, type Vec3, type VertexFaces } from './surface-map.ts';

export type Axis = 0 | 1 | 2;
export const AXIS_NAMES = ['X', 'Y', 'Z'] as const;

/** The middle of the model's box. */
export function boxCentre(mesh: IndexedMesh): Vec3 {
  const P = mesh.positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
  if (!(hi[0] >= lo[0])) return [0, 0, 0];
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
}

/**
 * The centre planes `p` is within `tolerance` mm of, nearest first, leaving
 * out an axis the surface's normal `n` runs along (a plane across the
 * surface there could not be reached by sliding over it).
 */
export function snapAxes(p: ArrayLike<number>, centre: ArrayLike<number>, tolerance: number, n?: ArrayLike<number>): Axis[] {
  const out: [Axis, number][] = [];
  for (const a of [0, 1, 2] as Axis[]) {
    const d = Math.abs(p[a] - centre[a]);
    if (d > tolerance) continue;
    if (n && Math.abs(n[a]) > 0.95) continue;
    out.push([a, d]);
  }
  return out.sort((x, y) => x[1] - y[1]).map(([a]) => a);
}

export interface Measurement {
  /** straight across, mm */
  straight: number;
  /** over the surface, mm, or null where the two are not joined (or too far round) */
  surface: number | null;
  /** the difference on each axis, mm */
  delta: Vec3;
}

/** The distance between a point of triangle `fa` (weights `wa`) and one of `fb`. */
export function measure(mesh: IndexedMesh, fa: number, wa: ArrayLike<number>, fb: number, wb: ArrayLike<number>, tables: { vertexFaces?: VertexFaces; adjacency?: Int32Array } = {}): Measurement {
  const P = mesh.positions, T = mesh.triangles;
  const at = (f: number, w: ArrayLike<number>): Vec3 => [0, 1, 2].map((d) => P[T[f * 3] * 3 + d] * w[0] + P[T[f * 3 + 1] * 3 + d] * w[1] + P[T[f * 3 + 2] * 3 + d] * w[2]) as Vec3;
  const a = at(fa, wa), b = at(fb, wb);
  const delta: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const straight = Math.hypot(delta[0], delta[1], delta[2]);
  // far enough round for a path up to three times the straight distance (and at least 5 mm)
  const surface = surfaceDistance(mesh, fa, wa, fb, wb, Math.max(5, straight * 3), tables);
  return { straight, surface, delta };
}

/** A length for people: mm to a tenth, or to a hundredth under 10 mm. */
export const mm = (v: number) => `${v < 10 ? v.toFixed(2) : v.toFixed(1)} mm`;
