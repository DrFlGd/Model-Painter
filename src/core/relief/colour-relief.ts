// Raised and sunk paint (A2, A3) and inlays (A5): each painted area given a
// height in mm (+ raised, − sunk, 0 flush) becomes real relief on the
// watertight model. The paint is first cut into triangles of one colour each
// (paint-tree's bakePaint), so every colour border is an edge of the mesh.
// Each class of height (a colour's height, a stamp layer's, a sticker
// border's patch) is a slab (slab.ts) over its triangles: raised ones from
// just under the surface up to their height, joined onto the model with
// manifold-3d; sunk ones from their depth up to just over the surface, taken
// out of it. So the walls stand along the surface's normal at the colour
// borders, and the result is a closed solid whatever the shapes. Every
// triangle of the result knows the triangle of the paint it was made from
// (manifold-3d's face IDs, finish.ts's Origins), so raised tops keep their
// colour, walls take the colour of the raised (or sunk) area, and UVs and
// materials come along (finish-map.ts). A flat class (a sticker patch laid
// flat) has its top, or its floor, on a plane square to the stamp instead.
// An inlay is the pocket of a sunk colour made as a part of its own, shrunk
// by the clearance on its sides and bottom so it drops in. Pure.

import type { Manifold as ManifoldT } from 'manifold-3d';
import type { IndexedMesh } from '../mesh.ts';
import { manifold, fromManifold } from '../solid.ts';
import { Origins } from '../finish.ts';
import { mapFinished, type FinishSource, type FinishedModel } from '../finish-map.ts';
import { slabMesh } from './slab.ts';
import { straightenBorders } from './borders.ts';

export type V3 = [number, number, number];

/** One kind of relief: a height (mm, + raised, − sunk) along the surface's normal, or to a plane square to `flat`. */
export interface ReliefClass {
  height: number;
  /** lay it flat: its top (raised) or floor (sunk) a plane square to this direction, `height` past the surface's furthest point */
  flat?: V3 | null;
  /** a sunk class whose pocket gets an inlay part */
  inlay?: boolean;
}

export interface ColourReliefInput {
  /** the paint as whole triangles: a closed mesh */
  mesh: IndexedMesh;
  /** each triangle's colour */
  colour: ArrayLike<number>;
  /** each triangle's class (index into `classes`), −1 flush */
  cls: ArrayLike<number>;
  classes: ReliefClass[];
  /** inlays: gap left on their sides and bottom, mm */
  clearance?: number;
  /** how far a slab reaches past the surface on its hidden side, so it never lies on it, mm */
  skin?: number;
}

export interface InlayPart { colour: number; mesh: IndexedMesh; volume: number }

export interface ColourReliefOutput {
  mesh: IndexedMesh;
  /** each triangle's triangle of the input (−1: none known) */
  source: Int32Array;
  /** each triangle's colour (−1: take the nearest) */
  colour: Int16Array;
  inlays: InlayPart[];
  notes: string[];
}

const SKIN = 0.05;

