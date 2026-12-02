// Symmetry: what is painted on one side is painted on the others, as the
// same operation in the world mirrored (across planes through a centre, at
// right angles to X, Y or Z, several at once) and turned (N-fold round an
// axis). A field (field.ts) becomes the union of its copies, so a symmetric
// stroke, line, shape or band is still one pass and one undo step. Pure.

import type { V3 } from '../mesh.ts';
import type { Box, Field } from './field.ts';

/** p → m p + t, with m a 3 × 3 matrix by rows. */
export interface Affine { m: number[]; t: V3 }

export interface Symmetry {
  /** mirror across the plane at right angles to X, Y, Z through the centre */
  mirror: [boolean, boolean, boolean];
  /** copies turned round the axis (1: none) */
  radial: number;
  /** the axis the copies turn round: 0 X, 1 Y, 2 Z */
  axis: 0 | 1 | 2;
  centre: V3;
}

export const IDENTITY: Affine = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };

export function compose(a: Affine, b: Affine): Affine {
  const m = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) m[i * 3 + j] += a.m[i * 3 + k] * b.m[k * 3 + j];
  const t: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) t[i] = a.m[i * 3] * b.t[0] + a.m[i * 3 + 1] * b.t[1] + a.m[i * 3 + 2] * b.t[2] + a.t[i];
  return { m, t };
}

/** The mirror across the plane at right angles to `axis` through `centre`. */
export function mirror(axis: number, centre: V3): Affine {
  const m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  m[axis * 4] = -1;
  const t: V3 = [0, 0, 0];
  t[axis] = 2 * centre[axis];
  return { m, t };
}

/** A turn of `angle` radians round the line through `centre` along `axis`. */
export function rotation(axis: number, angle: number, centre: V3): Affine {
  const c = Math.cos(angle), s = Math.sin(angle);
  const m = axis === 0 ? [1, 0, 0, 0, c, -s, 0, s, c] : axis === 1 ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1];
  const t: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) t[i] = centre[i] - (m[i * 3] * centre[0] + m[i * 3 + 1] * centre[1] + m[i * 3 + 2] * centre[2]);
  return { m, t };
}

/** Every copy the symmetry makes, the identity first (a closed group: each one's inverse is among them). */
export function symmetryTransforms(s: Symmetry): Affine[] {
  let out: Affine[] = [IDENTITY];
  for (let k = 0; k < 3; k++) if (s.mirror[k]) out = out.concat(out.map((g) => compose(mirror(k, s.centre), g)));
  const n = Math.max(1, Math.min(64, Math.round(s.radial)));
  if (n > 1) {
    const turned: Affine[] = [];
    for (let i = 0; i < n; i++) { const r = rotation(s.axis, (2 * Math.PI * i) / n, s.centre); for (const g of out) turned.push(compose(r, g)); }
    out = turned;
  }
  // a mirror and a half turn can make the same map twice
  const seen = new Set<string>();
  return out.filter((a) => {
    const key = [...a.m, ...a.t].map((v) => Math.round(v * 1e6)).join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function apply(a: Affine, x: number, y: number, z: number, out: number[] = [0, 0, 0]): number[] {
  const m = a.m;
  out[0] = m[0] * x + m[1] * y + m[2] * z + a.t[0];
  out[1] = m[3] * x + m[4] * y + m[5] * z + a.t[1];
  out[2] = m[6] * x + m[7] * y + m[8] * z + a.t[2];
  return out;
}

/** The direction `(x, y, z)` turned by the map's matrix only. */
export function applyDir(a: Affine, x: number, y: number, z: number, out: number[] = [0, 0, 0]): number[] {
  const m = a.m;
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}

/** The box round a box's copy. */
export function transformBox(b: Box, a: Affine): Box {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  const p = [0, 0, 0];
  for (let i = 0; i < 8; i++) {
    apply(a, i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2], p);
    for (let d = 0; d < 3; d++) { min[d] = Math.min(min[d], p[d]); max[d] = Math.max(max[d], p[d]); }
  }
  return { min, max };
}

/**
 * The field with all its copies: a point takes the first colour any copy
 * gives it. The copies' maps must be isometries (mirrors and turns), so a
 * ball stays a ball of the same size.
 */
export function symmetricField(field: Field, transforms: Affine[]): Field {
  if (transforms.length <= 1) return field;
  const p = [0, 0, 0], n = [0, 0, 0];
  const out: Field = {
    at(x, y, z, nx, ny, nz) {
      for (const a of transforms) {
        apply(a, x, y, z, p); applyDir(a, nx, ny, nz, n);
        const c = field.at(p[0], p[1], p[2], n[0], n[1], n[2]);
        if (c >= 0) return c;
      }
      return -1;
    },
    feature: field.feature,
    bounds: field.bounds ? union(transforms.map((a) => transformBox(field.bounds!, a))) : null,
  };
  if (field.ball) {
    const ball = field.ball.bind(field);
    out.ball = (x, y, z, r, nx, ny, nz) => {
      for (const a of transforms) {
        apply(a, x, y, z, p); applyDir(a, nx, ny, nz, n);
        const q = ball(p[0], p[1], p[2], r, n[0], n[1], n[2]);
        if (q === undefined) return undefined;
        if (q >= 0) return q;
      }
      return -1;
    };
  }
  return out;
}

function union(boxes: Box[]): Box {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) for (let d = 0; d < 3; d++) { min[d] = Math.min(min[d], b.min[d]); max[d] = Math.max(max[d], b.max[d]); }
  return { min, max };
}
