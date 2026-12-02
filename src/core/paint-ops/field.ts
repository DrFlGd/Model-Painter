// The engine under the painting tools that work by place rather than by
// pixel: a field says which colour each point of the surface takes (or that
// it is left alone), and `paintField` puts it on the model the way the brush
// does, at sub-triangle precision: a piece of a triangle the field colours
// throughout takes that colour whole; a piece the field's edge crosses is
// split (paint-tree.ts) until its sides are under `minEdge`, then takes the
// colour at its middle. Protected colours are never painted over, and a set
// of triangles can limit where it paints. Every tool built on it (brush tips,
// symmetry, lines, shapes, bands, height and slope, patterns, clean-up) is
// one call, so one undo step with the step the caller started. Pure.

import { MAX_DEPTH, type PaintModel } from '../paint-model.ts';
import { forEachLeaf, setLeaf, splitLong, type PaintNode } from '../paint-tree.ts';
import type { V3 } from '../mesh.ts';

/** A field's answer for "leave it as it is". */
export const KEEP = -1;

export interface Box { min: V3; max: V3 }

/** What a tool paints, by place. */
export interface Field {
  /** the colour of the point (x, y, z) on a surface facing (nx, ny, nz), or KEEP */
  at(x: number, y: number, z: number, nx: number, ny: number, nz: number): number;
  /**
   * The colour every point within `r` of (x, y, z) takes, when the field is
   * sure of it: a colour, KEEP when none of it is painted, undefined when
   * unsure (the piece is then split). Optional: without it pieces are split
   * down to `feature` and sampled.
   */
  ball?(x: number, y: number, z: number, r: number, nx: number, ny: number, nz: number): number | undefined;
  /** below this size (mm) a piece whose corners and middle agree is taken as one colour (0: split to minEdge) */
  feature?: number;
  /** where anything at all may be painted (a quick test per triangle); none: anywhere */
  bounds?: Box | null;
}

export interface PaintOptions {
  /** split pieces the field's edge crosses until their sides are under this (mm, default 0.1) */
  minEdge?: number;
  /** colours that may be painted over (protected colours answer false); none: all */
  allow?: ((colour: number) => boolean) | null;
  /** the triangles to paint (a selection, a part, a region); none: all of them */
  faces?: Iterable<number> | null;
}

const d2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * Paints `field` onto the model (in the step under way: call `snapshot()`
 * first for a step of its own). Returns how many triangles changed.
 */
export function paintField(model: PaintModel, field: Field, opts: PaintOptions = {}): number {
  const minEdge = Math.max(1e-4, opts.minEdge ?? 0.1), e2 = minEdge * minEdge;
  const allow = opts.allow ?? null;
  const N = model.faceNormals, Cn = model.centroids, Rd = model.radii;
  const P = model.mesh.positions, T = model.mesh.triangles;
  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  const box = field.bounds ?? null;
  const feature = field.feature ?? 0;
  let nx = 0, ny = 0, nz = 0;

  // the colour the piece with corners A, B, C takes throughout, KEEP, or undefined (split it)
  const classify = (small: boolean): number | undefined => {
    const mx = (A[0] + B[0] + C[0]) / 3, my = (A[1] + B[1] + C[1]) / 3, mz = (A[2] + B[2] + C[2]) / 3;
    const m = [mx, my, mz];
    const r = Math.sqrt(Math.max(d2(A, m), d2(B, m), d2(C, m)));
    if (field.ball) {
      const q = field.ball(mx, my, mz, r, nx, ny, nz);
      if (q !== undefined) return q;
    }
    const at = field.at(mx, my, mz, nx, ny, nz);
    if (small) return at;
    if (feature > 0 && 2 * r <= feature
      && field.at(A[0], A[1], A[2], nx, ny, nz) === at && field.at(B[0], B[1], B[2], nx, ny, nz) === at && field.at(C[0], C[1], C[2], nx, ny, nz) === at) return at;
    return undefined;
  };
  // gives a whole piece colour q, leaving protected leaves inside it as they are
  const fill = (n: PaintNode, q: number): boolean => {
    if (!allow) {
      if (!n.children && n.material === q) return false;
      setLeaf(n, q);
      return true;
    }
    if (n.children) { let any = false; for (const c of n.children) if (fill(c, q)) any = true; return any; }
    if (n.material === q || !allow(n.material)) return false;
    n.material = q;
    return true;
  };
  const visit = (f: number, n: PaintNode, depth: number): boolean => {
    model.point(f, n.v[0], A); model.point(f, n.v[1], B); model.point(f, n.v[2], C);
    const long: [boolean, boolean, boolean] = [d2(A, B) > e2, d2(B, C) > e2, d2(C, A) > e2];
    const small = depth >= MAX_DEPTH || !(long[0] || long[1] || long[2]);
    const q = classify(small);
    if (q !== undefined) return q < 0 ? false : fill(n, q);
    if (!n.children) {
      if (allow && !allow(n.material)) return false; // a protected leaf stays whole
      splitLong(n, long);
    }
    let any = false;
    for (const c of n.children!) if (visit(f, c, depth + 1)) any = true;
    return any;
  };

  let changed = 0;
  const each = (f: number) => {
    if (box) {
      const r = Rd[f], x = Cn[f * 3], y = Cn[f * 3 + 1], z = Cn[f * 3 + 2];
      if (x + r < box.min[0] || x - r > box.max[0] || y + r < box.min[1] || y - r > box.max[1] || z + r < box.min[2] || z - r > box.max[2]) return;
    }
    nx = N[f * 3]; ny = N[f * 3 + 1]; nz = N[f * 3 + 2];
    for (let d = 0; d < 3; d++) { A[d] = P[T[f * 3] * 3 + d]; B[d] = P[T[f * 3 + 1] * 3 + d]; C[d] = P[T[f * 3 + 2] * 3 + d]; }
    const split = model.codes.has(f);
    const small = !(d2(A, B) > e2 || d2(B, C) > e2 || d2(C, A) > e2);
    const q = classify(small);
    if (q !== undefined && q < 0) return;
    if (!split && allow && !allow(model.faceMaterial[f])) return;
    if (q !== undefined && !split) { if (model.paintFace(f, q)) changed++; return; }
    const tree = model.editFace(f);
    const hit = q !== undefined ? fill(tree, q) : visit(f, tree, 0);
    if (hit) changed++;
    model.editDone(f, hit);
  };
  if (opts.faces) for (const f of opts.faces) each(f);
  else for (let f = 0; f < model.count; f++) each(f);
  if (changed) model.touched();
  return changed;
}

