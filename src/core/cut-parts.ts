// A cut as a step on the model: the pieces a cut makes (cut.ts, their paint,
// UVs and materials carried over by finish-map.ts) joined into one model, in
// place, each piece a part of its own (faceGroup) named after it, with what
// each piece needs to be laid flat to print (PieceInfo). Saving "Each piece"
// takes them apart again (`pieceOf`), with the paint the model has by then.
// And the way a cut faces: along X, Y or Z, or a free cut turned by three
// angles round X, Y and Z (degrees, three.js's 'XYZ' order: R = Rx Ry Rz,
// the normal R ẑ). Pure.

import type { FinishedModel } from './finish-map.ts';
import type { CutFace, PieceInfo } from './cut.ts';

export type Vec3 = [number, number, number];

/** One piece as the worker gives it. */
export interface PieceIn {
  name: string;
  kind: 'piece' | 'dowel';
  model: FinishedModel;
  faces: CutFace[];
  axis?: Vec3;
}

/** The pieces as one model, piece i the part i, its name the part's name. */
export function joinPieces(pieces: readonly PieceIn[]): { model: FinishedModel; names: string[]; info: PieceInfo[] } {
  let nv = 0, nt = 0;
  for (const p of pieces) { nv += p.model.mesh.positions.length / 3; nt += p.model.mesh.triangles.length / 3; }
  const positions = new Float32Array(nv * 3), triangles = new Uint32Array(nt * 3);
  const faceMaterial = new Uint16Array(nt), faceGroup = new Uint32Array(nt);
  const anyUv = pieces.some((p) => p.model.uvs), anyVc = pieces.some((p) => p.model.vertexColours), anyPaint = pieces.some((p) => p.model.paint);
  const uvs = anyUv ? new Float32Array(nt * 6) : null, vertexColours = anyVc ? new Uint8Array(nt * 9) : null;
  const colour = anyPaint ? new Uint8Array(nt) : null;
  const codes = new Map<number, string>();
  let v0 = 0, t0 = 0, nearest = 0;
  pieces.forEach((p, i) => {
    const m = p.model, n = m.mesh.triangles.length / 3;
    positions.set(m.mesh.positions, v0 * 3);
    for (let k = 0; k < n * 3; k++) triangles[t0 * 3 + k] = m.mesh.triangles[k] + v0;
    faceMaterial.set(m.faceMaterial, t0);
    faceGroup.fill(i, t0, t0 + n);
    if (uvs && m.uvs) uvs.set(m.uvs, t0 * 6);
    if (vertexColours) {
      if (m.vertexColours) vertexColours.set(m.vertexColours, t0 * 9);
      else vertexColours.fill(255, t0 * 9, (t0 + n) * 9);
    }
    if (colour && m.paint) {
      colour.set(m.paint.colour, t0);
      for (const [f, c] of m.paint.codes) codes.set(f + t0, c);
    }
    nearest += m.nearest;
    v0 += m.mesh.positions.length / 3;
    t0 += n;
  });
  return {
    model: { mesh: { positions, triangles }, uvs, vertexColours, faceMaterial, faceGroup, paint: colour ? { colour, codes } : null, nearest },
    names: pieces.map((p) => p.name),
    info: pieces.map((p) => ({ name: p.name, kind: p.kind, faces: p.faces.map((f) => ({ ...f, normal: [...f.normal] as Vec3 })), ...(p.axis ? { axis: [...p.axis] as Vec3 } : {}) })),
  };
}

/** A model as `pieceOf` reads it. */
export interface PartedModel {
  mesh: { positions: Float32Array; triangles: Uint32Array };
  uvs: Float32Array | null;
  vertexColours: Uint8Array | null;
  faceMaterial: Uint16Array;
  faceGroup: Uint32Array;
}

