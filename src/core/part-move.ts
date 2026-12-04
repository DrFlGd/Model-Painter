// Parts moved, turned and sized in the view (the handles on the parts
// selected in Scene, web/part-handles.ts), as the clean-up's `move` step
// keeps them (clean/steps.ts). The view shows the model at its print size
// and turn, placed on the plate: a point of the model p is k R p + s there
// (k its millimetres per unit, R its turn, s where it is placed). A change
// made in the view, p ↦ A p + b, is kept in the model's own units and frame
// (M p + t), so it stays right when the model is sized or turned again.
// Matrices are 3 × 4, row-major, [a b c tx, d e f ty, g h i tz]. Pure.

import type { MoveHow } from './clean/steps.ts';

export type Vec3 = [number, number, number];
export type Affine = number[];

export const IDENTITY: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** a then b: p ↦ b(a(p)). */
export function compose(a: ArrayLike<number>, b: ArrayLike<number>): Affine {
  const out = new Array<number>(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 4 + c] = b[r * 4] * a[c] + b[r * 4 + 1] * a[4 + c] + b[r * 4 + 2] * a[8 + c];
    out[r * 4 + 3] = b[r * 4] * a[3] + b[r * 4 + 1] * a[7] + b[r * 4 + 2] * a[11] + b[r * 4 + 3];
  }
  return out;
}

export function apply(m: ArrayLike<number>, p: ArrayLike<number>): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

export const translation = (d: ArrayLike<number>): Affine => [1, 0, 0, d[0], 0, 1, 0, d[1], 0, 0, 1, d[2]];

/** A 3 × 3 (row-major) about the point c: p ↦ L (p − c) + c. */
export function about(c: ArrayLike<number>, L: ArrayLike<number>): Affine {
  const m: Affine = [L[0], L[1], L[2], 0, L[3], L[4], L[5], 0, L[6], L[7], L[8], 0];
  for (let r = 0; r < 3; r++) m[r * 4 + 3] = c[r] - (L[r * 3] * c[0] + L[r * 3 + 1] * c[1] + L[r * 3 + 2] * c[2]);
  return m;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
/** A turn by degrees round X, then Y, then Z (the view's axes), 3 × 3 row-major. */
export function turnXYZ(deg: ArrayLike<number>): number[] {
  const [cx, sx] = [Math.cos(rad(deg[0])), Math.sin(rad(deg[0]))];
  const [cy, sy] = [Math.cos(rad(deg[1])), Math.sin(rad(deg[1]))];
  const [cz, sz] = [Math.cos(rad(deg[2])), Math.sin(rad(deg[2]))];
  const X = [1, 0, 0, 0, cx, -sx, 0, sx, cx], Y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy], Z = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  const mul = (a: number[], b: number[]) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));
  // round off what is a whole quarter turn's 0 or 1, so a step of 90° keeps square corners square
  return mul(Z, mul(Y, X)).map((v) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v));
}

/**
 * A change made in the view (p ↦ A p + b on the placed model) as the model's
 * own: M = Rᵀ A R, t = Rᵀ((A − I) s + b) / k, where the view has the model's
 * point p at k R p + s. `turn` is 3 × 3 row-major and a turn only.
 */
export function viewToModel(view: ArrayLike<number>, turn: ArrayLike<number>, scale: number, shift: ArrayLike<number>): Affine {
  const R = turn, k = Math.max(scale, 1e-12);
  const A = (r: number, c: number) => view[r * 4 + c];
  const out: Affine = new Array(12).fill(0);
  // Rᵀ A R
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let v = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) v += R[a * 3 + i] * A(a, b) * R[b * 3 + j];
    out[i * 4 + j] = Math.abs(v) < 1e-12 ? 0 : v;
  }
  // (A − I) s + b, then Rᵀ / k
  const w = [0, 1, 2].map((r) => A(r, 0) * shift[0] + A(r, 1) * shift[1] + A(r, 2) * shift[2] - shift[r] + A(r, 3));
  for (let i = 0; i < 3; i++) out[i * 4 + 3] = (R[i] * w[0] + R[3 + i] * w[1] + R[6 + i] * w[2]) / k;
  return out;
}

