// The fields of the tools with a shape: brush tips (round, square, soft and
// textured), shapes laid on the surface round a point (a circle, a rectangle,
// any outline, filled or as a border), bands right round the model (the
// strip between two parallel planes) and lines (a tube round a path). Each
// knows its distance to its own edge, so `paintField` paints what lies
// wholly inside in one go and splits only along the edge. Pure.

import type { V3 } from '../mesh.ts';
import { bayer, fbm3, KEEP, type Box, type Field } from './field.ts';

const dot = (a: ArrayLike<number>, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;

/**
 * A field from a distance bound: `dist(p)` is ≤ 0 inside and changes no
 * faster than the distance does. It may answer Infinity for anything more
 * than `reach` outside.
 */
function distanceField(dist: (x: number, y: number, z: number, nx: number, ny: number, nz: number, reach: number) => number, colour: number, bounds: Box | null): Field {
  return {
    at: (x, y, z, nx, ny, nz) => (dist(x, y, z, nx, ny, nz, 0) <= 0 ? colour : KEEP),
    ball(x, y, z, r, nx, ny, nz) {
      const d = dist(x, y, z, nx, ny, nz, r);
      if (d === Infinity) return KEEP;
      if (d + r <= 0) return colour;
      if (d - r > 0) return KEEP;
      return undefined;
    },
    bounds,
  };
}

const cube = (c: ArrayLike<number>, h: number): Box => ({ min: [c[0] - h, c[1] - h, c[2] - h], max: [c[0] + h, c[1] + h, c[2] + h] });

/** Skips the surface facing away from `facing` (the way the camera looks), as the brush's "only the side facing me" does. */
const away = (facing: V3 | null | undefined, nx: number, ny: number, nz: number) => !!facing && facing[0] * nx + facing[1] * ny + facing[2] * nz > 0.05;

// ---------- brush tips ----------

export type Tip = 'round' | 'square' | 'soft' | 'texture';

export interface TipSettings {
  tip: Tip;
  centre: V3;
  radius: number;
  colour: number;
  /** the camera's right, up and viewing direction, for a square tip (it stands square to the screen) */
  axes?: [V3, V3, V3];
  /** only the side facing this way (the camera's viewing direction) */
  facing?: V3 | null;
  /** soft and textured tips: the share of the radius that fades out (0 to 1, default 0.6) */
  softness?: number;
  /** the dither's cell (mm, default 0.4) */
  grain?: number;
}

/** A brush dab as a field. */
export function tipField(s: TipSettings): Field {
  const [cx, cy, cz] = s.centre, R = s.radius, colour = s.colour, facing = s.facing;
  const bounds = cube(s.centre, R);
  if (s.tip === 'square') {
    const [u, v, w] = s.axes ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    // the largest of the three distances along the axes: never more than the distance itself
    return distanceField((x, y, z, nx, ny, nz) => {
      if (away(facing, nx, ny, nz)) return Infinity;
      const dx = x - cx, dy = y - cy, dz = z - cz;
      return Math.max(Math.abs(dot(u, dx, dy, dz)), Math.abs(dot(v, dx, dy, dz)), Math.abs(dot(w, dx, dy, dz))) - R;
    }, colour, { min: [cx - R * 1.8, cy - R * 1.8, cz - R * 1.8], max: [cx + R * 1.8, cy + R * 1.8, cz + R * 1.8] });
  }
  if (s.tip === 'round') {
    return distanceField((x, y, z, nx, ny, nz) => (away(facing, nx, ny, nz) ? Infinity : Math.hypot(x - cx, y - cy, z - cz) - R), colour, bounds);
  }
  // soft: full inside the inner radius, then fewer and fewer dots of colour out to the edge
  const soft = Math.max(0.05, Math.min(1, s.softness ?? 0.6)), inner = R * (1 - soft), grain = s.grain ?? 0.4;
  const texture = s.tip === 'texture';
  const amount = (x: number, y: number, z: number) => {
    const d = Math.hypot(x - cx, y - cy, z - cz);
    return d <= inner ? 1 : d >= R ? 0 : 1 - (d - inner) / (R - inner);
  };
  return {
    at(x, y, z, nx, ny, nz) {
      if (away(facing, nx, ny, nz)) return KEEP;
      const t = amount(x, y, z);
      if (t >= 1) return texture && fbm3(x / (grain * 3), y / (grain * 3), z / (grain * 3), 7) < 0.3 ? KEEP : colour;
      if (t <= 0) return KEEP;
      const threshold = texture ? fbm3(x / (grain * 3), y / (grain * 3), z / (grain * 3), 7) : bayer(x, y, z, nx, ny, nz, grain);
      return t > threshold ? colour : KEEP;
    },
    ball(x, y, z, r, nx, ny, nz) {
      if (away(facing, nx, ny, nz)) return KEEP;
      const d = Math.hypot(x - cx, y - cy, z - cz);
      if (d - r > R) return KEEP;
      if (!texture && d + r <= inner) return colour;
      return undefined;
    },
    bounds,
  };
}

// ---------- shapes on the surface ----------

/** A signed distance in the plane (≤ 0 inside), exact or an underestimate. */
export type Sdf2 = (u: number, v: number) => number;

export const circleSdf = (radius: number): Sdf2 => (u, v) => Math.hypot(u, v) - radius;

export const rectSdf = (width: number, height: number): Sdf2 => (u, v) => {
  const qx = Math.abs(u) - width / 2, qy = Math.abs(v) - height / 2;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
};

/** An outline (flat x, y pairs, closed) as a signed distance: exact, inside by the even-odd rule. */
export function polygonSdf(contour: ArrayLike<number>): Sdf2 {
  const n = contour.length / 2;
  return (u, v) => {
    let best = Infinity, inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = contour[j * 2], ay = contour[j * 2 + 1], bx = contour[i * 2], by = contour[i * 2 + 1];
      const ex = bx - ax, ey = by - ay, wx = u - ax, wy = v - ay;
      const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
      best = Math.min(best, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
      if ((ay > v) !== (by > v) && u < (ex * (v - ay)) / ey + ax) inside = !inside;
    }
    return inside ? -Math.sqrt(best) : Math.sqrt(best);
  };
}

/** Just the border of a shape, `width` wide, centred on its edge. */
export const outlineSdf = (sdf: Sdf2, width: number): Sdf2 => (u, v) => Math.abs(sdf(u, v)) - width / 2;

export interface Frame { origin: V3; u: V3; v: V3; n: V3 }

/**
 * A frame on the surface at `p` facing `n`, its `u` along `towards` laid
 * into the surface (the camera's right, say) and turned by `angle` degrees.
 */
export function surfaceFrame(p: V3, n: V3, towards: V3, angle = 0): Frame {
  const nl = Math.hypot(n[0], n[1], n[2]) || 1;
  const N: V3 = [n[0] / nl, n[1] / nl, n[2] / nl];
  let t = towards;
  let k = dot(N, t[0], t[1], t[2]);
  let u: V3 = [t[0] - N[0] * k, t[1] - N[1] * k, t[2] - N[2] * k];
  if (Math.hypot(u[0], u[1], u[2]) < 1e-6) {
    t = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    k = dot(N, t[0], t[1], t[2]);
    u = [t[0] - N[0] * k, t[1] - N[1] * k, t[2] - N[2] * k];
  }
  const ul = Math.hypot(u[0], u[1], u[2]);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  const v: V3 = [N[1] * u[2] - N[2] * u[1], N[2] * u[0] - N[0] * u[2], N[0] * u[1] - N[1] * u[0]];
  const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { origin: p, n: N, u: [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s], v: [v[0] * c - u[0] * s, v[1] * c - u[1] * s, v[2] * c - u[2] * s] };
}

/**
 * A shape laid on the surface: everything that lies over it (along the
 * frame's normal, within `depth` of its plane) and faces the same side.
 * `size` is how far its outline reaches from the origin, for its bounds.
 */
export function shapeField(frame: Frame, sdf: Sdf2, size: number, depth: number, colour: number): Field {
  const { origin: o, u, v, n } = frame;
  const reach = Math.hypot(size, depth);
  return distanceField((x, y, z, nx, ny, nz) => {
    if (n[0] * nx + n[1] * ny + n[2] * nz < -0.1) return Infinity; // the back of a thin wall under it
    const dx = x - o[0], dy = y - o[1], dz = z - o[2];
    return Math.max(sdf(dot(u, dx, dy, dz), dot(v, dx, dy, dz)), Math.abs(dot(n, dx, dy, dz)) - depth);
  }, colour, cube(o, reach));
}

/** A band right round the model: everything within `width / 2` of the plane through `point` at right angles to `axis`. */
export function bandField(point: V3, axis: V3, width: number, colour: number): Field {
  const l = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const a: V3 = [axis[0] / l, axis[1] / l, axis[2] / l];
  const c = dot(a, point[0], point[1], point[2]);
  return distanceField((x, y, z) => Math.abs(dot(a, x, y, z) - c) - width / 2, colour, null);
}

// ---------- lines ----------

/**
 * Segments in a grid, for the distance from a point to the nearest one.
 * `segments` holds six numbers per segment (its two ends).
 */
export class SegmentIndex {
  readonly segments: Float64Array;
  readonly count: number;
  private cell: number;
  private lo: V3;
  private dims: V3;
  private start: Uint32Array;
  private items: Uint32Array;
  readonly bounds: Box;

  constructor(segments: ArrayLike<number>, cell?: number) {
    const S = (this.segments = Float64Array.from(segments));
    const n = (this.count = S.length / 6);
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    let total = 0;
    for (let i = 0; i < n; i++) {
      for (let d = 0; d < 3; d++) {
        min[d] = Math.min(min[d], S[i * 6 + d], S[i * 6 + 3 + d]);
        max[d] = Math.max(max[d], S[i * 6 + d], S[i * 6 + 3 + d]);
      }
      total += Math.hypot(S[i * 6 + 3] - S[i * 6], S[i * 6 + 4] - S[i * 6 + 1], S[i * 6 + 5] - S[i * 6 + 2]);
    }
    if (!n) { min.fill(0); max.fill(0); }
    this.bounds = { min, max };
    const span = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6);
    // about one segment's length a cell, and never more than about 2M cells
    let c = cell ?? Math.max(total / Math.max(1, n), span / 128);
    const cells = (k: number) => Math.floor((max[0] - min[0]) / k + 1) * Math.floor((max[1] - min[1]) / k + 1) * Math.floor((max[2] - min[2]) / k + 1);
    while (cells(c) > 2e6) c *= 1.5;
    this.cell = c;
    this.lo = min;
    this.dims = [Math.floor((max[0] - min[0]) / c) + 1, Math.floor((max[1] - min[1]) / c) + 1, Math.floor((max[2] - min[2]) / c) + 1];
    const [X, Y, Z] = this.dims;
    const count = new Uint32Array(X * Y * Z + 1);
    const range = (i: number, fn: (cellIndex: number) => void) => {
      const c0 = [0, 0, 0], c1 = [0, 0, 0];
      for (let d = 0; d < 3; d++) {
        c0[d] = Math.max(0, Math.min(this.dims[d] - 1, Math.floor((Math.min(S[i * 6 + d], S[i * 6 + 3 + d]) - min[d]) / c)));
        c1[d] = Math.max(0, Math.min(this.dims[d] - 1, Math.floor((Math.max(S[i * 6 + d], S[i * 6 + 3 + d]) - min[d]) / c)));
      }
      for (let z = c0[2]; z <= c1[2]; z++) for (let y = c0[1]; y <= c1[1]; y++) for (let x = c0[0]; x <= c1[0]; x++) fn((z * Y + y) * X + x);
    };
    for (let i = 0; i < n; i++) range(i, (k) => count[k + 1]++);
    for (let k = 0; k < X * Y * Z; k++) count[k + 1] += count[k];
    this.start = count;
    const fill = count.slice();
    this.items = new Uint32Array(count[X * Y * Z]);
    for (let i = 0; i < n; i++) range(i, (k) => { this.items[fill[k]++] = i; });
  }

  /** Calls `fn` with every segment within `radius` of (x, y, z) (a segment may come more than once). */
  each(x: number, y: number, z: number, radius: number, fn: (i: number) => void): void {
    const S = this.segments, c = this.cell, [X, Y] = this.dims, lo = this.lo, r2 = radius * radius;
    const c0 = [0, 0, 0], c1 = [0, 0, 0], p = [x, y, z];
    for (let d = 0; d < 3; d++) {
      c0[d] = Math.max(0, Math.floor((p[d] - radius - lo[d]) / c));
      c1[d] = Math.min(this.dims[d] - 1, Math.floor((p[d] + radius - lo[d]) / c));
      if (c0[d] > c1[d]) return;
    }
    for (let zc = c0[2]; zc <= c1[2]; zc++) for (let yc = c0[1]; yc <= c1[1]; yc++) for (let xc = c0[0]; xc <= c1[0]; xc++) {
      const k = (zc * Y + yc) * X + xc;
      for (let j = this.start[k]; j < this.start[k + 1]; j++) {
        const i = this.items[j], o = i * 6;
        const ex = S[o + 3] - S[o], ey = S[o + 4] - S[o + 1], ez = S[o + 5] - S[o + 2];
        const wx = x - S[o], wy = y - S[o + 1], wz = z - S[o + 2];
        const t = Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / (ex * ex + ey * ey + ez * ez || 1)));
        if ((wx - ex * t) ** 2 + (wy - ey * t) ** 2 + (wz - ez * t) ** 2 <= r2) fn(i);
      }
    }
  }

  /** The distance from (x, y, z) to the nearest segment, if within `within`, and which; else Infinity and −1. */
  nearest(x: number, y: number, z: number, within: number): { dist: number; index: number } {
    const S = this.segments, c = this.cell, [X, Y] = this.dims, lo = this.lo;
    let best = within * within, index = -1;
    const c0 = [0, 0, 0], c1 = [0, 0, 0], p = [x, y, z];
    for (let d = 0; d < 3; d++) {
      c0[d] = Math.max(0, Math.floor((p[d] - within - lo[d]) / c));
      c1[d] = Math.min(this.dims[d] - 1, Math.floor((p[d] + within - lo[d]) / c));
      if (c0[d] > c1[d]) return { dist: Infinity, index: -1 };
    }
    for (let zc = c0[2]; zc <= c1[2]; zc++) for (let yc = c0[1]; yc <= c1[1]; yc++) for (let xc = c0[0]; xc <= c1[0]; xc++) {
      const k = (zc * Y + yc) * X + xc;
      for (let j = this.start[k]; j < this.start[k + 1]; j++) {
        const i = this.items[j], o = i * 6;
        const ex = S[o + 3] - S[o], ey = S[o + 4] - S[o + 1], ez = S[o + 5] - S[o + 2];
        const wx = x - S[o], wy = y - S[o + 1], wz = z - S[o + 2];
        const t = Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / (ex * ex + ey * ey + ez * ez || 1)));
        const q = (wx - ex * t) ** 2 + (wy - ey * t) ** 2 + (wz - ez * t) ** 2;
        if (q <= best) { best = q; index = i; }
      }
    }
    return index < 0 ? { dist: Infinity, index: -1 } : { dist: Math.sqrt(best), index };
  }
}

/** Flat xyz points of a path → segments between them (closed: the last joined to the first). */
export function pathSegments(points: ArrayLike<number>, closed = false): Float64Array {
  const n = points.length / 3, m = closed && n > 2 ? n : n - 1;
  const out = new Float64Array(Math.max(0, m) * 6);
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % n;
    for (let d = 0; d < 3; d++) { out[i * 6 + d] = points[i * 3 + d]; out[i * 6 + 3 + d] = points[j * 3 + d]; }
  }
  return out;
}

/** A line `width` wide along segments (a tube round them, so it follows the surface they lie on). */
export function tubeField(index: SegmentIndex, width: number, colour: number): Field {
  const r = width / 2;
  const b = index.bounds;
  return distanceField((x, y, z, _nx, _ny, _nz, reach) => index.nearest(x, y, z, r + reach + 1e-9).dist - r, colour, { min: [b.min[0] - r, b.min[1] - r, b.min[2] - r], max: [b.max[0] + r, b.max[1] + r, b.max[2] + r] });
}