/**
 * Gives the leaves of the triangles in `faces` new colours by their colour
 * (`map(colour)`, returning the colour to keep or another), in the step
 * under way. Returns how many triangles changed.
 */
export function mapLeaves(model: PaintModel, faces: Iterable<number>, map: (colour: number, face: number) => number): number {
  let changed = 0;
  for (const f of faces) {
    if (!model.codes.has(f)) { if (model.paintFace(f, map(model.faceMaterial[f], f))) changed++; continue; }
    const tree = model.editFace(f);
    let any = false;
    forEachLeaf(tree, (l) => { const m = map(l.material, f); if (m !== l.material) { l.material = m; any = true; } });
    if (any) changed++;
    model.editDone(f, any);
  }
  if (changed) model.touched();
  return changed;
}

/** The colours that may be painted over: none locked, and (with `only` ≥ 0) only that one. Null when everything may. */
export function allowed(locked: ReadonlySet<number> | readonly number[], only = -1): ((colour: number) => boolean) | null {
  const lock = new Set(locked);
  if (!lock.size && only < 0) return null;
  return (c) => !lock.has(c) && (only < 0 || c === only);
}

// ---------- ordered dithering and noise, for soft edges, tips and camouflage ----------

const BAYER = (() => {
  const m = new Float32Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let v = 0;
    for (let bit = 0; bit < 3; bit++) {
      const xb = (x >> bit) & 1, yb = (y >> bit) & 1;
      v |= ((xb ^ yb) << (5 - 2 * bit)) | (yb << (4 - 2 * bit));
    }
    m[y * 8 + x] = (v + 0.5) / 64;
  }
  return m;
})();

/** The 8 × 8 ordered-dither threshold (0 to 1) of a point, in cells of `cell` mm on the plane the surface faces most. */
export function bayer(x: number, y: number, z: number, nx: number, ny: number, nz: number, cell: number): number {
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [u, v] = az >= ax && az >= ay ? [x, y] : ax >= ay ? [y, z] : [x, z];
  const i = Math.floor(u / cell) & 7, j = Math.floor(v / cell) & 7;
  return BAYER[j * 8 + i];
}

/** A hash of three integers to 0..1. */
export function hash3(i: number, j: number, k: number, seed = 0): number {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(k | 0, 2147483647) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in 3D (0 to 1), period-free. */
export function noise3(x: number, y: number, z: number, seed = 0): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const fx = x - i, fy = y - j, fz = z - k;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (di: number, dj: number, dk: number) => hash3(i + di, j + dj, k + dk, seed);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), sx), l(c(0, 1, 0), c(1, 1, 0), sx), sy),
    l(l(c(0, 0, 1), c(1, 0, 1), sx), l(c(0, 1, 1), c(1, 1, 1), sx), sy),
    sz);
}

/** Two octaves of value noise, roughly evenly spread over 0..1. */
export function fbm3(x: number, y: number, z: number, seed = 0): number {
  return (noise3(x, y, z, seed) * 0.67 + noise3(x * 2.03 + 17.1, y * 2.03 - 5.3, z * 2.03 + 9.7, seed + 1) * 0.33);
}
