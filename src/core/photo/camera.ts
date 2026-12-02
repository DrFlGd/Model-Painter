// The camera a photo was taken with, for painting a model from photos of it
// (photo/project.ts). A pinhole camera in the photo's pixels, with OpenCV's
// axes (x right, y down the picture, z into the scene): a world point X (the
// model's millimetres) is at picture pixel (u / w, v / w) with
// [u v w] = K (R X + t), K = [f 0 cx; 0 f cy; 0 0 1], and w is how far in
// front of the camera the point is, in millimetres.
//
// A camera comes from one of two places:
// - lining the photo up over the 3D view: the view's camera, with the photo
//   moved, scaled and turned over it (`viewCamera`), or
// - matching points: the person clicks the same points on the photo and on
//   the model, and the camera that best takes the model's points onto the
//   photo's is solved (`solveCamera`): the direct linear transform (DLT,
//   Hartley's normalised form) for 6 or more points, and a small
//   Levenberg–Marquardt fit of the camera's turn and place (and focal length
//   from 4 points, its middle from 6) from the photo as lined up for fewer,
//   or to tidy the DLT's answer into a real camera.
//
// `viewOf` goes the other way, so the view can be put where a solved camera
// was, the photo over it. Pure: no page, no three.js.

export type Vec3 = [number, number, number];

export interface Pinhole {
  /** world → camera turn, 3 × 3 row-major */
  R: number[];
  /** world → camera shift (mm) */
  t: Vec3;
  /** focal length, in picture pixels */
  f: number;
  /** where the camera looks straight at, in picture pixels */
  cx: number;
  cy: number;
}

/** One point clicked on both: where it is on the model (mm) and on the photo (picture pixels). */
export interface PointPair { world: Vec3; image: [number, number] }

/** Where the photo sits over the view: its middle at (x, y) (view pixels), `scale` view pixels per photo pixel, turned `angle` radians (clockwise, as y runs down). */
export interface Overlay { x: number; y: number; scale: number; angle: number }

/** The 3D view's camera: three.js's view matrix (world → camera, column-major, y up, looking down −z), its vertical field of view (degrees) and size (pixels). */
export interface ViewCamera { view: ArrayLike<number>; fov: number; width: number; height: number }

/** The 3 × 4 matrix (row-major) taking a world point to the picture: [u v w] = M [x y z 1]. */
export function cameraMatrix(c: Pinhole): number[] {
  const { R, t, f, cx, cy } = c;
  const M: number[] = [];
  for (let r = 0; r < 3; r++) {
    const row = r === 0 ? [f, 0, cx] : r === 1 ? [0, f, cy] : [0, 0, 1];
    for (let col = 0; col < 3; col++) M.push(row[0] * R[col] + row[1] * R[3 + col] + row[2] * R[6 + col]);
    M.push(row[0] * t[0] + row[1] * t[1] + row[2] * t[2]);
  }
  return M;
}

/** A world point on the picture: [x, y, depth]; depth ≤ 0 is behind the camera. */
export function project(M: ArrayLike<number>, p: ArrayLike<number>): Vec3 {
  const u = M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3];
  const v = M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7];
  const w = M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11];
  return [u / w, v / w, w];
}

/** Where the camera is (mm). */
export function cameraCentre(c: Pinhole): Vec3 {
  const { R, t } = c;
  return [-(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2])];
}

// ---------------------------------------------------------------------------
// the view and the photo laid over it

const rotZ = (a: number) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
function mul3(A: ArrayLike<number>, B: ArrayLike<number>): number[] {
  const o: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]);
  return o;
}
const mulV = (A: ArrayLike<number>, v: ArrayLike<number>): Vec3 => [A[0] * v[0] + A[1] * v[1] + A[2] * v[2], A[3] * v[0] + A[4] * v[1] + A[5] * v[2], A[6] * v[0] + A[7] * v[1] + A[8] * v[2]];
const transpose3 = (A: ArrayLike<number>) => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];