/** The heights made real on the solid. */
export async function raiseColours(input: ColourReliefInput): Promise<ColourReliefOutput> {
  const wasm = await manifold();
  const { Manifold } = wasm;
  const origins = new Origins(wasm);
  const P = input.mesh.positions, T = input.mesh.triangles, n = T.length / 3;
  const skin = input.skin ?? SKIN;
  const notes: string[] = [];
  const made: ManifoldT[] = [];
  const keep = <M extends ManifoldT | null>(x: M): M => { if (x) made.push(x); return x; };
  try {
    const base = keep(origins.solid(P, T, Int32Array.from({ length: n }, (_, i) => i)));
    if (!base) throw new Error('the model is not a closed solid: make it watertight first');
    // the triangles of each class
    const byClass = input.classes.map(() => [] as number[]);
    const contour: number[] = [];
    for (let f = 0; f < n; f++) {
      const c = input.cls[f];
      if (c < 0 || c >= input.classes.length || !input.classes[c].height) continue;
      byClass[c].push(f);
      if (!input.classes[c].flat) contour.push(f);
    }
    // one direction per vertex for every slab that follows the surface, so neighbouring slabs share their walls
    const off = contour.length ? mitreOffsets(input.mesh, contour) : new Float64Array(P.length);
    const raised: ManifoldT[] = [], pockets: ManifoldT[] = [];
    const inlayOf = new Map<number, ManifoldT[]>();
    for (let k = 0; k < input.classes.length; k++) {
      const faces = byClass[k];
      if (!faces.length) continue;
      const { height: h, flat } = input.classes[k];
      const up = h > 0;
      let lower: (v: number, o: number[]) => void, upper: (v: number, o: number[]) => void;
      let floor: ((v: number, o: number[]) => void) | null = null;
      if (flat) {
        const l = Math.hypot(flat[0], flat[1], flat[2]) || 1;
        const N = [flat[0] / l, flat[1] / l, flat[2] / l];
        let lo = Infinity, hi = -Infinity;
        for (const f of faces) for (let c = 0; c < 3; c++) {
          const v = T[f * 3 + c] * 3;
          const d = P[v] * N[0] + P[v + 1] * N[1] + P[v + 2] * N[2];
          if (d < lo) lo = d; if (d > hi) hi = d;
        }
        const plane = up ? hi + h : lo + h;
        const along = (v: number, o: number[], to: number | null, by: number) => {
          const d = P[v * 3] * N[0] + P[v * 3 + 1] * N[1] + P[v * 3 + 2] * N[2];
          const s = to === null ? by : to - d;
          o[0] = P[v * 3] + N[0] * s; o[1] = P[v * 3 + 1] + N[1] * s; o[2] = P[v * 3 + 2] + N[2] * s;
        };
        lower = up ? (v, o) => along(v, o, null, -skin) : (v, o) => along(v, o, plane, 0);
        upper = up ? (v, o) => along(v, o, plane, 0) : (v, o) => along(v, o, null, skin);
        if (!up) floor = lower;
      } else {
        const at = (v: number, o: number[], s: number) => { for (let d = 0; d < 3; d++) o[d] = P[v * 3 + d] + off[v * 3 + d] * s; };
        lower = up ? (v, o) => at(v, o, -skin) : (v, o) => at(v, o, h);
        upper = up ? (v, o) => at(v, o, h) : (v, o) => at(v, o, skin);
        if (!up) floor = lower;
      }
      const slab = slabMesh(input.mesh, faces, lower, upper);
      const tags = Int32Array.from(slab.face, (f) => f + (up ? n : 2 * n));
      const s = keep(origins.solid(slab.positions, slab.triangles, tags));
      if (!s) { notes.push(`a ${up ? 'raised' : 'sunk'} area of ${Math.abs(h)} mm couldn't be made into a solid and was left flat`); continue; }
      (up ? raised : pockets).push(s);
      if (!up && input.classes[k].inlay && floor) {
        // the inlay: the pocket up to the surface, shrunk by the clearance
        const flush = slabMesh(input.mesh, faces, floor, (v, o) => { o[0] = P[v * 3]; o[1] = P[v * 3 + 1]; o[2] = P[v * 3 + 2]; });
        const part = keep(origins.solid(flush.positions, flush.triangles, -1));
        if (!part) { notes.push('an inlay couldn\'t be made'); continue; }
        const shrunk = shrink(part, faces, input.mesh, input.clearance ?? 0.15, keep);
        const colour = mostCommon(faces, input.colour);
        if (!inlayOf.has(colour)) inlayOf.set(colour, []);
        inlayOf.get(colour)!.push(shrunk);
      }
    }
    let result = base;
    if (raised.length) result = keep(Manifold.union([base, ...raised]));
    if (pockets.length) {
      const cut = pockets.length === 1 ? pockets[0] : keep(Manifold.union(pockets));
      result = keep(result.subtract(cut));
    }
    if (result.isEmpty()) throw new Error('nothing was left of the model');
    const read = origins.read(result);
    const m = read.source.length;
    const source = new Int32Array(m), colour = new Int16Array(m);
    const inlayClass = new Uint8Array(input.classes.length);
    input.classes.forEach((c, i) => { inlayClass[i] = c.inlay && c.height < 0 ? 1 : 0; });
    for (let t = 0; t < m; t++) {
      const tag = read.source[t];
      if (tag < 0) { source[t] = -1; colour[t] = -1; continue; }
      const f = tag % n;
      source[t] = f;
      // a pocket under an inlay is the model's own colour: the inlay brings the paint
      colour[t] = tag >= 2 * n && inlayClass[input.cls[f]] ? 0 : input.colour[f];
    }
    const inlays: InlayPart[] = [];
    for (const [c, parts] of [...inlayOf].sort((a, b) => a[0] - b[0])) {
      const whole = parts.length === 1 ? parts[0] : keep(Manifold.union(parts));
      if (whole.isEmpty()) { notes.push(`the inlay of colour ${c + 1} is too thin for its clearance`); continue; }
      inlays.push({ colour: c, mesh: fromManifold(whole), volume: whole.volume() });
    }
    return { mesh: read.mesh, source, colour, inlays, notes };
  } finally {
    for (const x of made) x.delete();
  }
}

