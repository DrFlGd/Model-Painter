// Lay flat: a flat region of the model chosen by a click (the faces joined to
// the one clicked whose directions agree with it within a small angle), the
// way that region faces on average (each face counting by its area), and the
// turn that points that way straight down, so the region sits on the bed.
// The turn tilts round a level axis only: the model is not spun round Z on
// the way. Pure; 3 × 3 matrices row-major, as core/orient.ts has them.

import type { M3 } from './orient.ts';
import type { MeshLike } from './clean/finders.ts';
import type { Selector } from './clean/select.ts';

export type V3 = [number, number, number];

/** Degrees: faces of the region face the way the clicked one does within this. */
export const FLAT_ANGLE = 5;

/** Straight down. */
export const DOWN: V3 = [0, 0, -1];

/** The faces a click on `seed` lays flat: joined to it across edges, facing within `angle`° of it (materials and seams do not stop it). */
export function flatRegion(selector: Selector, seed: number, angle = FLAT_ANGLE): Int32Array {
  return selector.surface(seed, { angle, compare: 'clicked', stopMaterial: false, stopSeams: false });
}

/**
 * The way `faces` of the mesh face on average, each counting by its area (the
 * sum of their cross products, made unit length); null when they have no area
 * or face every way at once.
 */
export function regionDirection(mesh: MeshLike, faces: Iterable<number>): V3 | null {
  const P = mesh.positions, T = mesh.triangles;
  let x = 0, y = 0, z = 0, area = 0;
  for (const f of faces) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    x += cx; y += cy; z += cz;
    area += Math.hypot(cx, cy, cz);
  }
  const l = Math.hypot(x, y, z);
  // faces that cancel out (a thin sheet's two sides) have no way of their own
  if (!(l > 0) || l < area * 1e-6) return null;
  return [x / l, y / l, z / l];
}

/**
 * The turn that takes direction `n` to `to` (straight down unless said):
 * the least turn, round the axis square to both. Already there: no turn;
 * exactly the other way: half a turn round X (a level axis when `to` is
 * down or up).
 */
export function turnTo(n: readonly number[], to: readonly number[] = DOWN): M3 {
  const ln = Math.hypot(n[0], n[1], n[2]), lt = Math.hypot(to[0], to[1], to[2]);
  if (!(ln > 0) || !(lt > 0)) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const a = [n[0] / ln, n[1] / ln, n[2] / ln], b = [to[0] / lt, to[1] / lt, to[2] / lt];
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (c > 1 - 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (c < -1 + 1e-12) {
    // half a turn round an axis square to `to`: X, or Y when `to` lies along X
    const ax = Math.abs(b[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const d = ax[0] * b[0] + ax[1] * b[1] + ax[2] * b[2];
    const k = [ax[0] - d * b[0], ax[1] - d * b[1], ax[2] - d * b[2]];
    const lk = Math.hypot(k[0], k[1], k[2]);
    const u = [k[0] / lk, k[1] / lk, k[2] / lk];
    // R = 2uuᵀ − I
    return clean([
      2 * u[0] * u[0] - 1, 2 * u[0] * u[1], 2 * u[0] * u[2],
      2 * u[1] * u[0], 2 * u[1] * u[1] - 1, 2 * u[1] * u[2],
      2 * u[2] * u[0], 2 * u[2] * u[1], 2 * u[2] * u[2] - 1,
    ]);
  }
  // Rodrigues: R = I + [v]× + [v]×² / (1 + c), v = a × b
  const v = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const k = 1 / (1 + c);
  const [x, y, z] = v;
  return clean([
    1 - (y * y + z * z) * k, -z + x * y * k, y + x * z * k,
    z + x * y * k, 1 - (x * x + z * z) * k, -x + y * z * k,
    -y + x * z * k, x + y * z * k, 1 - (x * x + y * y) * k,
  ]);
}

/** Tiny round-off taken off: 0 and ±1 kept exact, so a quarter turn stays one. */
function clean(m: number[]): M3 {
  return m.map((v) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v));
}

/** `R` applied to `v`. */
export function apply(R: M3, v: readonly number[]): V3 {
  return [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
}