/** The view's focal length in view pixels. */
export const viewFocal = (fov: number, height: number) => height / 2 / Math.tan((fov * Math.PI) / 360);

/**
 * The camera of a photo laid over the view: what the view's camera sees at a
 * view pixel, the photo has at the photo pixel under it.
 */
export function viewCamera(v: ViewCamera, o: Overlay, photo: { width: number; height: number }): Pinhole {
  const e = v.view;
  // three.js looks down −z with y up: flip y and z for x right, y down, z forward
  const Rcv = [e[0], e[4], e[8], -e[1], -e[5], -e[9], -e[2], -e[6], -e[10]];
  const tcv: Vec3 = [e[12], -e[13], -e[14]];
  const turn = rotZ(-o.angle);
  const R = mul3(turn, Rcv), t = mulV(turn, tcv);
  const f = viewFocal(v.fov, v.height) / o.scale;
  const dx = (v.width / 2 - o.x) / o.scale, dy = (v.height / 2 - o.y) / o.scale;
  const c = Math.cos(-o.angle), s = Math.sin(-o.angle);
  return { R, t, f, cx: photo.width / 2 + c * dx - s * dy, cy: photo.height / 2 + s * dx + c * dy };
}

/**
 * Where to put the view (camera place, the way it looks, Z up, no roll) and
 * the photo over it so the view shows what the camera saw: the inverse of
 * viewCamera, for a view of that size and field of view.
 */