/** Part `group` of a model as a model of its own (its vertices in order), with its share of `paint`. */
export function pieceOf(m: PartedModel, group: number, paint: { colour: ArrayLike<number>; codes: Map<number, string> } | null): FinishedModel {
  const T = m.mesh.triangles, n = T.length / 3;
  const faces: number[] = [];
  for (let f = 0; f < n; f++) if (m.faceGroup[f] === group) faces.push(f);
  const map = new Int32Array(m.mesh.positions.length / 3).fill(-1);
  let nv = 0;
  for (const f of faces) for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; if (map[v] < 0) map[v] = nv++; }
  const positions = new Float32Array(nv * 3);
  for (let v = 0; v < map.length; v++) if (map[v] >= 0) positions.set(m.mesh.positions.subarray(v * 3, v * 3 + 3), map[v] * 3);
  const k = faces.length;
  const triangles = new Uint32Array(k * 3), faceMaterial = new Uint16Array(k), faceGroup = new Uint32Array(k).fill(group);
  const uvs = m.uvs ? new Float32Array(k * 6) : null, vertexColours = m.vertexColours ? new Uint8Array(k * 9) : null;
  const colour = paint ? new Uint8Array(k) : null;
  const codes = new Map<number, string>();
  faces.forEach((f, i) => {
    for (let c = 0; c < 3; c++) triangles[i * 3 + c] = map[T[f * 3 + c]];
    faceMaterial[i] = m.faceMaterial[f];
    if (uvs) uvs.set(m.uvs!.subarray(f * 6, f * 6 + 6), i * 6);
    if (vertexColours) vertexColours.set(m.vertexColours!.subarray(f * 9, f * 9 + 9), i * 9);
    if (colour) {
      colour[i] = paint!.colour[f];
      const code = paint!.codes.get(f);
      if (code) codes.set(i, code);
    }
  });
  return { mesh: { positions, triangles }, uvs, vertexColours, faceMaterial, faceGroup, paint: colour ? { colour, codes } : null, nearest: 0 };
}

/** The parts a model has, in order. */
export function partsIn(faceGroup: ArrayLike<number>): number[] {
  const seen = new Set<number>();
  for (let f = 0; f < faceGroup.length; f++) seen.add(faceGroup[f]);
  return [...seen].sort((a, b) => a - b);
}

// ---------- which way a cut faces ----------

/** A cut's direction: across X, Y or Z (it slides along that axis only), or free (turned by three angles). */
export type CutDir = 'x' | 'y' | 'z' | 'free';
export const AXIS_OF: Record<'x' | 'y' | 'z', Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;
/** a whole number of hundredths of a degree, never -0 */
const tidy = (d: number) => { const r = Math.round(d * 100) / 100; return r === 0 ? 0 : r; };

/** The way a free cut faces, turned by `turn` (degrees round X, Y and Z, in that order of three.js's 'XYZ'): R ẑ. */
export function normalOfTurn(turn: ArrayLike<number>): Vec3 {
  const ax = rad(turn[0]), ay = rad(turn[1]);
  // Rz leaves ẑ as it is; Ry then Rx
  const n: Vec3 = [Math.sin(ay), -Math.sin(ax) * Math.cos(ay), Math.cos(ax) * Math.cos(ay)];
  return n.map((v) => (Math.abs(v) < 1e-12 ? 0 : v)) as Vec3;
}

/** Angles that turn ẑ onto `normal` (the turn round Z left 0, or `keepZ`). */
export function turnOfNormal(normal: ArrayLike<number>, keepZ = 0): Vec3 {
  const l = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const nx = normal[0] / l, ny = normal[1] / l, nz = normal[2] / l;
  const ay = Math.asin(Math.max(-1, Math.min(1, nx)));
  const ax = Math.abs(Math.cos(ay)) < 1e-9 ? 0 : Math.atan2(-ny, nz);
  return [tidy(deg(ax)), tidy(deg(ay)), tidy(keepZ)];
}

/** The axis a normal lies along (either way), or null. */
export function axisOf(normal: ArrayLike<number>, tolerance = 1e-4): 'x' | 'y' | 'z' | null {
  const l = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  for (const [k, a] of Object.entries(AXIS_OF) as ['x' | 'y' | 'z', Vec3][]) {
    if (Math.abs(Math.abs((normal[0] * a[0] + normal[1] * a[1] + normal[2] * a[2]) / l) - 1) < tolerance) return k;
  }
  return null;
}

/** An angle snapped to `step` degrees and kept in (-180, 180]. */
export function snapAngle(d: number, step = 5): number {
  let v = Math.round(d / step) * step;
  while (v > 180) v -= 360;
  while (v <= -180) v += 360;
  return tidy(v);
}
