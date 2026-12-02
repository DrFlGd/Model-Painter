// 4 × 4 matrices as glTF and three.js keep them: 16 numbers, column-major
// (element [row r, column c] at c * 4 + r), points as columns. Rotations
// as 3 × 3 row-major where noted. Pure.

export type M4 = Float64Array;

export const identity = (): M4 => { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };

export function copyAt(src: ArrayLike<number>, at: number): M4 {
  const m = new Float64Array(16);
  for (let i = 0; i < 16; i++) m[i] = src[at * 16 + i];
  return m;
}

/** a · b */
export function mul(a: ArrayLike<number>, b: ArrayLike<number>, out: M4 = new Float64Array(16)): M4 {
  const r = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[c * 4 + k];
    r[c * 4 + row] = s;
  }
  out.set(r);
  return out;
}

/** The inverse of a general 4 × 4 matrix (the identity when it has none). */
export function invert(m: ArrayLike<number>): M4 {
  const a = Array.from(m);
  const inv = new Float64Array(16);
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  if (!det || !Number.isFinite(det)) return identity();
  for (let i = 0; i < 16; i++) inv[i] /= det;
  return inv;
}

/** A matrix from translation, rotation (a quaternion x, y, z, w) and scale, as glTF composes them (T · R · S). */
export function fromTRS(t: ArrayLike<number>, q: ArrayLike<number>, s: ArrayLike<number>): M4 {
  const [x, y, z, w] = [q[0], q[1], q[2], q[3]];
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (y * y + z * z)) * s[0]; m[1] = 2 * (x * y + z * w) * s[0]; m[2] = 2 * (x * z - y * w) * s[0];
  m[4] = 2 * (x * y - z * w) * s[1]; m[5] = (1 - 2 * (x * x + z * z)) * s[1]; m[6] = 2 * (y * z + x * w) * s[1];
  m[8] = 2 * (x * z + y * w) * s[2]; m[9] = 2 * (y * z - x * w) * s[2]; m[10] = (1 - 2 * (x * x + y * y)) * s[2];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}

/** A matrix's translation, rotation (quaternion x, y, z, w) and scale (a mirror goes into the scale's X). */
export function toTRS(m: ArrayLike<number>): { t: number[]; r: number[]; s: number[] } {
  let sx = Math.hypot(m[0], m[1], m[2]);
  const sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (det < 0) sx = -sx;
  const r = [m[0] / (sx || 1), m[1] / (sx || 1), m[2] / (sx || 1), m[4] / (sy || 1), m[5] / (sy || 1), m[6] / (sy || 1), m[8] / (sz || 1), m[9] / (sz || 1), m[10] / (sz || 1)];
  return { t: [m[12], m[13], m[14]], r: quatOf3(r, true), s: [sx, sy, sz] };
}

/** A quaternion (x, y, z, w) from a rotation (3 × 3: `columnMajor` as a 4 × 4's upper corner is kept, else row-major). */
export function quatOf3(r: ArrayLike<number>, columnMajor = false): number[] {
  const e = (row: number, col: number) => (columnMajor ? r[col * 3 + row] : r[row * 3 + col]);
  const t = e(0, 0) + e(1, 1) + e(2, 2);
  let q: number[];
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q = [(e(2, 1) - e(1, 2)) / s, (e(0, 2) - e(2, 0)) / s, (e(1, 0) - e(0, 1)) / s, 0.25 * s];
  } else if (e(0, 0) > e(1, 1) && e(0, 0) > e(2, 2)) {
    const s = Math.sqrt(1 + e(0, 0) - e(1, 1) - e(2, 2)) * 2;
    q = [0.25 * s, (e(0, 1) + e(1, 0)) / s, (e(0, 2) + e(2, 0)) / s, (e(2, 1) - e(1, 2)) / s];
  } else if (e(1, 1) > e(2, 2)) {
    const s = Math.sqrt(1 + e(1, 1) - e(0, 0) - e(2, 2)) * 2;
    q = [(e(0, 1) + e(1, 0)) / s, 0.25 * s, (e(1, 2) + e(2, 1)) / s, (e(0, 2) - e(2, 0)) / s];
  } else {
    const s = Math.sqrt(1 + e(2, 2) - e(0, 0) - e(1, 1)) * 2;
    q = [(e(0, 2) + e(2, 0)) / s, (e(1, 2) + e(2, 1)) / s, 0.25 * s, (e(1, 0) - e(0, 1)) / s];
  }
  return q;
}

/** The 3 × 3 (row-major) upper corner of a 4 × 4. */
export function rot3(m: ArrayLike<number>): number[] {
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
}

/** A 4 × 4 with a 3 × 3 (row-major) in its corner and a translation. */
export function from3(r: ArrayLike<number>, t: ArrayLike<number> = [0, 0, 0]): M4 {
  const m = identity();
  m[0] = r[0]; m[4] = r[1]; m[8] = r[2];
  m[1] = r[3]; m[5] = r[4]; m[9] = r[5];
  m[2] = r[6]; m[6] = r[7]; m[10] = r[8];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
  return m;
}

/** 3 × 3 row-major product. */
export function mul3(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return out;
}
export const transpose3 = (a: ArrayLike<number>) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
export const det3 = (a: ArrayLike<number>) => a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);

function inverse3(a: number[]): number[] {
  const d = det3(a) || 1;
  return [
    (a[4] * a[8] - a[5] * a[7]) / d, (a[2] * a[7] - a[1] * a[8]) / d, (a[1] * a[5] - a[2] * a[4]) / d,
    (a[5] * a[6] - a[3] * a[8]) / d, (a[0] * a[8] - a[2] * a[6]) / d, (a[2] * a[3] - a[0] * a[5]) / d,
    (a[3] * a[7] - a[4] * a[6]) / d, (a[1] * a[6] - a[0] * a[7]) / d, (a[0] * a[4] - a[1] * a[3]) / d,
  ];
}

/** The rotation (or reflection) part of a 3 × 3 (row-major): its polar factor, without scale or shear. */
export function orthonormal(a: ArrayLike<number>): number[] {
  let r = Array.from(a).slice(0, 9);
  if (!det3(r)) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let i = 0; i < 60; i++) {
    const it = transpose3(inverse3(r));
    const next = r.map((x, k) => (x + it[k]) / 2);
    const diff = next.reduce((s, x, k) => s + Math.abs(x - r[k]), 0);
    r = next;
    if (diff < 1e-14) break;
  }
  return r;
}

/** Spherical blend of two quaternions. */
export function slerp(a: ArrayLike<number>, b: ArrayLike<number>, t: number): number[] {
  let [bx, by, bz, bw] = [b[0], b[1], b[2], b[3]];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let k0: number, k1: number;
  if (cos > 0.9995) { k0 = 1 - t; k1 = t; } else {
    const th = Math.acos(Math.min(1, cos)), s = Math.sin(th);
    k0 = Math.sin((1 - t) * th) / s; k1 = Math.sin(t * th) / s;
  }
  const q = [a[0] * k0 + bx * k1, a[1] * k0 + by * k1, a[2] * k0 + bz * k1, a[3] * k0 + bw * k1];
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return q.map((x) => x / l);
}

/** Y up (glTF, three.js) to Z up: (x, y, z) → (x, −z, y). */
export const Y_TO_Z: M4 = Float64Array.from([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);