export function viewOf(c: Pinhole, photo: { width: number; height: number }, view: { fov: number; width: number; height: number }): { position: Vec3; forward: Vec3; overlay: Overlay } {
  const forward: Vec3 = [c.R[6], c.R[7], c.R[8]];
  const up: Vec3 = Math.abs(forward[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1];
  let right = cross(forward, up);
  right = scale3(right, 1 / Math.hypot(...right));
  const down = cross(forward, right);
  const level = [...right, ...down, ...forward];
  // c.R = turn · level, turn round the camera's z by α
  const turn = mul3(c.R, transpose3(level));
  const alpha = Math.atan2(turn[3], turn[0]);
  const angle = -alpha;
  const scale = viewFocal(view.fov, view.height) / c.f;
  const px = c.cx - photo.width / 2, py = c.cy - photo.height / 2;
  const co = Math.cos(angle), si = Math.sin(angle);
  const overlay = { x: view.width / 2 - scale * (co * px - si * py), y: view.height / 2 - scale * (si * px + co * py), scale, angle };
  return { position: cameraCentre(c), forward, overlay };
}

const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale3 = (a: ArrayLike<number>, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

// ---------------------------------------------------------------------------
// turns as vectors (axis × angle)

/** The turn of a rotation vector (Rodrigues), 3 × 3 row-major. */
export function rotation(w: ArrayLike<number>): number[] {
  const th = Math.hypot(w[0], w[1], w[2]);
  if (th < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const x = w[0] / th, y = w[1] / th, z = w[2] / th;
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return [
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ];
}

// ---------------------------------------------------------------------------
// solving from points

/** How far each point lands from where it was clicked on the photo (picture pixels). */
export function reprojectionErrors(c: Pinhole, pairs: PointPair[]): number[] {
  const M = cameraMatrix(c);
  return pairs.map((p) => {
    const [x, y, w] = project(M, p.world);
    return w > 0 ? Math.hypot(x - p.image[0], y - p.image[1]) : Infinity;
  });
}

const rms = (e: number[]) => Math.sqrt(e.reduce((s, v) => s + v * v, 0) / Math.max(e.length, 1));

/** The smallest eigenvector of a symmetric n × n matrix (Jacobi's method). */
function smallestEigenvector(A: Float64Array, n: number): Float64Array {
  const a = A.slice(), V = new Float64Array(n * n);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q] ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = a[p * n + q];
      if (Math.abs(apq) < 1e-300) continue;
      const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = a[k * n + p], akq = a[k * n + q];
        a[k * n + p] = c * akp - s * akq; a[k * n + q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = a[p * n + k], aqk = a[q * n + k];
        a[p * n + k] = c * apk - s * aqk; a[q * n + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = V[k * n + p], vkq = V[k * n + q];
        V[k * n + p] = c * vkp - s * vkq; V[k * n + q] = s * vkp + c * vkq;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < n; i++) if (a[i * n + i] < a[best * n + best]) best = i;
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) out[k] = V[k * n + best];
  return out;
}

/**
 * The 3 × 4 matrix (row-major) taking the pairs' world points onto their
 * picture points, by the normalised DLT: both sets moved to their middle and
 * scaled to unit spread, the matrix the null vector of the 2n × 12 system,
 * then undone. Needs 6 points not all on one plane. Signed so the points are
 * in front of the camera.
 */
export function dlt(pairs: PointPair[]): number[] {
  const n = pairs.length;
  if (n < 6) throw new Error('The direct solve needs at least 6 points');
  const mi = [0, 0], mw = [0, 0, 0];
  for (const p of pairs) { mi[0] += p.image[0] / n; mi[1] += p.image[1] / n; for (let d = 0; d < 3; d++) mw[d] += p.world[d] / n; }
  let si = 0, sw = 0;
  for (const p of pairs) { si += Math.hypot(p.image[0] - mi[0], p.image[1] - mi[1]) / n; sw += Math.hypot(p.world[0] - mw[0], p.world[1] - mw[1], p.world[2] - mw[2]) / n; }
  const ki = Math.SQRT2 / Math.max(si, 1e-12), kw = Math.sqrt(3) / Math.max(sw, 1e-12);
  const AtA = new Float64Array(144);
  const row = new Float64Array(12);
  const add = () => { for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) AtA[i * 12 + j] += row[i] * row[j]; };
  for (const p of pairs) {
    const X = [(p.world[0] - mw[0]) * kw, (p.world[1] - mw[1]) * kw, (p.world[2] - mw[2]) * kw, 1];
    const u = (p.image[0] - mi[0]) * ki, v = (p.image[1] - mi[1]) * ki;
    row.fill(0);
    for (let k = 0; k < 4; k++) { row[k] = X[k]; row[8 + k] = -u * X[k]; }
    add();
    row.fill(0);
    for (let k = 0; k < 4; k++) { row[4 + k] = X[k]; row[8 + k] = -v * X[k]; }
    add();
  }
  const h = smallestEigenvector(AtA, 12);
  // undo: M = Ti⁻¹ · H · Tw
  const Ti = [1 / ki, 0, mi[0], 0, 1 / ki, mi[1], 0, 0, 1];
  const Tw = [kw, 0, 0, -kw * mw[0], 0, kw, 0, -kw * mw[1], 0, 0, kw, -kw * mw[2], 0, 0, 0, 1];
  const H1: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 3; k++) s += Ti[r * 3 + k] * h[k * 4 + c]; H1.push(s); }
  const M: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += H1[r * 4 + k] * Tw[k * 4 + c]; M.push(s); }
  // in front: w > 0 for most points
  let front = 0;
  for (const p of pairs) if (M[8] * p.world[0] + M[9] * p.world[1] + M[10] * p.world[2] + M[11] > 0) front++;
  return front * 2 >= n ? M : M.map((v) => -v);
}

/**
 * A 3 × 4 matrix as a pinhole camera: K R by an RQ split of its left 3 × 3
 * (skew dropped, the two focal lengths averaged), t = K⁻¹ times its last
 * column. Null when the matrix is not a camera (its points all on a plane).
 */