/** The most common colour of some triangles. */
function mostCommon(faces: number[], colour: ArrayLike<number>): number {
  const count = new Map<number, number>();
  let best = 0, most = -1;
  for (const f of faces) {
    const c = colour[f], k = (count.get(c) ?? 0) + 1;
    count.set(c, k);
    if (k > most) { most = k; best = c; }
  }
  return best;
}

/**
 * A part made smaller by `by` on its sides and bottom: where it and copies
 * of it moved that far along the surface (eight ways round) and out of it
 * all overlap.
 */
function shrink(part: ManifoldT, faces: number[], mesh: IndexedMesh, by: number, keep: <M extends ManifoldT | null>(x: M) => M): ManifoldT {
  if (!(by > 0)) return part;
  const P = mesh.positions, T = mesh.triangles;
  // the area's mean normal
  const N = [0, 0, 0];
  for (const f of faces) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    N[0] += uy * vz - uz * vy; N[1] += uz * vx - ux * vz; N[2] += ux * vy - uy * vx;
  }
  const l = Math.hypot(N[0], N[1], N[2]) || 1;
  const n: V3 = [N[0] / l, N[1] / l, N[2] / l];
  const a: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t1 = unit(cross(n, a)), t2 = cross(n, t1);
  const moves: V3[] = [[n[0] * by, n[1] * by, n[2] * by]];
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4, c = Math.cos(ang) * by, s = Math.sin(ang) * by;
    moves.push([t1[0] * c + t2[0] * s, t1[1] * c + t2[1] * s, t1[2] * c + t2[2] * s]);
  }
  let out = part;
  for (const d of moves) {
    const moved = keep(part.translate(d));
    out = keep(out.intersect(moved));
  }
  return out;
}

/**
 * How far and which way each vertex of `faces` moves for every unit of height,
 * so that every face moves its whole height along its own normal: at a crease
 * the vertex goes out along the mitre (meeting each plane's offset), wherever
 * the triangles round it are big or small. Each distinct plane round a vertex
 * counts once (a least-squares fit of o · n = 1, a little damped), and no
 * vertex moves more than 2.5 times the height.
 */
