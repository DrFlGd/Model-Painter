// Where a point painted on one side of a model lands on the other: the point
// and the way its surface faces are mirrored (or turned) by the symmetry, and
// the nearest point of the surface to the image is found in the triangle
// index (bvh.ts), on a triangle that faces the mirrored way, within a
// tolerance. Where the model has no such surface near the image (it is not
// symmetric there), there is no point, and nothing is painted on that side.
// The brush, the fill and the band find their other sides this way. Pure.

import type { PaintModel } from '../paint-model.ts';
import type { IndexedMesh, V3 } from '../mesh.ts';
import { pointTriangle2 } from '../bvh.ts';
import { closestOnTriangle } from './geodesic.ts';
import { apply, applyDir, mirror, type Affine } from './symmetry.ts';

/** A point of the surface: its triangle, the point, its corner weights, and how far it is from the point asked about. */
export interface SurfaceHit { face: number; point: V3; weights: [number, number, number]; dist: number }

/** A mirror: the plane at right angles to `axis` (0 X, 1 Y, 2 Z), at `at` mm along it. */
export interface MirrorPlane { axis: 0 | 1 | 2; at: number }

/** The least a mirrored triangle's normal must agree with the mirrored normal (cos of about 72°). */
const FACING = 0.3;

/** The box round a mesh's vertices. */
export function meshBox(mesh: IndexedMesh): { min: V3; max: V3 } {
  const P = mesh.positions;
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { const v = P[i + d]; if (v < min[d]) min[d] = v; if (v > max[d]) max[d] = v; }
  return { min, max };
}

/** The mirror through the middle of a box along `axis`, moved `offset` mm along it. */
export function middlePlane(box: { min: ArrayLike<number>; max: ArrayLike<number> }, axis: 0 | 1 | 2, offset = 0): MirrorPlane {
  return { axis, at: (box.min[axis] + box.max[axis]) / 2 + offset };
}

/** The plane's mirror as a map of space. */
export function planeMap(plane: MirrorPlane): Affine {
  const c: V3 = [0, 0, 0];
  c[plane.axis] = plane.at;
  return mirror(plane.axis, c);
}

/**
 * The point of the surface nearest `p`, within `tolerance` mm, on a triangle
 * that faces within about 72° of `normal` when one is given; null for none.
 */
export function nearestSurface(model: PaintModel, p: ArrayLike<number>, normal: ArrayLike<number> | null, tolerance: number): SurfaceHit | null {
  const P = model.mesh.positions, T = model.mesh.triangles;
  const N = normal ? model.faceNormals : null;
  const nl = normal ? Math.hypot(normal[0], normal[1], normal[2]) || 1 : 1;
  const nx = normal ? normal[0] / nl : 0, ny = normal ? normal[1] / nl : 0, nz = normal ? normal[2] / nl : 0;
  const x = p[0], y = p[1], z = p[2];
  const found = model.spatial.nearest(x, y, z, (f) => {
    if (N && N[f * 3] * nx + N[f * 3 + 1] * ny + N[f * 3 + 2] * nz < FACING) return Infinity;
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    return pointTriangle2(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]);
  }, tolerance);
  if (!found) return null;
  const f = found.face;
  const { w } = closestOnTriangle(p, P, T[f * 3] * 3, T[f * 3 + 1] * 3, T[f * 3 + 2] * 3);
  return { face: f, point: model.point(f, w) as V3, weights: w, dist: Math.sqrt(found.d2) };
}

/**
 * Where a point of the surface (`point`, on a triangle facing `normal`)
 * lands under the map `a` (a mirror or a turn): the surface nearest its
 * image, facing the way the image of `normal` does, within `tolerance` mm;
 * null where the model has no surface there.
 */
export function mappedHit(model: PaintModel, a: Affine, point: ArrayLike<number>, normal: ArrayLike<number>, tolerance: number): SurfaceHit | null {
  const p = apply(a, point[0], point[1], point[2]);
  const n = applyDir(a, normal[0], normal[1], normal[2]);
  return nearestSurface(model, p, n, tolerance);
}

/** As `mappedHit`, across a mirror plane. */
export function mirroredHit(model: PaintModel, plane: MirrorPlane, point: ArrayLike<number>, normal: ArrayLike<number>, tolerance: number): SurfaceHit | null {
  return mappedHit(model, planeMap(plane), point, normal, tolerance);
}

/**
 * A dab at a point of the surface (on triangle `face`) and on every other
 * side of the symmetry it lands on: `dab` paints at a point, given the map
 * that took the dab there (null for the dab itself), so the caller turns
 * its own directions (the way the camera looks, a square tip's sides) with
 * it. All of it is the caller's one step. Returns how many sides it painted.
 */
export function symmetricDab(model: PaintModel, at: { point: ArrayLike<number>; face: number }, transforms: Affine[], tolerance: number, dab: (point: V3, map: Affine | null) => void): number {
  const p: V3 = [at.point[0], at.point[1], at.point[2]];
  dab(p, null);
  if (transforms.length < 2) return 1;
  const N = model.faceNormals, f = at.face;
  const sides = otherSides(model, transforms, p, [N[f * 3], N[f * 3 + 1], N[f * 3 + 2]], tolerance);
  for (const s of sides) dab(s.hit.point, s.map);
  return 1 + sides.length;
}

/**
 * Every other side of the symmetry a point of the surface lands on: one for
 * each map but the first (the identity), with the map, where the model has a
 * surface there. A side that lands back on the point itself (it lies on the
 * mirror) is left out, as painting it again would change nothing.
 */
export function otherSides(model: PaintModel, transforms: Affine[], point: ArrayLike<number>, normal: ArrayLike<number>, tolerance: number): { hit: SurfaceHit; map: Affine }[] {
  const out: { hit: SurfaceHit; map: Affine }[] = [];
  const near = Math.max(1e-4, tolerance * 1e-3);
  for (let i = 1; i < transforms.length; i++) {
    const hit = mappedHit(model, transforms[i], point, normal, tolerance);
    if (!hit) continue;
    if (Math.hypot(hit.point[0] - point[0], hit.point[1] - point[1], hit.point[2] - point[2]) < near) continue;
    if (out.some((o) => Math.hypot(o.hit.point[0] - hit.point[0], o.hit.point[1] - hit.point[1], o.hit.point[2] - hit.point[2]) < near)) continue;
    out.push({ hit, map: transforms[i] });
  }
  return out;
}