export function decompose(M: ArrayLike<number>): Pinhole | null {
  const m1: Vec3 = [M[0], M[1], M[2]], m2: Vec3 = [M[4], M[5], M[6]], m3: Vec3 = [M[8], M[9], M[10]];
  const k33 = Math.hypot(...m3);
  if (!(k33 > 1e-12)) return null;
  const r3 = scale3(m3, 1 / k33);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k23 = dot(m2, r3);
  let r2: Vec3 = [m2[0] - k23 * r3[0], m2[1] - k23 * r3[1], m2[2] - k23 * r3[2]];
  const k22 = Math.hypot(...r2);
  if (!(k22 > 1e-12)) return null;
  r2 = scale3(r2, 1 / k22);
  const k13 = dot(m1, r3), k12 = dot(m1, r2);
  let r1: Vec3 = [m1[0] - k12 * r2[0] - k13 * r3[0], m1[1] - k12 * r2[1] - k13 * r3[1], m1[2] - k12 * r2[2] - k13 * r3[2]];
  const k11 = Math.hypot(...r1);
  if (!(k11 > 1e-12)) return null;
  r1 = scale3(r1, 1 / k11);
  // a mirrored picture: not a camera
  if (dot(cross(r1, r2), r3) < 0) return null;
  const f = (k11 + k22) / 2 / k33, cx = k13 / k33, cy = k23 / k33;
  // K t = M[:, 3] / k33
  const p4 = [M[3] / k33, M[7] / k33, M[11] / k33];
  const tz = p4[2], ty = (p4[1] - cy * tz) / f, tx = (p4[0] - (k12 / k33) * ty - cx * tz) / f;
  return { R: [...r1, ...r2, ...r3], t: [tx, ty, tz], f, cx, cy };
}

/** What the fit may change: the turn and place always, the focal length, the middle. */
interface Free { focal: boolean; centre: boolean }

/**
 * Levenberg–Marquardt over the camera's turn (a rotation vector on top of
 * its turn now), its place, and when free its focal length (as its log) and
 * middle, to bring the points onto where they were clicked.
 */
export function refine(start: Pinhole, pairs: PointPair[], free: Free, iterations = 60): Pinhole {
  const nP = 6 + (free.focal ? 1 : 0) + (free.centre ? 2 : 0);
  const make = (x: Float64Array): Pinhole => {
    const R = mul3(rotation([x[0], x[1], x[2]]), start.R);
    let i = 6;
    const f = free.focal ? start.f * Math.exp(x[i++]) : start.f;
    const cx = free.centre ? start.cx + x[i++] * start.f : start.cx;
    const cy = free.centre ? start.cy + x[i++] * start.f : start.cy;
    return { R, t: [start.t[0] + x[3], start.t[1] + x[4], start.t[2] + x[5]], f, cx, cy };
  };
  // the place in mm, scaled by how far the camera is so all the parameters are about as big
  const reach = Math.max(Math.hypot(...start.t), 1e-6);
  const residuals = (x: Float64Array): Float64Array => {
    const c = make(x), M = cameraMatrix(c);
    const r = new Float64Array(pairs.length * 2);
    pairs.forEach((p, i) => {
      const [u, v, w] = project(M, p.world);
      // behind the camera: far off, so the fit turns away from it
      if (!(w > 0)) { r[i * 2] = 1e6; r[i * 2 + 1] = 1e6; return; }
      r[i * 2] = u - p.image[0]; r[i * 2 + 1] = v - p.image[1];
    });
    return r;
  };
  const cost = (r: Float64Array) => r.reduce((s, v) => s + v * v, 0);
  let x = new Float64Array(nP);
  let r = residuals(x), c0 = cost(r);
  let lambda = 1e-3;
  const steps = Array.from({ length: nP }, (_, i) => (i >= 3 && i < 6 ? reach * 1e-6 : 1e-6));
  for (let it = 0; it < iterations && c0 > 1e-18; it++) {
    const m = r.length;
    const J = new Float64Array(m * nP);
    for (let j = 0; j < nP; j++) {
      const xp = x.slice(); xp[j] += steps[j];
      const rp = residuals(xp);
      for (let i = 0; i < m; i++) J[i * nP + j] = (rp[i] - r[i]) / steps[j];
    }
    const JtJ = new Float64Array(nP * nP), Jtr = new Float64Array(nP);
    for (let i = 0; i < m; i++) for (let a = 0; a < nP; a++) {
      Jtr[a] += J[i * nP + a] * r[i];
      for (let b = 0; b < nP; b++) JtJ[a * nP + b] += J[i * nP + a] * J[i * nP + b];
    }
    let improved = false;
    for (let tries = 0; tries < 10; tries++) {
      const A = JtJ.slice();
      for (let a = 0; a < nP; a++) A[a * nP + a] += lambda * (JtJ[a * nP + a] + 1e-9);
      const d = solve(A, Jtr.map((v) => -v), nP);
      if (!d) { lambda *= 10; continue; }
      const xn = x.map((v, i) => v + d[i]);
      const rn = residuals(xn), cn = cost(rn);
      if (cn < c0) {
        x = xn; r = rn;
        const gain = c0 - cn;
        c0 = cn;
        lambda = Math.max(lambda / 3, 1e-12);
        improved = gain > 1e-14 * Math.max(cn, 1);
        break;
      }
      lambda *= 8;
    }
    if (!improved) break;
  }
  return make(x);
}

