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

/** Triangle `f`'s unit normal (the way its corners turn anticlockwise faces), or [0, 0, 0] for one with no area. */
export function faceNormal(mesh: IndexedMesh, f: number): Vec3 {
  const P = mesh.positions, T = mesh.triangles;
  const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  return l > 0 ? [nx / l, ny / l, nz / l] : [0, 0, 0];
}

/** The point of triangle `f` with corner weights `w`. */
export function pointOn(mesh: IndexedMesh, f: number, w: ArrayLike<number>): Vec3 {
  const P = mesh.positions, T = mesh.triangles;
  return [0, 1, 2].map((d) => P[T[f * 3] * 3 + d] * w[0] + P[T[f * 3 + 1] * 3 + d] * w[1] + P[T[f * 3 + 2] * 3 + d] * w[2]) as Vec3;
}

/**
 * Snapping a picked point to a corner of the model: the corner of any of
 * `faces` (the triangles near the point) nearest to `p`, if it is within
 * `tolerance` mm; as a triangle it belongs to and the weights that put the
 * point on it. Null when none is that near. `distance` measures another way
 * (the view's: pixels on the screen, so a corner across a surface seen
 * slantwise is as near as one across a surface seen square on), in the
 * tolerance's units; Infinity leaves a corner out.
 */
export function nearestCorner(mesh: IndexedMesh, faces: Iterable<number>, p: ArrayLike<number>, tolerance: number, distance?: (x: number, y: number, z: number) => number): { face: number; weights: [number, number, number]; vertex: number; at: Vec3; distance: number } | null {
  const P = mesh.positions, T = mesh.triangles;
  const far = distance ?? ((x: number, y: number, z: number) => Math.hypot(x - p[0], y - p[1], z - p[2]));
  let best = tolerance, found: { face: number; corner: number } | null = null;
  for (const f of faces) {
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k] * 3;
      const d = far(P[v], P[v + 1], P[v + 2]);
      if (d <= best) { best = d; found = { face: f, corner: k }; }
    }
  }
  if (!found) return null;
  const weights: [number, number, number] = [0, 0, 0];
  weights[found.corner] = 1;
  const vertex = T[found.face * 3 + found.corner];
  return { face: found.face, weights, vertex, at: [P[vertex * 3], P[vertex * 3 + 1], P[vertex * 3 + 2]], distance: best };
}

/** A ray into the model's triangles (core/bvh.ts's TriangleIndex has one): the nearest triangle met past `near`, from either side. */
export interface RayCaster {
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, near?: number, far?: number): { face: number; t: number } | null;
}

export interface Wall {
  /** mm, from the point straight in to the surface on the other side */
  thickness: number;
  /** where the ray leaves the wall, and the triangle there */
  exit: Vec3;
  exitFace: number;
  /** the triangle there faces on along the ray, as the other side of a solid wall does; false: the ray met another surface first (parts overlapping, or one inside another) */
  leaves: boolean;
}

/**
 * The wall's thickness at point `p` of triangle `face`: how far a ray from
 * there straight into the model (against the triangle's normal) goes before
 * it meets the model's surface again, as Print Review's wall check measures
 * each face. Null where it meets nothing: an open surface, or the inside
 * faces outwards there.
 */
export function wallAt(mesh: IndexedMesh, rays: RayCaster, face: number, p: ArrayLike<number>): Wall | null {
  const n = faceNormal(mesh, face);
  if (!(n[0] || n[1] || n[2])) return null;
  const d: Vec3 = [0 - n[0], 0 - n[1], 0 - n[2]]; // never −0: the ray's box test divides by it
  // past the triangle itself and any it shares a corner or an edge with at the point
  let near = 1e-4;
  for (let tries = 0; tries < 8; tries++) {
    const hit = rays.raycast(p[0], p[1], p[2], d[0], d[1], d[2], near);
    if (!hit) return null;
    if (hit.face === face || hit.t < 1e-3) { near = Math.max(hit.t, near) + 1e-4; continue; }
    const m = faceNormal(mesh, hit.face);
    return {
      thickness: hit.t,
      exit: [p[0] + d[0] * hit.t, p[1] + d[1] * hit.t, p[2] + d[2] * hit.t],
      exitFace: hit.face,
      leaves: m[0] * d[0] + m[1] * d[1] + m[2] * d[2] > 0,
    };
  }
  return null;
}

/** The angle between two triangles, in degrees: 0 where they face the same way, 90 square to each other, 180 facing opposite ways. */
export function faceAngle(mesh: IndexedMesh, fa: number, fb: number): number {
  const a = faceNormal(mesh, fa), b = faceNormal(mesh, fb);
  const c = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return (Math.acos(c) * 180) / Math.PI;
}