/** Where the view places the model: s, from one vertex as it is in the model (p) and in the view (q = k R p + s). */
export function shiftOf(model: ArrayLike<number>, placed: ArrayLike<number>, turn: ArrayLike<number>, scale: number): Vec3 {
  const R = turn;
  return [0, 1, 2].map((d) => placed[d] - scale * (R[d * 3] * model[0] + R[d * 3 + 1] * model[1] + R[d * 3 + 2] * model[2])) as Vec3;
}

/** The box of the faces of parts `groups` (their vertices), or null when they have none. */
export function partsBox(positions: ArrayLike<number>, triangles: ArrayLike<number>, faceGroup: ArrayLike<number>, groups: readonly number[]): { min: Vec3; max: Vec3 } | null {
  const want = new Set(groups);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (let f = 0; f < faceGroup.length; f++) {
    if (!want.has(faceGroup[f])) continue;
    any = true;
    for (let k = 0; k < 3; k++) {
      const v = triangles[f * 3 + k] * 3;
      for (let d = 0; d < 3; d++) { const x = positions[v + d]; if (x < min[d]) min[d] = x; if (x > max[d]) max[d] = x; }
    }
  }
  return any ? { min, max } : null;
}

export const middleOf = (b: { min: Vec3; max: Vec3 }): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];

// ---------- in words ----------

const g = (x: number, digits = 2) => String(Number(x.toFixed(digits)));
const AXES = ['X', 'Y', 'Z'];

/** What numbers did, in words for the step: "10 mm along X", "X 10, Y −5 mm", "90° round Z", "to 150%". */
export function moveWords(how: MoveHow, values: ArrayLike<number>, unit: 'mm' | 'in' = 'mm'): string {
  const v = Array.from(values);
  if (how === 'drop') return '';
  if (how === 'size') {
    if (v[0] === v[1] && v[1] === v[2]) return `to ${g(v[0], 1)}%`;
    return `to ${AXES.map((a, i) => `${a} ${g(v[i], 1)}`).join(', ')}%`;
  }
  const unitWord = how === 'turn' ? '°' : ` ${unit}`;
  const set = AXES.map((a, i) => [a, v[i]] as const).filter(([, x]) => Math.abs(x) > 1e-9);
  if (!set.length) return '';
  if (set.length === 1) return `${g(set[0][1])}${unitWord} ${how === 'turn' ? 'round' : 'along'} ${set[0][0]}`;
  return `${set.map(([a, x]) => `${a} ${g(x)}`).join(', ')}${unitWord}`;
}

/** What a drag did in words: how far the middle went, the turn's angle, the size's change. */
export function dragWords(how: MoveHow, moved: ArrayLike<number>, angleDeg: number, scale: ArrayLike<number>): string {
  if (how === 'turn') return `${g(angleDeg, 1)}°`;
  if (how === 'size') return moveWords('size', Array.from(scale, (s) => s * 100));
  return moveWords('move', moved);
}

// ---------- a recipe's move ----------

/** A move as a recipe keeps it: its turn and size (3 × 3, the model's frame) about the parts' middle, and how far the middle goes as a share of the model's box. */
export interface RelativeMove { linear: number[]; shift: Vec3 }

/** The move `m` (model's frame) of parts whose middle is `centre`, on a model whose box is `size` across. */
export function relativeMove(m: ArrayLike<number>, centre: ArrayLike<number>, size: ArrayLike<number>): RelativeMove {
  const to = apply(m, centre);
  const shift = [0, 1, 2].map((d) => (size[d] > 1e-12 ? (to[d] - centre[d]) / size[d] : 0)) as Vec3;
  return { linear: [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], shift };
}

/** A recipe's move on parts whose middle is `centre`, on a model whose box is `size` across (the model's frame). */
export function absoluteMove(r: RelativeMove, centre: ArrayLike<number>, size: ArrayLike<number>): Affine {
  const m = about(centre, r.linear);
  for (let d = 0; d < 3; d++) m[d * 4 + 3] += r.shift[d] * size[d];
  return m;
}