/** Solves A x = b (n × n) by Gaussian elimination with partial pivoting; null when singular. */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const a = A.slice(), x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]) > Math.abs(a[p * n + c])) p = r;
    if (Math.abs(a[p * n + c]) < 1e-300) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) { const t = a[c * n + k]; a[c * n + k] = a[p * n + k]; a[p * n + k] = t; }
      const t = x[c]; x[c] = x[p]; x[p] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const k = a[r * n + c] / a[c * n + c];
      if (!k) continue;
      for (let j = c; j < n; j++) a[r * n + j] -= k * a[c * n + j];
      x[r] -= k * x[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = x[r];
    for (let j = r + 1; j < n; j++) s -= a[r * n + j] * x[j];
    x[r] = s / a[r * n + r];
  }
  return x.every(Number.isFinite) ? x : null;
}

export interface Solved {
  camera: Pinhole;
  /** root mean square of how far the points land from where they were clicked, picture pixels */
  rms: number;
  /** each pair's distance */
  errors: number[];
  method: 'dlt' | 'fit';
}

/**
 * The camera that takes the model's points onto the photo's. From 6 points
 * the DLT gives it outright (then tidied into a real camera); with fewer, or
 * when the points lie near one plane, it is fitted from `guess` (the photo as
 * lined up over the view): its turn and place from 3 points, its focal length
 * too from 4, its middle too from 6. The better of the two answers is kept.
 */
export function solveCamera(pairs: PointPair[], guess: Pinhole | null): Solved {
  const n = pairs.length;
  if (n < 3) throw new Error('Click at least 3 points on both the photo and the model');
  const answers: Solved[] = [];
  const consider = (camera: Pinhole, method: Solved['method']) => {
    const errors = reprojectionErrors(camera, pairs);
    if (errors.every(Number.isFinite)) answers.push({ camera, rms: rms(errors), errors, method });
  };
  if (n >= 6) {
    const direct = decompose(dlt(pairs));
    if (direct && direct.f > 0) consider(refine(direct, pairs, { focal: true, centre: true }), 'dlt');
  }
  if (guess) consider(refine(guess, pairs, { focal: n >= 4, centre: n >= 6 }), 'fit');
  if (!answers.length) throw new Error(guess ? 'No camera puts those points where they were clicked: check that each pair is the same point' : 'Line the photo up over the model first, or click at least 6 points');
  answers.sort((a, b) => a.rms - b.rms);
  return answers[0];
}
