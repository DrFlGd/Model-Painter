// Turning a model to print: turns by any angle round X, Y or Z, mirrors, and
// the way up that needs the least support where it shows, supports leaving
// marks on what they hold up (painted faces count four times as much). Also
// the overhang of every face, which the heatmap shows. Matrices are 3 × 3,
// row-major. Pure.

import type { IndexedMesh } from './mesh.ts';
import { rotation } from './cut.ts';

export type Axis = 'x' | 'y' | 'z';
export type M3 = number[];

export const IDENTITY3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(A: M3, B: M3): M3 {
  const C = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) C[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
  return C;
}

export const determinant = (m: M3) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);

/** A turn of `degrees` round an axis (right-handed: positive turns X towards Y round Z). Exact for quarter turns. */
export function turnAbout(axis: Axis, degrees: number): M3 {
  const q = ((Math.round(degrees) % 360) + 360) % 360;
  const exact = Math.abs(degrees - Math.round(degrees)) < 1e-9 && q % 90 === 0;
  const t = (degrees * Math.PI) / 180;
  const c = exact ? [1, 0, -1, 0][q / 90] : Math.cos(t), s = exact ? [0, 1, 0, -1][q / 90] : Math.sin(t);
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** The mirror across the plane square to an axis (X mirrors left and right). */
export function mirror(axis: Axis): M3 {
  const m = IDENTITY3.slice();
  m['xyz'.indexOf(axis) * 4] = -1;
  return m;
}

/** Each face's unit normal and area. */
function faces(mesh: IndexedMesh): { normals: Float32Array; areas: Float64Array } {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const normals = new Float32Array(n * 3), areas = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    areas[f] = l / 2;
    if (l > 0) { normals[f * 3] = nx / l; normals[f * 3 + 1] = ny / l; normals[f * 3 + 2] = nz / l; }
  }
  return { normals, areas };
}

/**
 * Each face's overhang: how far past upright it leans over empty space, in
 * degrees (0 for a wall or anything facing up, 90 for a face looking straight
 * down). A face on the plate is 0: the plate holds it.
 */
export function overhangAngles(mesh: IndexedMesh, plate = 0.15): Float32Array {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const { normals } = faces(mesh);
  let z0 = Infinity;
  for (let i = 0; i < T.length; i++) z0 = Math.min(z0, P[T[i] * 3 + 2]);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const nz = normals[f * 3 + 2];
    if (nz >= 0) continue;
    const top = Math.max(P[T[f * 3] * 3 + 2], P[T[f * 3 + 1] * 3 + 2], P[T[f * 3 + 2] * 3 + 2]);
    if (top - z0 <= plate) continue;
    out[f] = (Math.asin(Math.min(1, -nz)) * 180) / Math.PI;
  }
  return out;
}

export interface OrientResult {
  /** the turn to make, applied after the model's own */
  turn: M3;
  /** area needing support, mm² */
  supported: number;
  /** of it, painted (weighted) */
  paintedSupported: number;
  /** on the plate, mm² */
  contact: number;
  height: number;
  /** the same for the model as it stands now, to compare */
  before: { supported: number; paintedSupported: number; contact: number; height: number };
}

/** Directions spread evenly over the sphere (a Fibonacci lattice). */
function sphere(n: number): number[][] {
  const out: number[][] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - z * z);
    out.push([Math.cos(g * i) * r, Math.sin(g * i) * r, z]);
  }
  return out;
}

/**
 * The way up that needs the least support where it shows: every face that
 * leans out more than `threshold` degrees past upright (and is not on the
 * plate) needs support; a painted face (`weight` > 1) counts that many
 * times. A big flat face on the plate helps; a tall model a little less so.
 * Tries the six sides, the biggest flat faces and directions all round.
 */
export function autoOrient(mesh: IndexedMesh, options: { threshold?: number; weight?: ArrayLike<number> | null; samples?: number } = {}): OrientResult {
  const threshold = options.threshold ?? 45;
  const P = mesh.positions, T = mesh.triangles, total = T.length / 3;
  const { normals, areas } = faces(mesh);
  // a big mesh is judged on a spread of its faces (areas scaled up to match)
  const most = options.samples ?? 150000;
  const step = Math.max(1, Math.ceil(total / most));
  const pick: number[] = [];
  for (let f = 0; f < total; f += step) pick.push(f);
  const sinT = Math.sin((threshold * Math.PI) / 180);
  const weight = options.weight;
  const used = new Uint8Array(P.length / 3);
  for (let i = 0; i < T.length; i++) used[T[i]] = 1;

  const score = (R: M3) => {
    // heights of the vertices once turned
    let z0 = Infinity, z1 = -Infinity;
    for (let v = 0; v < used.length; v++) {
      if (!used[v]) continue;
      const z = R[6] * P[v * 3] + R[7] * P[v * 3 + 1] + R[8] * P[v * 3 + 2];
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    let supported = 0, painted = 0, contact = 0, all = 0;
    for (const f of pick) {
      const nz = R[6] * normals[f * 3] + R[7] * normals[f * 3 + 1] + R[8] * normals[f * 3 + 2];
      const A = areas[f] * step;
      all += A;
      if (nz >= -sinT) continue;
      let top = -Infinity;
      for (let k = 0; k < 3; k++) { const v = T[f * 3 + k] * 3; top = Math.max(top, R[6] * P[v] + R[7] * P[v + 1] + R[8] * P[v + 2]); }
      if (top - z0 <= 0.15) { if (nz < -0.999) contact += A; continue; }
      supported += A;
      const w = weight ? weight[f] ?? 1 : 1;
      if (w > 1) painted += A * w;
    }
    const height = z1 - z0;
    const cost = supported + painted - 0.5 * Math.min(contact, all * 0.25) + 0.002 * height * Math.sqrt(all);
    return { cost, supported, paintedSupported: painted, contact, height };
  };

  // the candidate directions to put down: the six sides, the biggest flat faces, and all round
  const dirs: number[][] = [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const flats = new Map<string, { d: number[]; area: number }>();
  for (const f of pick) {
    const d = [normals[f * 3], normals[f * 3 + 1], normals[f * 3 + 2]];
    if (!d[0] && !d[1] && !d[2]) continue;
    const key = d.map((x) => Math.round(x * 50)).join(',');
    const e = flats.get(key);
    if (e) e.area += areas[f]; else flats.set(key, { d, area: areas[f] });
  }
  [...flats.values()].sort((a, b) => b.area - a.area).slice(0, 12).forEach((e) => dirs.push(e.d));
  dirs.push(...sphere(64));

  const before = score(IDENTITY3);
  let best = { R: IDENTITY3, ...before };
  for (const d of dirs) {
    const R = rotation(d as [number, number, number], [0, 0, -1]);
    const s = score(R);
    if (s.cost < best.cost - 1e-6) best = { R, ...s };
  }
  return {
    turn: best.R, supported: best.supported, paintedSupported: best.paintedSupported, contact: best.contact, height: best.height,
    before: { supported: before.supported, paintedSupported: before.paintedSupported, contact: before.contact, height: before.height },
  };
}