export function mitreOffsets(mesh: IndexedMesh, faces: number[]): Float64Array {
  const P = mesh.positions, T = mesh.triangles, nv = P.length / 3;
  const normals: number[][][] = Array.from({ length: nv }, () => []);
  for (const f of faces) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = cross(u, w), l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 1e-12)) continue;
    const un = [n[0] / l, n[1] / l, n[2] / l];
    for (let k = 0; k < 3; k++) {
      const list = normals[T[f * 3 + k]];
      if (!list.some((m) => m[0] * un[0] + m[1] * un[1] + m[2] * un[2] > 0.9995)) list.push(un);
    }
  }
  const out = new Float64Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    const list = normals[v];
    if (!list.length) continue;
    if (list.length === 1) { out.set(list[0], v * 3); continue; }
    // (Σ n nᵀ + λ I) o = Σ n
    const A = [0, 0, 0, 0, 0, 0, 0, 0, 0], b = [0, 0, 0];
    for (const n of list) for (let i = 0; i < 3; i++) { b[i] += n[i]; for (let j = 0; j < 3; j++) A[i * 3 + j] += n[i] * n[j]; }
    const lam = 1e-3 * list.length;
    A[0] += lam; A[4] += lam; A[8] += lam;
    const det = (M: number[]) => M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]);
    const D = det(A);
    const o = [0, 0, 0];
    for (let i = 0; i < 3; i++) { const M = A.slice(); for (let r = 0; r < 3; r++) M[r * 3 + i] = b[r]; o[i] = det(M) / D; }
    let len = Math.hypot(o[0], o[1], o[2]);
    if (!Number.isFinite(len) || len < 1e-9) { const m = [b[0], b[1], b[2]]; len = Math.hypot(m[0], m[1], m[2]) || 1; o[0] = m[0] / len; o[1] = m[1] / len; o[2] = m[2] / len; len = 1; }
    const k = len > 2.5 ? 2.5 / len : 1;
    out[v * 3] = o[0] * k; out[v * 3 + 1] = o[1] * k; out[v * 3 + 2] = o[2] * k;
  }
  return out;
}

const cross = (a: number[], b: number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** The model as the paint was cut into it, and what each of those triangles is (its model triangle, colour, class). */
export interface BakedRelief {
  mesh: IndexedMesh;
  /** the model's triangle each baked triangle lies in */
  source: ArrayLike<number>;
  colour: ArrayLike<number>;
  cls: ArrayLike<number>;
}

export interface ColourReliefModel { model: FinishedModel; inlays: InlayPart[]; notes: string[]; straightened: number }

/**
 * The relief made on a model (its UVs, colours, materials carried over from
 * `original`): the baked paint's borders straightened first (`straighten`
 * rounds), then the heights raised and sunk; the paint is whole triangles.
 */
export async function colourReliefModel(original: FinishSource, baked: BakedRelief, classes: ReliefClass[], opts: { clearance?: number; straighten?: number; progress?: (f: number, text: string) => void } = {}): Promise<ColourReliefModel> {
  opts.progress?.(0.05, 'Carrying the textures onto the paint');
  const lifted = mapFinished({ ...original, paint: null }, { mesh: baked.mesh, source: Int32Array.from(baked.source) });
  let mesh: IndexedMesh = { positions: Float32Array.from(baked.mesh.positions), triangles: lifted.mesh.triangles };
  let straightened = 0;
  if (opts.straighten && opts.straighten > 0) {
    opts.progress?.(0.15, 'Straightening the colour borders');
    const s = straightenBorders(mesh, baked.colour, { rounds: opts.straighten });
    mesh = s.mesh;
    straightened = s.moved;
  }
  opts.progress?.(0.25, 'Raising and sinking the colours');
  const r = await raiseColours({ mesh, colour: baked.colour, cls: baked.cls, classes, clearance: opts.clearance });
  opts.progress?.(0.8, 'Carrying the paint onto the relief');
  const model = mapFinished(
    { mesh, uvs: lifted.uvs, vertexColours: lifted.vertexColours, faceMaterial: lifted.faceMaterial, faceGroup: lifted.faceGroup, paint: { colour: Uint8Array.from(baked.colour), codes: new Map() } },
    { mesh: r.mesh, source: r.source },
  );
  if (model.paint) for (let t = 0; t < r.colour.length; t++) if (r.colour[t] >= 0) model.paint.colour[t] = r.colour[t];
  return { model, inlays: r.inlays, notes: r.notes, straightened };
}
