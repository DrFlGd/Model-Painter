// Finishing a model for printing, from Dark STL's finish.py and cut.py's
// make_solid: the model wrapped into one watertight solid with nothing left
// inside it. Game models are built from parts that overlap (an arm pushed into
// a sleeve, armour plates over a body, a head into a hood) and from open
// surfaces (capes, single-sided cloth); a slicer given them as they are prints
// walls where parts cross, or fails on the open edges. Here:
//
// 1. Each connected part is made solid: a closed one as it is, openings that
//    face down (the open bottoms of buildings and props, which games never
//    show) capped flat along their outline, other small openings (a neck, a
//    sleeve end) closed with a fan, an open surface (a cape) thickened into a
//    shell, and whatever is still broken rebuilt from voxels.
//    The parts are united, so where they cross only the outside stays, exactly
//    as it was. Pieces of one mesh are told apart by material too
//    (finishGroups), so a panel tangled with a body leaves the body as it is.
//    A building made of shells that only close up together (a dome, plates
//    and towers, each open along the ground) gets a floor where its walls
//    ring a space under its roof, and that space is filled; a piece stopping
//    just short of the ground is carried down to it (closeUnderside).
// 2. Hollows sealed inside the model (between a body and a closed coat over
//    it) are filled, so no inside surfaces are left.
// 3. Optionally, gaps narrower than a width are bridged (the slit between a
//    sleeve and the arm in it): the model as voxels, closed, and the bridges
//    kept under the real surface where there is no gap.
// 4. Optionally, loose bits smaller than a share of the model are removed.
// 5. Optionally, it is hollowed with walls of a thickness and drain holes
//    (hollow.ts); the inside surfaces are colour 1, like a base.
//
// Every triangle of the result says where it came from: the model's triangle
// it is a piece of (lying in its plane, or behind it on the back of a
// thickened cape), or none for a surface finishing made (a fan, a part
// rebuilt from voxels, a bridge), so paint and textures can follow it
// (finish-map.ts). Sizes in millimetres. Pure apart from manifold's
// WebAssembly.
//
// Steps 2 to 5 (and the base, and cutting the bottom flat) can also be made
// one at a time on the model made watertight, as it is painted and changed
// since (repairSolid): it is taken as the solid it is, not split into parts.
// Of closing open bottoms only the floor (closeUnderside) can: capping a
// part's own openings is done while that part is made solid, and a
// watertight model has no openings left.

import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { manifold } from './solid.ts';
import { weld, type IndexedMesh, type V3 } from './mesh.ts';
import { blobs, blur, dilateBall, erodeBall, fieldSdf, fillHoles, grid, stepCross, type Grid } from './voxels.ts';
import { hollowOf } from './hollow.ts';
import { TriangleIndex } from './bvh.ts';

export interface FinishSettings {
  /** open surfaces are thickened to this, mm */
  sheet: number;
  /** fill space sealed inside the model */
  fillHollows: boolean;
  /** cap openings that face down flat, at any size (the open bottoms of game buildings) */
  capBottoms: boolean;
  /** bridge gaps up to this wide, mm (0: off) */
  closeGaps: number;
  /** remove loose bits smaller than this % of the biggest piece's volume (0: keep all) */
  loose: number;
  /** cut this much off the bottom, so it stands on a flat face, mm (0: off) */
  flatten: number;
  /** a base for it to stand on */
  base: 'none' | 'round' | 'square';
  /** the base's thickness, mm */
  baseHeight: number;
  /** how far the base reaches past the model's foot, mm */
  baseMargin: number;
  /** hollow it with walls this thick, mm (0: solid) */
  hollow: number;
  /** drain holes in each hollow (0 to 2) */
  drainHoles: number;
  /** mm */
  drainDiameter: number;
}

export const FINISH_DEFAULTS: FinishSettings = { sheet: 1.2, fillHollows: true, capBottoms: true, closeGaps: 0, loose: 0, flatten: 0, base: 'none', baseHeight: 3, baseMargin: 3, hollow: 0, drainHoles: 1, drainDiameter: 3 };

/** `Finished.source` for a triangle of the base */
export const BASE = -2;
/** how far the model sinks into its base, so the bottom of it all joins on, mm */
const SINK = 0.5;

export interface Finished {
  mesh: IndexedMesh;
  /** for each triangle, the model's triangle it is a piece of (in its plane, or behind it on a thickened sheet), −1 for a surface finishing made, BASE for the base */
  source: Int32Array;
  notes: string[];
  /** mm³ */
  volume: number;
  /** separate solids in it */
  shells: number;
  hollows: number;
  gapVolume: number;
  looseRemoved: number;
}

export type Progress = (fraction: number, text: string) => void;

/** voxels for closing gaps: about 290 a side */
export const MAX_CELLS = 24_000_000;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Where the result's triangles came from: each solid made from the model's triangles is known by its manifold ID. */
export class Origins {
  /** faceID → the model's triangle (−1 for one finishing made) */
  private ids: number[] = [];
  private mine = new Set<number>();
  m: ManifoldToplevel;
  constructor(m: ManifoldToplevel) { this.m = m; }

  /**
   * A solid from triangles, each with the model's triangle it lies on (or −1);
   * null when it is not a clean closed surface. With `oneFace`, all its
   * triangles are one face (they come from none of the model's), so it can
   * be simplified across them.
   */
  solid(positions: ArrayLike<number>, triangles: ArrayLike<number>, source: ArrayLike<number> | number, oneFace = false): Manifold | null {
    const n = triangles.length / 3;
    const faceID = new Uint32Array(n);
    if (oneFace) { faceID.fill(this.ids.length); this.ids.push(typeof source === 'number' ? source : -1); }
    else for (let t = 0; t < n; t++) { faceID[t] = this.ids.length; this.ids.push(typeof source === 'number' ? source : source[t]); }
    // the solid's own ID marks its triangles in whatever is made from it (originalID() reads −1 for a mesh made here)
    const id = this.m.Manifold.reserveIDs(1);
    const mesh = new this.m.Mesh({
      numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from(triangles), faceID,
      runOriginalID: Uint32Array.of(id), runIndex: Uint32Array.of(0, n * 3),
    });
    let s: Manifold;
    try { s = new this.m.Manifold(mesh); } catch { return null; }
    if (s.status() !== 'NoError' || s.isEmpty() || s.volume() < 0) { s.delete(); return null; }
    this.mine.add(id);
    return s;
  }

  /** A surface made from voxels (a levelSet) as one face, simplified by up to `tolerance`; the one given is used up. */
  smooth(s: Manifold, tolerance: number): Manifold {
    const g = s.getMesh();
    s.delete();
    const one = this.solid(g.vertProperties.length === g.numVert * 3 ? g.vertProperties : positionsOf(g), g.triVerts, -1, true);
    if (!one) throw new Error('a surface made from voxels is not closed');
    const out = one.simplify(tolerance);
    one.delete();
    return out;
  }

  /** The mesh of a solid and, for each triangle, the model's triangle it lies on (or −1); `other` for a triangle of no solid made here (a cut face, a peg). */
  read(s: Manifold, other = -1): { mesh: IndexedMesh; source: Int32Array } {
    const g = s.getMesh();
    const nv = g.numVert, np = g.numProp, nt = g.triVerts.length / 3;
    const positions = new Float32Array(nv * 3);
    for (let v = 0; v < nv; v++) for (let d = 0; d < 3; d++) positions[v * 3 + d] = g.vertProperties[v * np + d];
    const source = new Int32Array(nt).fill(other);
    const runs = g.runOriginalID?.length ?? 0;
    for (let r = 0; r < runs; r++) {
      if (!this.mine.has(g.runOriginalID[r])) continue;
      for (let t = g.runIndex[r] / 3; t < g.runIndex[r + 1] / 3; t++) source[t] = this.ids[g.faceID[t]] ?? -1;
    }
    return { mesh: { positions, triangles: Uint32Array.from(g.triVerts) }, source };
  }
}

/** A manifold mesh's positions alone, when it carries more numbers per vertex. */
export function positionsOf(g: { numVert: number; numProp: number; vertProperties: Float32Array }): Float32Array {
  const out = new Float32Array(g.numVert * 3);
  for (let v = 0; v < g.numVert; v++) for (let d = 0; d < 3; d++) out[v * 3 + d] = g.vertProperties[v * g.numProp + d];
  return out;
}

// ---------------------------------------------------------------- surfaces

/** Union-find over `n` items. */
function finder(n: number) {
  const up = new Int32Array(n);
  for (let i = 0; i < n; i++) up[i] = i;
  const find = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  return { find, join: (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) up[x] = y; } };
}

/** The connected part each triangle belongs to, joined only through shared edges (surfaces that only touch at a corner stay apart). */
export function edgeParts(triangles: ArrayLike<number>): Int32Array {
  const n = triangles.length / 3;
  const u = finder(n);
  const first = new Map<number, number>();
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const a = triangles[f * 3 + k], b = triangles[f * 3 + ((k + 1) % 3)];
    const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    const g = first.get(key);
    if (g === undefined) first.set(key, f); else u.join(f, g);
  }
  const out = new Int32Array(n);
  for (let f = 0; f < n; f++) out[f] = u.find(f);
  return out;
}

/** The connected part (by shared corners) each triangle belongs to. */
function cornerParts(triangles: ArrayLike<number>, vertices: number): Int32Array {
  const u = finder(vertices);
  for (let f = 0; f < triangles.length / 3; f++) { u.join(triangles[f * 3], triangles[f * 3 + 1]); u.join(triangles[f * 3], triangles[f * 3 + 2]); }
  const out = new Int32Array(triangles.length / 3);
  for (let f = 0; f < out.length; f++) out[f] = u.find(triangles[f * 3]);
  return out;
}

export function signedVolume(P: ArrayLike<number>, T: ArrayLike<number>): number {
  let v = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

function area(P: ArrayLike<number>, T: ArrayLike<number>): number {
  let s = 0;
  for (let f = 0; f < T.length / 3; f++) s += triArea(P, T[f * 3], T[f * 3 + 1], T[f * 3 + 2]);
  return s;
}

function triArea(P: ArrayLike<number>, i: number, j: number, k: number): number {
  const ux = P[j * 3] - P[i * 3], uy = P[j * 3 + 1] - P[i * 3 + 1], uz = P[j * 3 + 2] - P[i * 3 + 2];
  const vx = P[k * 3] - P[i * 3], vy = P[k * 3 + 1] - P[i * 3 + 1], vz = P[k * 3 + 2] - P[i * 3 + 2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** A part as its own vertices: positions, triangles, and the model's triangle each came from. */
interface Part { P: number[]; T: number[]; src: number[] }

function partOf(P: ArrayLike<number>, T: ArrayLike<number>, faces: ArrayLike<number>, src: ArrayLike<number>): Part {
  const map = new Map<number, number>();
  const out: Part = { P: [], T: [], src: [] };
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      let w = map.get(v);
      if (w === undefined) { w = map.size; map.set(v, w); out.P.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); }
      out.T.push(w);
    }
    out.src.push(src[f]);
  }
  return out;
}

/** The parts of a list of triangles, apart where they only touch at corners. */
function partsOf(P: ArrayLike<number>, T: ArrayLike<number>, faces: number[], src: ArrayLike<number>): Part[] {
  const sub: number[] = [];
  for (const f of faces) sub.push(T[f * 3], T[f * 3 + 1], T[f * 3 + 2]);
  const labels = edgeParts(sub);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < faces.length; i++) { let g = groups.get(labels[i]); if (!g) groups.set(labels[i], (g = [])); g.push(faces[i]); }
  return [...groups.values()].map((g) => partOf(P, T, g, src));
}

/**
 * The parts of a list of triangles where solids that touch along an edge (two
 * boxes sharing an edge, a plate's side on a body's) are taken apart: at an
 * edge with more than two triangles, each triangle is paired with the next one
 * round the edge on the side its solid lies, as the solids' surfaces meet
 * there, and parts join only across those pairs.
 */
function pairedParts(P: ArrayLike<number>, T: ArrayLike<number>, faces: number[], src: ArrayLike<number>): Part[] {
  const u = finder(faces.length);
  // per edge (low vertex first): the triangles on it, as [triangle << 2 | corner opposite, forward]
  const at = new Map<number, number[]>();
  for (let i = 0; i < faces.length; i++) for (let k = 0; k < 3; k++) {
    const a = T[faces[i] * 3 + k], b = T[faces[i] * 3 + ((k + 1) % 3)];
    const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    let l = at.get(key);
    if (!l) at.set(key, (l = []));
    l.push(i * 4 + ((k + 2) % 3), a < b ? 1 : 0);
  }
  const id = (e: number) => e >> 2;
  for (const [key, l] of at) {
    const n = l.length / 2;
    if (n === 2) { if (l[1] !== l[3]) u.join(id(l[0]), id(l[2])); continue; }
    if (n < 2) continue;
    const a = Math.floor(key / 4294967296), b = key - a * 4294967296;
    const d = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
    const dl = Math.hypot(d[0], d[1], d[2]) || 1;
    for (let q = 0; q < 3; q++) d[q] /= dl;
    // a frame square to the edge
    const ref = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const dot = ref[0] * d[0] + ref[1] * d[1] + ref[2] * d[2];
    const e1 = [ref[0] - dot * d[0], ref[1] - dot * d[1], ref[2] - dot * d[2]];
    const l1 = Math.hypot(e1[0], e1[1], e1[2]);
    for (let q = 0; q < 3; q++) e1[q] /= l1;
    const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
    const round: { angle: number; i: number; forward: boolean }[] = [];
    for (let j = 0; j < n; j++) {
      const i = id(l[j * 2]), c = T[faces[i] * 3 + (l[j * 2] & 3)];
      const w = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
      round.push({ angle: Math.atan2(w[0] * e2[0] + w[1] * e2[1] + w[2] * e2[2], w[0] * e1[0] + w[1] * e1[1] + w[2] * e1[2]), i, forward: l[j * 2 + 1] === 1 });
    }
    round.sort((x, y) => x.angle - y.angle);
    // a triangle running b → a faces away from its solid turning forwards round the edge: the solid's other side
    // there is a triangle running a → b further on, the next one not taken by a solid nested between them
    // (matched like brackets, starting round the edge where none is open)
    let depth = 0, low = 0, start = 0;
    for (let j = 0; j < n; j++) { depth += round[j].forward ? -1 : 1; if (depth < low) { low = depth; start = j + 1; } }
    const open: number[] = [];
    for (let q = 0; q < n; q++) {
      const e = round[(start + q) % n];
      if (!e.forward) open.push(e.i);
      else if (open.length) u.join(open.pop()!, e.i);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < faces.length; i++) { const r = u.find(i); let g = groups.get(r); if (!g) groups.set(r, (g = [])); g.push(faces[i]); }
  return [...groups.values()].map((g) => partOf(P, T, g, src));
}

/** For each directed side (a → b) of the triangles: how often it occurs, and how often its reverse does. */
function sideCounts(T: number[]) {
  const n = T.length / 3;
  const key = (a: number, b: number) => a * 4294967296 + b;
  const count = new Map<number, number>();
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) { const h = key(T[f * 3 + k], T[f * 3 + ((k + 1) % 3)]); count.set(h, (count.get(h) ?? 0) + 1); }
  const same = new Int32Array(n * 3), reverse = new Int32Array(n * 3);
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k], b = T[f * 3 + ((k + 1) % 3)];
    same[f * 3 + k] = count.get(key(a, b)) ?? 0;
    reverse[f * 3 + k] = count.get(key(b, a)) ?? 0;
  }
  return { same, reverse };
}

/** The open edges walked into loops (each as its vertices), or null when a vertex starts two of them. */
function openLoops(T: number[], reverse: Int32Array): number[][] | null {
  const next = new Map<number, number>();
  for (let s = 0; s < reverse.length; s++) {
    if (reverse[s]) continue;
    const f = Math.floor(s / 3), k = s % 3;
    const a = T[f * 3 + k], b = T[f * 3 + ((k + 1) % 3)];
    if (next.has(a)) return null;
    next.set(a, b);
  }
  const loops: number[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let v: number | undefined = start;
    while (v !== undefined && !seen.has(v)) { seen.add(v); loop.push(v); v = next.get(v); }
    if (v !== start) return null;
    loops.push(loop);
  }
  return loops;
}

/** Each loop closed with a fan of triangles to a new vertex at its middle: the part with them, and their area. */
function fillLoops(p: Part, loops: number[][]): { part: Part; area: number } {
  const out: Part = { P: p.P.slice(), T: p.T.slice(), src: p.src.slice() };
  let total = 0;
  for (const loop of loops) {
    const c = [0, 0, 0];
    for (const v of loop) for (let d = 0; d < 3; d++) c[d] += p.P[v * 3 + d] / loop.length;
    const centre = out.P.length / 3;
    out.P.push(c[0], c[1], c[2]);
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      // the open side a → b belongs to a triangle already, so the new one runs b → a
      out.T.push(b, a, centre);
      out.src.push(-1);
      total += triArea(out.P, b, a, centre);
    }
  }
  return { part: out, area: total };
}

/** An open surface as a shell `t` thick: the surface, a copy moved inwards facing the other way, and a strip along the open edges. */
function thicken(p: Part, reverse: Int32Array, t: number): Part {
  const nv = p.P.length / 3, nf = p.T.length / 3;
  const N = new Float64Array(nv * 3);
  for (let f = 0; f < nf; f++) {
    const i = p.T[f * 3], j = p.T[f * 3 + 1], k = p.T[f * 3 + 2];
    const ux = p.P[j * 3] - p.P[i * 3], uy = p.P[j * 3 + 1] - p.P[i * 3 + 1], uz = p.P[j * 3 + 2] - p.P[i * 3 + 2];
    const vx = p.P[k * 3] - p.P[i * 3], vy = p.P[k * 3 + 1] - p.P[i * 3 + 1], vz = p.P[k * 3 + 2] - p.P[i * 3 + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    for (const v of [i, j, k]) { N[v * 3] += cx; N[v * 3 + 1] += cy; N[v * 3 + 2] += cz; }
  }
  const out: Part = { P: p.P.slice(), T: p.T.slice(), src: p.src.slice() };
  for (let v = 0; v < nv; v++) {
    const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
    out.P.push(p.P[v * 3] - (N[v * 3] / l) * t, p.P[v * 3 + 1] - (N[v * 3 + 1] / l) * t, p.P[v * 3 + 2] - (N[v * 3 + 2] / l) * t);
  }
  // the back is the front's triangle again (facing the other way), so it takes the front's paint
  for (let f = 0; f < nf; f++) { out.T.push(p.T[f * 3 + 2] + nv, p.T[f * 3 + 1] + nv, p.T[f * 3] + nv); out.src.push(p.src[f]); }
  for (let s = 0; s < reverse.length; s++) {
    if (reverse[s]) continue;
    const f = Math.floor(s / 3), k = s % 3;
    const a = p.T[f * 3 + k], b = p.T[f * 3 + ((k + 1) % 3)];
    out.T.push(b, a, a + nv, b, a + nv, b + nv);
    out.src.push(-1, -1);
  }
  return out;
}

/** A small, repeatable random number generator (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A broken part rebuilt from voxels: its surface marked in a grid, enclosed
 * space filled, and the surface of that taken again. Loses detail finer than
 * the grid, so it is only the last resort.
 */
function voxelSolid(o: Origins, p: Part, sheet: number): Manifold | null {
  const P = p.P, T = p.T;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < P.length / 3; v++) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[v * 3 + d]); hi[d] = Math.max(hi[d], P[v * 3 + d]); }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const h = Math.max(sheet / 2, span / 160, 1e-3);
  const pad = 3;
  const origin = lo.map((x) => x - pad * h);
  const shape = [0, 1, 2].map((d) => Math.ceil((hi[d] - lo[d]) / h) + 2 * pad + 1);
  const g = grid(shape[0], shape[1], shape[2]);
  const mark = (x: number, y: number, z: number) => {
    const i = Math.min(shape[0] - 1, Math.max(0, Math.round((x - origin[0]) / h)));
    const j = Math.min(shape[1] - 1, Math.max(0, Math.round((y - origin[1]) / h)));
    const k = Math.min(shape[2] - 1, Math.max(0, Math.round((z - origin[2]) / h)));
    g.data[(i * g.ny + j) * g.nz + k] = 1;
  };
  const rnd = random(0);
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ar = triArea(P, T[f * 3], T[f * 3 + 1], T[f * 3 + 2]);
    const longest = Math.max(Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]), Math.hypot(P[c] - P[b], P[c + 1] - P[b + 1], P[c + 2] - P[b + 2]), Math.hypot(P[a] - P[c], P[a + 1] - P[c + 1], P[a + 2] - P[c + 2]));
    // enough points to cover the triangle, and its length too when it is a sliver narrower than a cell
    const per = Math.min(200_000, Math.max(1, Math.ceil(Math.max((ar / (h * h)) * 4, (longest / h) * 2))));
    for (let s = 0; s < per; s++) {
      let r1 = rnd(), r2 = rnd();
      if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
      mark(P[a] + r1 * (P[b] - P[a]) + r2 * (P[c] - P[a]), P[a + 1] + r1 * (P[b + 1] - P[a + 1]) + r2 * (P[c + 1] - P[a + 1]), P[a + 2] + r1 * (P[b + 2] - P[a + 2]) + r2 * (P[c + 2] - P[a + 2]));
    }
  }
  for (let v = 0; v < P.length / 3; v++) mark(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
  const solidGrid = fillHoles(stepCross(g, Math.max(1, Math.round(sheet / 2 / h))));
  const field = blur(Float32Array.from(solidGrid.data), g.nx, g.ny, g.nz, 0.8);
  // here a cell's value sits at its corner (origin + i h), not its middle
  const sdf = fieldSdf(field, g.nx, g.ny, g.nz, origin.map((x) => x - h / 2), h);
  const end = origin.map((x, d) => x + (shape[d] - 1) * h);
  const s = o.m.Manifold.levelSet(sdf, { min: origin as [number, number, number], max: end as [number, number, number] }, h * 1.2);
  if (s.status() !== 'NoError' || s.isEmpty()) { s.delete(); return null; }
  // a tenth of a cell is far finer than the voxels' own detail, and takes most of their triangles away
  return o.smooth(s, h * 0.1);
}

type How = 'closed' | 'filled' | 'thickened';

/** The cap's side of an opening: its outline taken the other way round, as the cap's triangles run. */
function capNormal(P: ArrayLike<number>, loop: number[]): V3 {
  // Newell's method: twice the cap's area along each axis
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[(i + 1) % loop.length] * 3, b = loop[i] * 3; // reversed
    n[0] += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
    n[1] += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
    n[2] += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
  }
  return n;
}

/** cos of the steepest an opening's cap may lean and still face down (45°) */
const DOWN = Math.SQRT1_2;

/**
 * Whether an opening faces down (its cap, wound as the surface around it is,
 * points within 45° of straight down) and is a rim rather than the ragged
 * edge of a sheet: its outline keeps within a fifth of its size of one plane.
 */
export function facesDown(P: ArrayLike<number>, loop: number[]): boolean {
  if (loop.length < 3) return false;
  const n = capNormal(P, loop);
  const l = Math.hypot(n[0], n[1], n[2]);
  if (!(l > 0) || n[2] > -DOWN * l) return false;
  const c = [0, 0, 0];
  for (const v of loop) for (let d = 0; d < 3; d++) c[d] += P[v * 3 + d] / loop.length;
  const size = Math.sqrt(l / 2);
  let off = 0;
  for (const v of loop) off = Math.max(off, Math.abs(((P[v * 3] - c[0]) * n[0] + (P[v * 3 + 1] - c[1]) * n[1] + (P[v * 3 + 2] - c[2]) * n[2]) / l));
  return off <= 0.2 * size;
}

/**
 * A cap for an opening that follows its outline: the outline seen along the
 * cap's side, cut into triangles by clipping ears, so a flat ring gets a flat
 * cap with no point in the middle (a fan to the middle would leave spikes on a
 * big or uneven one). Its triangles as corners of the outline, running the way
 * the cap faces; null when the outline crosses itself seen that way.
 */
export function capTriangles(P: ArrayLike<number>, loop: number[]): number[] | null {
  const n = capNormal(P, loop);
  const l = Math.hypot(n[0], n[1], n[2]);
  if (!(l > 0) || loop.length > 20_000) return null;
  const w = [n[0] / l, n[1] / l, n[2] / l];
  const ref = Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = [ref[1] * w[2] - ref[2] * w[1], ref[2] * w[0] - ref[0] * w[2], ref[0] * w[1] - ref[1] * w[0]];
  const l1 = Math.hypot(e1[0], e1[1], e1[2]);
  for (let d = 0; d < 3; d++) e1[d] /= l1;
  const e2 = [w[1] * e1[2] - w[2] * e1[1], w[2] * e1[0] - w[0] * e1[2], w[0] * e1[1] - w[1] * e1[0]];
  // the cap's corners, counter-clockwise seen from the side it faces
  const ring = loop.slice().reverse();
  const x = ring.map((v) => P[v * 3] * e1[0] + P[v * 3 + 1] * e1[1] + P[v * 3 + 2] * e1[2]);
  const y = ring.map((v) => P[v * 3] * e2[0] + P[v * 3 + 1] * e2[1] + P[v * 3 + 2] * e2[2]);
  const cross = (a: number, b: number, c: number) => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
  const idx = ring.map((_v, i) => i);
  const out: number[] = [];
  let guard = idx.length * idx.length + 16;
  let i = 0;
  while (idx.length > 3) {
    if (guard-- <= 0) return null;
    const m = idx.length;
    const a = idx[(i + m - 1) % m], b = idx[i % m], c = idx[(i + 1) % m];
    let ear = cross(a, b, c) > 1e-12;
    if (ear) {
      for (const q of idx) {
        if (q === a || q === b || q === c) continue;
        // a corner of the outline inside (or on) the ear spoils it
        if (cross(a, b, q) >= 0 && cross(b, c, q) >= 0 && cross(c, a, q) >= 0) { ear = false; break; }
      }
    }
    if (ear) {
      out.push(ring[a], ring[b], ring[c]);
      idx.splice(i % m, 1);
      i = Math.max(0, (i % m) - 1);
      guard = idx.length * idx.length + 16;
    } else i = (i + 1) % m;
  }
  if (cross(idx[0], idx[1], idx[2]) <= 0) return null;
  out.push(ring[idx[0]], ring[idx[1]], ring[idx[2]]);
  return out;
}

/** The part with the openings that face down capped flat, how many were, and the caps' area. */
function capBottoms(p: Part, loops: number[][]): { part: Part; capped: number; area: number } {
  const down = loops.filter((l) => facesDown(p.P, l));
  if (!down.length) return { part: p, capped: 0, area: 0 };
  const out: Part = { P: p.P.slice(), T: p.T.slice(), src: p.src.slice() };
  for (const loop of down) {
    const tris = capTriangles(p.P, loop);
    if (tris) {
      for (let t = 0; t < tris.length; t += 3) { out.T.push(tris[t], tris[t + 1], tris[t + 2]); out.src.push(-1); }
      continue;
    }
    // an outline that crosses itself seen from below: a fan to its middle, as other openings get
    const c = [0, 0, 0];
    for (const v of loop) for (let d = 0; d < 3; d++) c[d] += p.P[v * 3 + d] / loop.length;
    const centre = out.P.length / 3;
    out.P.push(c[0], c[1], c[2]);
    for (let i = 0; i < loop.length; i++) { out.T.push(loop[(i + 1) % loop.length], loop[i], centre); out.src.push(-1); }
  }
  let added = 0;
  for (let t = p.T.length; t < out.T.length; t += 3) added += triArea(out.P, out.T[t], out.T[t + 1], out.T[t + 2]);
  return { part: out, capped: down.length, area: added };
}

/** One connected part as a solid, and how; null when it is not a clean surface (left to the voxels). */
function partSolid(o: Origins, p: Part, sheet: number, capDown = false): { how: How; solid: Manifold; capped: number } | null {
  let { same, reverse } = sideCounts(p.T);
  for (let s = 0; s < same.length; s++) if (same[s] !== 1 || reverse[s] > 1) return null;
  let open = false;
  for (let s = 0; s < reverse.length; s++) if (!reverse[s]) { open = true; break; }
  if (!open) {
    let T = p.T;
    if (signedVolume(p.P, T) < 0) T = flip(T);
    const solid = o.solid(p.P, T, p.src);
    return solid ? { how: 'closed', solid, capped: 0 } : null;
  }
  let loops = openLoops(p.T, reverse);
  let capped = 0;
  if (loops && capDown) {
    const c = capBottoms(p, loops);
    // a cap that shuts in next to nothing is on a flat sheet lying face up (a cloth on a table), not a rim
    // (any other openings closed for the measure, so the volume means something)
    const rest = c.capped ? loops.filter((l) => !facesDown(p.P, l)) : [];
    const shut = c.capped ? (rest.length ? fillLoops(c.part, rest).part : c.part) : c.part;
    if (c.capped && Math.abs(signedVolume(shut.P, shut.T)) > c.area * sheet * 0.5) {
      ({ same, reverse } = sideCounts(c.part.T));
      let clean = true;
      for (let s = 0; s < same.length; s++) if (same[s] !== 1 || reverse[s] > 1) { clean = false; break; }
      if (clean) {
        p = c.part;
        capped = c.capped;
        loops = openLoops(p.T, reverse);
        if (loops && !loops.length) {
          const vol = signedVolume(p.P, p.T);
          const solid = o.solid(p.P, vol < 0 ? flip(p.T) : p.T, p.src);
          if (solid) return { how: 'closed', solid, capped };
        }
      } else ({ same, reverse } = sideCounts(p.T));
    }
  }
  const whole = area(p.P, p.T);
  if (loops) {
    const { part: q, area: fillArea } = fillLoops(p, loops);
    const vol = signedVolume(q.P, q.T);
    // small openings are closed; a big one means an open surface (a cape), thickened instead
    if (fillArea < 0.3 * whole && Math.abs(vol) > fillArea * sheet * 0.5) {
      const solid = o.solid(q.P, vol < 0 ? flip(q.T) : q.T, q.src);
      if (solid) return { how: 'filled', solid, capped };
    }
  }
  const t = thicken(p, reverse, sheet);
  const solid = o.solid(t.P, t.T, t.src);
  return solid ? { how: 'thickened', solid, capped } : null;
}

const flip = (T: number[]) => { const out = T.slice(); for (let f = 0; f < out.length; f += 3) { const x = out[f]; out[f] = out[f + 2]; out[f + 2] = x; } return out; };

/**
 * The model as one closed solid (manifold), in millimetres. `groups` (a
 * number per triangle, the model's sub-mesh or material) splits a part whose
 * pieces only touch at a few welded points, so each can stay as it is.
 */
async function makeSolid(o: Origins, mesh: IndexedMesh, groups: ArrayLike<number> | null, sheet: number, capDown: boolean, progress?: Progress): Promise<{ solid: Manifold; notes: string[]; parts: number }> {
  if (!mesh.triangles.length) throw new Error('There is nothing to finish: the model has no triangles.');
  const { mesh: w, kept } = weld(mesh, 1e-4);
  const P = w.positions, T0 = w.triangles;
  // the same triangle twice (two-sided cloth is often one side and its mirror) is kept once
  const seen = new Set<string>();
  const faces: number[] = [];
  for (let f = 0; f < T0.length / 3; f++) {
    const k = [T0[f * 3], T0[f * 3 + 1], T0[f * 3 + 2]].sort((a, b) => a - b).join(',');
    if (seen.has(k)) continue;
    seen.add(k);
    faces.push(f);
  }
  const src = Int32Array.from(kept); // welded triangle → the model's
  const sub: number[] = [];
  for (const f of faces) sub.push(T0[f * 3], T0[f * 3 + 1], T0[f * 3 + 2]);
  const labels = edgeParts(sub);
  const byPart = new Map<number, number[]>();
  for (let i = 0; i < faces.length; i++) { let g = byPart.get(labels[i]); if (!g) byPart.set(labels[i], (g = [])); g.push(faces[i]); }
  const solids: Manifold[] = [];
  const count = { closed: 0, filled: 0, thickened: 0, rebuilt: 0, dropped: 0, capped: 0, cappedParts: 0 };
  const parts = [...byPart.values()];
  for (let pi = 0; pi < parts.length; pi++) {
    if (progress && pi % 16 === 0) progress(pi / parts.length, `Making the model solid: part ${pi + 1} of ${parts.length}`);
    const sel = parts[pi];
    const made: { how: How | 'rebuilt'; solid: Manifold; capped?: number }[] = [];
    const first = partSolid(o, partOf(P, T0, sel, src), sheet, capDown);
    if (first) made.push(first);
    else {
      const kinds = groups ? new Set(sel.map((f) => groups[src[f]])) : new Set([0]);
      if (kinds.size > 1) {
        // sub-meshes that only touch at a few welded points (an armour plate resting on a body) make one
        // tangled part; each on its own is often clean, and keeps its detail
        for (const k of kinds) {
          for (const q of partsOf(P, T0, sel.filter((f) => groups![src[f]] === k), src)) {
            const r = partSolid(o, q, sheet, capDown);
            if (r) { made.push(r); continue; }
            const v = voxelSolid(o, q, sheet);
            if (v) made.push({ how: 'rebuilt', solid: v }); else count.dropped++;
          }
        }
      }
      if (!made.length) {
        // pieces that meet only along tangled edges (boxes sharing an edge, a side there twice): each on its
        // own may be a clean solid
        const split = pairedParts(P, T0, sel, src);
        if (split.length > 1) {
          const tries = split.map((q) => partSolid(o, q, sheet, capDown));
          if (tries.every((r) => r && r.how !== 'thickened')) for (const r of tries) made.push(r!);
          else for (const r of tries) r?.solid.delete();
        }
      }
      if (!made.length) {
        const v = voxelSolid(o, partOf(P, T0, sel, src), sheet);
        if (v) made.push({ how: 'rebuilt', solid: v }); else count.dropped++;
      }
    }
    for (const m of made) {
      count[m.how]++;
      if (m.capped) { count.capped += m.capped; count.cappedParts++; }
      solids.push(m.solid);
    }
    if (pi % 16 === 15) await idle();
  }
  if (!solids.length) throw new Error("None of the model's parts could be made solid.");
  progress?.(0.95, 'Joining the parts into one solid');
  const solid = solids.length > 1 ? o.m.Manifold.union(solids) : solids[0];
  if (solids.length > 1) for (const s of solids) s.delete();
  const notes: string[] = [];
  if (count.capped) notes.push(`${plural(count.capped, 'opening')} facing down closed flat${count.cappedParts > 1 ? ` on ${plural(count.cappedParts, 'part')}` : ''}.`);
  if (count.filled) notes.push(`${plural(count.filled, 'part')} had openings, closed flat.`);
  if (count.thickened) notes.push(`${plural(count.thickened, 'open surface')} thickened to ${sheet} mm.`);
  if (count.rebuilt) notes.push(`${plural(count.rebuilt, 'broken part')} rebuilt from voxels, with less detail.`);
  if (count.dropped) notes.push(`${plural(count.dropped, 'part')} couldn't be made solid and ${count.dropped === 1 ? 'was' : 'were'} left out.`);
  return { solid, notes, parts: solids.length };
}

const idle = () => new Promise((r) => setTimeout(r, 0));

/** A shell with less volume than this (mm³: a cube 0.2 mm across) is a sliver, not something to print. */
const SPECK = 0.01;

/** The solid with every hollow sealed inside it filled: the solid, how many, and their volume. */
function fillHollows(o: Origins, s: Manifold): { solid: Manifold; hollows: number; volume: number } {
  const { mesh, source } = o.read(s);
  const labels = cornerParts(mesh.triangles, mesh.positions.length / 3);
  const shells = new Map<number, number[]>();
  for (let f = 0; f < labels.length; f++) { let g = shells.get(labels[f]); if (!g) shells.set(labels[f], (g = [])); g.push(f); }
  let inner = 0;
  const outer: Manifold[] = [];
  for (const faces of shells.values()) {
    const p = partOf(mesh.positions, mesh.triangles, faces, source);
    // a hollow inside the solid is bounded by a surface facing inwards: its volume is negative
    if (signedVolume(p.P, p.T) < 0) { inner++; continue; }
    const m = o.solid(p.P, p.T, p.src);
    if (m) outer.push(m);
  }
  if (!inner || !outer.length) { for (const m of outer) m.delete(); return { solid: s, hollows: 0, volume: 0 }; }
  const filled = outer.length > 1 ? o.m.Manifold.union(outer) : outer[0];
  if (outer.length > 1) for (const m of outer) m.delete();
  const volume = Math.max(0, filled.volume() - s.volume());
  s.delete();
  return { solid: filled, hollows: inner, volume };
}

/** The cell size gaps up to `gap` mm are closed on for a model `span` mm big, or null when it is too big for gaps that narrow. */
export function gapCell(span: number[], gap: number): number | null {
  const sp = span.map((x) => Math.max(x, 1e-6));
  let h = gap / 4;
  if (sp.reduce((a, x) => a * (x / h + 1), 1) > MAX_CELLS) h = Math.cbrt((sp[0] * sp[1] * sp[2]) / MAX_CELLS);
  return h <= gap / 2 ? h : null;
}

/** The narrowest gaps that can be closed on a model `span` mm big, in mm. */
export function narrowestGap(span: number[]): number {
  const sp = span.map((x) => Math.max(x, 1e-6));
  return Math.ceil(2 * Math.cbrt((sp[0] * sp[1] * sp[2]) / MAX_CELLS) * 10) / 10;
}

/** The solid as cells of size `h`: a cell is set where its middle is inside (each layer the solid's cross-section through the cells' middles). */
function occupancy(s: Manifold, h: number, pad: number): { g: Grid; origin: number[] } {
  const bb = s.boundingBox();
  const lo = [...bb.min], hi = [...bb.max];
  const origin = lo.map((x) => x - pad * h);
  const shape = [0, 1, 2].map((d) => Math.ceil((hi[d] - lo[d]) / h) + 2 * pad + 1);
  const g = grid(shape[0], shape[1], shape[2]);
  occupy(s, g, origin, h);
  return { g, origin };
}

/** Sets the cells of `g` (size `h`, its corner at `origin`) whose middles are inside the solid. */
function occupy(s: Manifold, g: Grid, origin: number[], h: number): void {
  const bb = s.boundingBox();
  const lo = [...bb.min], hi = [...bb.max];
  const xs: number[] = [];
  for (let k = 0; k < g.nz; k++) {
    const z = origin[2] + (k + 0.5) * h;
    if (z <= lo[2] || z >= hi[2]) continue;
    const cs = s.slice(z);
    const polys = cs.toPolygons();
    cs.delete();
    for (let j = 0; j < g.ny; j++) {
      const y = origin[1] + (j + 0.5) * h;
      xs.length = 0;
      for (const poly of polys) {
        for (let e = 0; e < poly.length; e++) {
          const [x0, y0] = poly[e], [x1, y1] = poly[(e + 1) % poly.length];
          if ((y0 > y) !== (y1 > y)) xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      // even-odd across all the outlines: holes stay holes
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const i0 = Math.max(0, Math.ceil((xs[q] - origin[0]) / h - 0.5));
        const i1 = Math.min(g.nx - 1, Math.floor((xs[q + 1] - origin[0]) / h - 0.5));
        for (let i = i0; i <= i1; i++) g.data[(i * g.ny + j) * g.nz + k] = 1;
      }
    }
  }
}

/**
 * The solid with gaps up to `gap` mm wide bridged: the solid, the volume
 * added, and a note when it could not be done. `keepOut`: space never
 * bridged into (hollows sealed inside the solid that are to stay hollow).
 */
async function closeGaps(o: Origins, s: Manifold, gap: number, progress?: Progress, keepOut: Manifold | null = null): Promise<{ solid: Manifold; volume: number; note: string | null }> {
  const bb = s.boundingBox();
  const span = [0, 1, 2].map((d) => bb.max[d] - bb.min[d]);
  const h = gapCell(span, gap);
  if (h === null) {
    return { solid: s, volume: 0, note: `Gaps weren't closed: the model is too big (${Math.round(Math.max(...span))} mm) to find gaps ${gap} mm wide. Gaps from ${narrowestGap(span)} mm can be closed on it.` };
  }
  const r = Math.max(1, Math.ceil(gap / 2 / h));
  progress?.(0.1, 'Wrapping the model in voxels');
  await idle();
  const { g, origin } = occupancy(s, h, r + 4);
  progress?.(0.3, 'Finding the gaps');
  await idle();
  const closed = fillHoles(erodeBall(dilateBall(g, r), r));
  let away: Grid | null = null;
  if (keepOut) { away = grid(g.nx, g.ny, g.nz); occupy(keepOut, away, origin, h); }
  const gaps = grid(g.nx, g.ny, g.nz);
  let any = false;
  for (let c = 0; c < g.data.length; c++) if (closed.data[c] && !g.data[c] && !away?.data[c]) { gaps.data[c] = 1; any = true; }
  if (!any) return { solid: s, volume: 0, note: null };
  // the bridges: the gaps grown into the model on either side, so they are thick enough to hold on, but kept
  // two cells under the outside the closing makes, so they only show in a gap
  const grown = stepCross(gaps, 3), inner = stepCross(closed, 2, true);
  const bridge = grid(g.nx, g.ny, g.nz);
  for (let c = 0; c < g.data.length; c++) bridge.data[c] = grown.data[c] && inner.data[c] && !away?.data[c] ? 1 : 0;
  const found = blobs(bridge);
  const made: Manifold[] = [];
  for (let n = 0; n < found.length; n++) {
    if (progress && n % 8 === 0) { progress(0.45 + (0.4 * n) / found.length, `Bridging the gaps: ${n + 1} of ${found.length}`); await idle(); }
    const b = found[n];
    const lo = b.lo.map((x) => Math.max(0, x - 2)), hi = b.hi.map((x, d) => Math.min(x + 3, [g.nx, g.ny, g.nz][d]));
    const sx = hi[0] - lo[0], sy = hi[1] - lo[1], sz = hi[2] - lo[2];
    const local = new Float32Array(sx * sy * sz);
    for (const c of b.cells) {
      const k = c % g.nz, j = ((c - k) / g.nz) % g.ny, i = Math.floor(c / (g.ny * g.nz));
      local[((i - lo[0]) * sy + (j - lo[1])) * sz + (k - lo[2])] = 1;
    }
    const field = blur(local, sx, sy, sz, 0.7);
    const at = lo.map((x, d) => origin[d] + x * h);
    const blob = o.m.Manifold.levelSet(fieldSdf(field, sx, sy, sz, at, h),
      { min: at.map((x) => x - h) as [number, number, number], max: at.map((x, d) => x + ([sx, sy, sz][d] + 1) * h) as [number, number, number] }, h);
    // only bridges that hold on to the model (a stray speck of the grid isn't one)
    let keep = false;
    if (blob.status() === 'NoError' && !blob.isEmpty()) {
      const meet = o.m.Manifold.intersection(blob, s);
      keep = meet.volume() > 0;
      meet.delete();
    }
    if (keep) made.push(o.smooth(blob, h * 0.1)); else blob.delete();
  }
  if (!made.length) return { solid: s, volume: 0, note: null };
  progress?.(0.88, 'Joining the bridges to the model');
  const out = o.m.Manifold.union([s, ...made]);
  const volume = Math.max(0, out.volume() - s.volume());
  for (const m of made) m.delete();
  s.delete();
  return { solid: out, volume, note: null };
}

/** The solid without separate bits smaller than `percent` of the biggest: the solid and how many went. */
function removeLoose(o: Origins, s: Manifold, percent: number): { solid: Manifold; removed: number } {
  const parts = s.decompose();
  if (parts.length < 2 || percent <= 0) { for (const p of parts) p.delete(); return { solid: s, removed: 0 }; }
  const vols = parts.map((p) => p.volume());
  const least = (Math.max(...vols) * percent) / 100;
  const kept = parts.filter((_, i) => vols[i] >= least);
  if (kept.length === parts.length) { for (const p of parts) p.delete(); return { solid: s, removed: 0 }; }
  const out = kept.length > 1 ? o.m.Manifold.compose(kept) : kept[0];
  for (const p of parts) if (p !== out) p.delete();
  s.delete();
  return { solid: out, removed: parts.length - kept.length };
}

/** Twice a 2D outline's area, positive when it runs counter-clockwise. */
function area2(poly: readonly (readonly number[])[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] - poly[i][0]) * (poly[j][1] + poly[i][1]);
  return a;
}

/** Whether a point is inside outlines (even-odd, so holes count out). */
function insideOutlines(polys: readonly (readonly (readonly number[])[])[], x: number, y: number): boolean {
  let inside = false;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * The space under a roof filled, in steps: columns `cell` wide from the bottom
 * up to just under the first surface above them, grouped into up to 40 heights.
 * Filling hollows only fills a space sealed all round; a building's pieces
 * often leave a slit somewhere (a pillar standing a step off its wall), and
 * its inside would print as a thin shell needing supports no one can reach.
 * The steps stay inside: each column stops below the surface it looks up at.
 */
function underRoof(o: Origins, index: TriangleIndex, polys: readonly (readonly (readonly number[])[])[], b: { min: readonly number[]; max: readonly number[] }, zs: number, z0: number, sheet: number, cell: number): Manifold[] {
  const nx = Math.max(1, Math.ceil((b.max[0] - b.min[0]) / cell)), ny = Math.max(1, Math.ceil((b.max[1] - b.min[1]) / cell));
  if ((nx + 1) * (ny + 1) > 250_000) return [];
  // the height of the surface above each grid corner inside the space (NaN: outside it, or nothing above)
  const H = new Float64Array((nx + 1) * (ny + 1)).fill(NaN);
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const x = b.min[0] + i * cell, y = b.min[1] + j * cell;
    if (!insideOutlines(polys, x, y)) continue;
    const hit = index.raycast(x, y, zs, 0, 0, 1);
    if (hit) H[i * (ny + 1) + j] = zs + hit.t;
  }
  const tops: { i: number; j: number; top: number }[] = [];
  let high = zs;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const top = Math.min(H[i * (ny + 1) + j], H[(i + 1) * (ny + 1) + j], H[i * (ny + 1) + j + 1], H[(i + 1) * (ny + 1) + j + 1]) - sheet / 4;
    if (!(top > zs)) continue; // NaN too
    tops.push({ i, j, top });
    high = Math.max(high, top);
  }
  if (!tops.length) return [];
  const dz = Math.max(cell, (high - zs) / 40);
  const steps = new Map<number, number[][][]>();
  for (const { i, j, top } of tops) {
    const k = Math.floor((top - zs) / dz);
    if (k < 1) continue;
    const x = b.min[0] + i * cell, y = b.min[1] + j * cell;
    let l = steps.get(k);
    if (!l) steps.set(k, (l = []));
    l.push([[x, y], [x + cell, y], [x + cell, y + cell], [x, y + cell]]);
  }
  const out: Manifold[] = [];
  for (const [k, squares] of steps) {
    const cs = new o.m.CrossSection(squares as [number, number][][], 'NonZero');
    out.push(cs.extrude(zs + k * dz - z0).translate([0, 0, z0]));
    cs.delete();
  }
  return out;
}

/**
 * The open underside of a model standing on the plate closed with a floor.
 * Game buildings are often shells that stop at the ground: a dome, plates and
 * towers, each open along the ground and up its sides where it tucks under the
 * next one, so no one part has an opening to cap. Together they ring the
 * inside, though: the solid is cut across just above its lowest point, and each
 * space its walls ring there that the model roofs over (the inside of a
 * building, not the hole of a ring lying flat or the inside of a cup) gets a
 * slab from the bottom up to the cut. That seals the space inside, which
 * filling hollows then fills. Slits narrower than a sheet between the walls'
 * feet are bridged. A piece that stops just short of the ground (a pillar
 * hovering a step above it) is carried down to it the same way, so it does not
 * print in the air. The solid (the one given is used up), how many spaces were
 * closed, the floor's area, and how many pieces were carried down.
 */
function closeUnderside(o: Origins, s: Manifold, sheet: number, fill: boolean): { solid: Manifold; closed: number; area: number; lowered: number } {
  const none = { solid: s, closed: 0, area: 0, lowered: 0 };
  const bb = s.boundingBox();
  const z0 = bb.min[2], tall = bb.max[2] - z0;
  if (!(tall > 0)) return none;
  const lift = Math.min(tall * 0.25, Math.max(sheet, tall * 0.02));
  const zs = z0 + lift;
  const r = sheet / 2;
  const cut = s.slice(zs);
  if (cut.isEmpty()) { cut.delete(); return none; }
  const grown = cut.offset(r, 'Round');
  const walls = grown.offset(-r, 'Round');
  grown.delete();
  const outer = walls.toPolygons().filter((p) => area2(p) > 0);
  const footprint = new o.m.CrossSection(outer, 'NonZero');
  const between = footprint.subtract(walls);
  walls.delete();
  const spaces = between.decompose();
  between.delete();
  const { mesh } = o.read(s);
  const P = mesh.positions;
  const parts: CrossSection[] = [];
  let index: TriangleIndex | null = null;
  let closed = 0, area = 0, lowered = 0;
  const fillers: Manifold[] = [];
  const cell = Math.max(sheet, Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]) / 150);
  for (const sp of spaces) {
    const a = sp.area();
    if (a < sheet * sheet) { sp.delete(); continue; }
    const polys = sp.toPolygons();
    const b = sp.bounds();
    // points across it, each looking straight up for the model above
    let tried = 0, covered = 0;
    const n = 8;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = b.min[0] + ((i + 0.5) / n) * (b.max[0] - b.min[0]), y = b.min[1] + ((j + 0.5) / n) * (b.max[1] - b.min[1]);
      if (!insideOutlines(polys, x, y)) continue;
      tried++;
      index ??= new TriangleIndex(mesh);
      if (index.raycast(x, y, zs, 0, 0, 1)) covered++;
    }
    if (tried && covered >= 0.8 * tried) {
      // reaching into the walls round it
      parts.push(sp.offset(r, 'Round'));
      closed++;
      area += a;
      if (fill) fillers.push(...underRoof(o, index!, polys, b, zs, z0, sheet, cell));
    }
    sp.delete();
  }
  // the pieces the cut crosses that do not reach down to the bottom
  const islands = cut.decompose();
  cut.delete();
  const low: number[] = [];
  for (let v = 0; v < P.length / 3; v++) if (P[v * 3 + 2] < zs) low.push(v);
  for (const isl of islands) {
    const polys = isl.toPolygons();
    const ib = isl.bounds();
    let bottom = zs;
    for (const v of low) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      if (z < bottom && x >= ib.min[0] && x <= ib.max[0] && y >= ib.min[1] && y <= ib.max[1] && insideOutlines(polys, x, y)) bottom = z;
    }
    if (bottom > z0 + lift * 0.2) { parts.push(isl); lowered++; } else isl.delete();
  }
  if (!parts.length) { footprint.delete(); return none; }
  const joined = o.m.CrossSection.union(parts);
  for (const c of parts) c.delete();
  // never past the walls' outside
  const floor = joined.intersect(footprint);
  joined.delete(); footprint.delete();
  const slab = floor.extrude(lift + sheet * 0.1).translate([0, 0, z0]);
  floor.delete();
  const out = o.m.Manifold.union([s, slab, ...fillers]);
  s.delete(); slab.delete();
  for (const f of fillers) f.delete();
  return { solid: out, closed, area, lowered };
}

/**
 * A base under the solid: round or square, round its feet (what of it is in
 * the lowest tenth of its height, seen from above) with the margin, the model
 * sunk SINK into it so what nearly touches the plate joins on too.
 */
function addBase(o: Origins, s: Manifold, settings: FinishSettings): { solid: Manifold; note: string } {
  const bb = s.boundingBox();
  const z0 = bb.min[2];
  const low = s.trimByPlane([0, 0, -1], -(z0 + Math.max(0.5, (bb.max[2] - z0) * 0.1)));
  const shadow = low.project();
  const pts: number[][] = shadow.toPolygons().flat();
  shadow.delete(); low.delete();
  if (!pts.length) pts.push([bb.min[0], bb.min[1]], [bb.max[0], bb.max[1]]);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const margin = Math.max(0, settings.baseMargin), height = Math.max(0.4, settings.baseHeight);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let shape: Manifold, note: string;
  if (settings.base === 'round') {
    let r = 0;
    for (const [x, y] of pts) r = Math.max(r, Math.hypot(x - cx, y - cy));
    r += margin;
    const segments = Math.max(48, Math.min(256, Math.round((2 * Math.PI * r) / 0.6)));
    shape = o.m.Manifold.cylinder(height + SINK, r, r, segments).translate([cx, cy, z0 - height]);
    note = `A round base ${(2 * r).toFixed(1)} mm across and ${height} mm thick added under it.`;
  } else {
    const w = x1 - x0 + 2 * margin, d = y1 - y0 + 2 * margin;
    shape = o.m.Manifold.cube([w, d, height + SINK]).translate([x0 - margin, y0 - margin, z0 - height]);
    note = `A square base ${w.toFixed(1)} × ${d.toFixed(1)} mm and ${height} mm thick added under it.`;
  }
  // the base's own triangles say they are the base
  const g = shape.getMesh();
  shape.delete();
  const base = o.solid(g.numProp === 3 ? g.vertProperties : positionsOf(g), g.triVerts, BASE);
  if (!base) return { solid: s, note: "The base couldn't be made." };
  const out = o.m.Manifold.union(s, base);
  s.delete(); base.delete();
  return { solid: out, note };
}

/** The solid hollowed (hollow.ts), the hollow's surface and the drain holes made BASE so they take colour 1; the one given is used up. */
function hollowOut(o: Origins, solid: Manifold, s: FinishSettings, notes: string[]): Manifold {
  const before = solid.volume();
  const h = hollowOf(o.m, solid, { wall: s.hollow, holes: s.drainHoles, holeDiameter: s.drainDiameter });
  notes.push(...h.notes);
  if (!h.cavity) { for (const x of h.holes) x.delete(); return solid; }
  const own = (x: Manifold): Manifold | null => {
    const g = x.getMesh();
    x.delete();
    return o.solid(g.vertProperties.length === g.numVert * 3 ? g.vertProperties : positionsOf(g), g.triVerts, BASE, true);
  };
  const away = [h.cavity, ...h.holes].map(own).filter((x): x is Manifold => !!x);
  if (!away.length) return solid;
  const all = away.length > 1 ? o.m.Manifold.union(away) : away[0];
  const out = solid.subtract(all);
  if (away.length > 1) for (const x of away) x.delete();
  all.delete();
  if (out.isEmpty() || out.status() !== 'NoError') { out.delete(); notes.push('Hollowing failed: it is left solid.'); return solid; }
  solid.delete();
  const saved = before - out.volume();
  notes.push(`Hollowed with ${s.hollow} mm walls (${plural(h.count, 'hollow')}${h.holes.length ? `, ${plural(h.holes.length, 'drain hole')} ${s.drainDiameter} mm wide in the bottom` : ', no drain holes'}): ${cm3(saved)} cm³ less to print.`);
  return out;
}

const cm3 = (mm3: number) => { const c = mm3 / 1000; return c >= 100 ? Math.round(c).toLocaleString('en') : c.toPrecision(3).replace(/\.?0+$/, ''); };

/**
 * The groups to finish a model by: its parts (`groups`, a mesh or object of
 * the file) told apart by material too. One mesh of a game file often holds
 * several pieces as one primitive each (a building's body, and a glowing panel
 * laid along its edge): when they tangle, each can be made solid on its own.
 */
export function finishGroups(groups: ArrayLike<number>, materials: ArrayLike<number>): Uint32Array {
  const ids = new Map<number, number>();
  const out = new Uint32Array(groups.length);
  for (let f = 0; f < groups.length; f++) {
    const k = groups[f] * 65536 + materials[f];
    let id = ids.get(k);
    if (id === undefined) ids.set(k, (id = ids.size));
    out[f] = id;
  }
  return out;
}

/** The model as one watertight solid with nothing inside it. See the notes at the top. */
export async function makeWatertight(mesh: IndexedMesh, groups: ArrayLike<number> | null, settings: Partial<FinishSettings> = {}, progress?: Progress): Promise<Finished> {
  const s = { ...FINISH_DEFAULTS, ...settings };
  const m = await manifold();
  const o = new Origins(m);
  const gaps = s.closeGaps > 0;
  const sub = (lo: number, hi: number): Progress | undefined => (progress ? (f, t) => progress(lo + (hi - lo) * f, t) : undefined);
  const made = await makeSolid(o, mesh, groups, s.sheet, s.capBottoms, sub(0, gaps ? 0.55 : 0.85));
  let solid = made.solid;
  const notes = made.notes.slice();
  if (made.parts > 1) notes.push(`${made.parts} parts joined into one; the surfaces inside one another removed.`);
  if (s.capBottoms) {
    progress?.(gaps ? 0.555 : 0.855, 'Closing the underside');
    await idle();
    const r = closeUnderside(o, solid, s.sheet, s.fillHollows);
    solid = r.solid;
    if (r.closed) notes.push(`The open underside closed with a floor (${r.area >= 100 ? `${(r.area / 100).toFixed(1)} cm²` : `${r.area.toFixed(0)} mm²`}).`);
    if (r.lowered) notes.push(`${plural(r.lowered, 'piece')} stopping just above the bottom carried down to it.`);
  }
  let hollows = 0;
  if (s.fillHollows) {
    progress?.(gaps ? 0.56 : 0.86, 'Filling hollows inside the model');
    await idle();
    const r = fillHollows(o, solid);
    solid = r.solid;
    hollows = r.hollows;
    if (r.hollows) notes.push(`${plural(r.hollows, 'hollow')} sealed inside the model filled (${cm3(r.volume)} cm³).`);
  }
  let gapVolume = 0;
  if (gaps) {
    const r = await closeGaps(o, solid, s.closeGaps, sub(0.6, 0.95));
    solid = r.solid;
    gapVolume = r.volume;
    if (r.note) notes.push(r.note);
    else if (r.volume > 0) notes.push(`Gaps up to ${s.closeGaps} mm wide closed (${cm3(r.volume)} cm³ added).`);
    else notes.push(`No gaps up to ${s.closeGaps} mm wide were found.`);
    if (s.fillHollows) {
      // bridging seals off pockets (and specks of space where a bridge meets the surface)
      const f = fillHollows(o, solid);
      solid = f.solid;
      hollows += f.hollows;
    }
  }
  let looseRemoved = 0;
  if (s.loose > 0) {
    const r = removeLoose(o, solid, s.loose);
    solid = r.solid;
    looseRemoved = r.removed;
    if (r.removed) notes.push(`${plural(r.removed, 'loose bit')} smaller than ${s.loose}% of the model removed.`);
  }
  if (s.flatten > 0) {
    const bb = solid.boundingBox();
    if (s.flatten >= bb.max[2] - bb.min[2]) throw new Error(`Cutting ${s.flatten} mm off the bottom would leave nothing: the model is ${(bb.max[2] - bb.min[2]).toFixed(1)} mm tall.`);
    const cut = solid.trimByPlane([0, 0, 1], bb.min[2] + s.flatten);
    solid.delete();
    solid = cut;
    notes.push(`The bottom ${s.flatten} mm cut off, so it stands on a flat face.`);
  }
  if (s.base !== 'none') {
    const r = addBase(o, solid, s);
    solid = r.solid;
    notes.push(r.note);
  }
  if (s.hollow > 0) {
    progress?.(0.9, 'Hollowing it');
    await idle();
    solid = hollowOut(o, solid, s, notes);
  }
  let pieces = solid.decompose();
  // slivers with next to no volume, left where many parts' surfaces met when they were joined
  const kept = pieces.filter((p) => Math.abs(p.volume()) >= SPECK);
  if (kept.length && kept.length < pieces.length) {
    notes.push(`${plural(pieces.length - kept.length, 'sliver')} with no volume, left where parts met, removed.`);
    solid.delete();
    solid = o.m.Manifold.compose(kept);
    for (const p of pieces) p.delete();
    pieces = kept.length > 1 ? solid.decompose() : [];
  }
  const shells = Math.max(1, pieces.length);
  for (const p of pieces) p.delete();
  if (shells > 1) notes.push(`${shells} separate pieces don't touch the rest; each is watertight.`);
  progress?.(0.98, 'Done');
  const { mesh: out, source } = o.read(solid);
  const volume = solid.volume();
  solid.delete();
  return { mesh: out, source, notes, volume, shells, hollows, gapVolume, looseRemoved };
}

// ---------------------------------------------------------------- repairs on the watertight model

/**
 * One repair made on its own on a model that is watertight already (the
 * finished model, painted and changed since), by repairSolid. Sizes in mm.
 */
export type RepairOp =
  | { kind: 'fillHollows' }
  /** bridge gaps up to `width` mm wide */
  | { kind: 'closeGaps'; width: number }
  /** remove loose bits smaller than `percent` % of the biggest piece's volume */
  | { kind: 'removeLoose'; percent: number }
  /** cut `depth` mm off the bottom */
  | { kind: 'flatten'; depth: number }
  | { kind: 'base'; shape: 'round' | 'square'; height: number; margin: number }
  /** hollow with walls `wall` thick, `drainHoles` (0 to 2) holes `drainDiameter` wide in each hollow */
  | { kind: 'hollow'; wall: number; drainHoles: number; drainDiameter: number }
  /**
   * the second half of closing open bottoms (closeUnderside): a floor where the walls ring a space under a roof at
   * the bottom, and pieces stopping just above the bottom carried down; with `fill`, the space under the roof
   * filled too. For a model made with Close open bottoms off: capping each part's own openings can't be done after.
   */
  | { kind: 'closeUnderside'; fill: boolean };

export interface Repaired extends Finished {
  /** false when the repair found nothing to do: the mesh is the one given as it was (bar triangles with no area, when its corners had to be joined), each triangle its own source */
  changed: boolean;
  /** the model given wasn't a clean closed solid, so it was made solid first, part by part as makeWatertight does */
  remade: boolean;
}

/** One closed surface of a solid: its triangles, the volume it holds (negative: a hollow sealed inside) and its box. */
interface Shell { faces: number[]; volume: number; lo: number[]; hi: number[] }

/** A solid's surface and its shells (apart where they share no corner). */
function shellsOf(o: Origins, s: Manifold): { mesh: IndexedMesh; source: Int32Array; shells: Shell[] } {
  const { mesh, source } = o.read(s);
  const P = mesh.positions, T = mesh.triangles;
  const labels = cornerParts(T, P.length / 3);
  const by = new Map<number, number[]>();
  for (let f = 0; f < labels.length; f++) { let g = by.get(labels[f]); if (!g) by.set(labels[f], (g = [])); g.push(f); }
  const shells: Shell[] = [];
  for (const faces of by.values()) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const tri: number[] = [];
    for (const f of faces) {
      tri.push(T[f * 3], T[f * 3 + 1], T[f * 3 + 2]);
      for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) { const x = P[T[f * 3 + k] * 3 + d]; if (x < lo[d]) lo[d] = x; if (x > hi[d]) hi[d] = x; }
    }
    shells.push({ faces, volume: signedVolume(P, tri), lo, hi });
  }
  return { mesh, source, shells };
}

/** The solid made of some of a solid's shells (read by shellsOf); null when they aren't a clean solid. */
function fromShells(o: Origins, mesh: IndexedMesh, source: Int32Array, shells: Shell[]): Manifold | null {
  const p = partOf(mesh.positions, mesh.triangles, shells.flatMap((x) => x.faces), source);
  return o.solid(p.P, p.T, p.src);
}

/** For each hollow (a shell facing in), the outer shell round it: the smallest whose box holds its box; −1 for an outer shell, or a hollow in none. */
function ownersOf(shells: Shell[]): Int32Array {
  const out = new Int32Array(shells.length).fill(-1);
  const size = (x: Shell) => (x.hi[0] - x.lo[0]) * (x.hi[1] - x.lo[1]) * (x.hi[2] - x.lo[2]);
  for (let i = 0; i < shells.length; i++) {
    if (shells[i].volume >= 0) continue;
    let least = Infinity;
    for (let j = 0; j < shells.length; j++) {
      if (shells[j].volume <= 0) continue;
      if (![0, 1, 2].every((d) => shells[j].lo[d] <= shells[i].lo[d] + 1e-6 && shells[j].hi[d] >= shells[i].hi[d] - 1e-6)) continue;
      if (size(shells[j]) < least) { least = size(shells[j]); out[i] = j; }
    }
  }
  return out;
}

/**
 * removeLoose for a solid that may have hollows sealed in it (hollowed, or
 * made with hollows kept): manifold's decompose gives each hollow as a piece
 * of its own, with a negative volume, and compose drops it, so here a hollow
 * goes with the piece round it.
 */
function removeLooseKeepingHollows(o: Origins, s: Manifold, percent: number): { solid: Manifold; removed: number } {
  if (percent <= 0) return { solid: s, removed: 0 };
  const { mesh, source, shells } = shellsOf(o, s);
  if (!shells.some((x) => x.volume < 0)) return removeLoose(o, s, percent);
  const outer = shells.filter((x) => x.volume > 0);
  if (outer.length < 2) return { solid: s, removed: 0 };
  const least = (Math.max(...outer.map((x) => x.volume)) * percent) / 100;
  const owner = ownersOf(shells);
  const keep = shells.map((x, i) => (x.volume > 0 ? x.volume >= least : owner[i] >= 0 && shells[owner[i]].volume >= least));
  const removed = shells.filter((x, i) => x.volume > 0 && !keep[i]).length;
  if (!removed) return { solid: s, removed: 0 };
  const out = fromShells(o, mesh, source, shells.filter((_, i) => keep[i]));
  if (!out) return removeLoose(o, s, percent);
  s.delete();
  return { solid: out, removed };
}

/** The hollows sealed inside a solid, as solids of their own, and their boxes; null when it has none. */
function hollowsIn(o: Origins, s: Manifold): { solid: Manifold; boxes: { lo: number[]; hi: number[] }[] } | null {
  const { mesh, source, shells } = shellsOf(o, s);
  const inner = shells.filter((x) => x.volume < 0);
  if (!inner.length) return null;
  const p = partOf(mesh.positions, mesh.triangles, inner.flatMap((x) => x.faces), source);
  const solid = o.solid(p.P, flip(p.T), p.src);
  return solid ? { solid, boxes: inner.map(({ lo, hi }) => ({ lo, hi })) } : null;
}

/** The solid with the hollows in it filled but for those in the same place as `kept` (the hollows it had before): the solid and how many were filled. */
function fillNewHollows(o: Origins, s: Manifold, kept: { lo: number[]; hi: number[] }[]): { solid: Manifold; hollows: number } {
  if (!kept.length) { const r = fillHollows(o, s); return { solid: r.solid, hollows: r.hollows }; }
  const { mesh, source, shells } = shellsOf(o, s);
  const same = (x: Shell) => kept.some((k) => [0, 1, 2].every((d) => Math.abs(k.lo[d] - x.lo[d]) < 1e-4 && Math.abs(k.hi[d] - x.hi[d]) < 1e-4));
  const keep = shells.filter((x) => x.volume > 0 || same(x));
  const filled = shells.length - keep.length;
  if (!filled) return { solid: s, hollows: 0 };
  const out = fromShells(o, mesh, source, keep);
  if (!out) return { solid: s, hollows: 0 };
  s.delete();
  return { solid: out, hollows: filled };
}

/**
 * One repair on a model that is watertight already: the model made watertight
 * (makeWatertight's result, as painted and changed since) taken as the solid
 * it is, as cutting takes it, and only that repair made on it. Nothing is
 * split by part or material first (finishGroups is for a model as opened: on
 * a solid it would tear it apart), and nothing else makeWatertight does is
 * done again. Every triangle of the result says where it came from as
 * makeWatertight's do (`source` into `mesh`, −1, or BASE), so finish-map.ts
 * carries the paint, UVs and materials over.
 *
 * A model that isn't a clean closed solid (a later step may have opened it) is
 * made solid first, part by part as makeWatertight does (`sheet` mm for an
 * open surface), and the notes say so. Hollows sealed inside it are kept
 * (bar Fill hollows): bridging gaps doesn't fill them, and removing loose bits
 * keeps them with the piece round them.
 */
export async function repairSolid(mesh: IndexedMesh, op: RepairOp, options: { sheet?: number } = {}, progress?: Progress): Promise<Repaired> {
  if (!mesh.triangles.length) throw new Error('There is nothing to repair: the model has no triangles.');
  const sheet = options.sheet ?? FINISH_DEFAULTS.sheet;
  const m = await manifold();
  const o = new Origins(m);
  const n = mesh.triangles.length / 3;
  const own = Int32Array.from({ length: n }, (_, i) => i);
  const notes: string[] = [];
  progress?.(0.01, 'Reading the solid');
  let start = o.solid(mesh.positions, mesh.triangles, own);
  let welded = false, remade = false;
  if (!start) {
    // the same surface, its triangles joined where their corners meet (a model whose triangles are apart)
    const w = weld(mesh, 1e-4);
    start = o.solid(w.mesh.positions, w.mesh.triangles, w.kept);
    welded = !!start;
  }
  let lo = 0;
  const sub = (a: number, b: number): Progress | undefined => (progress ? (f, t) => progress(a + (b - a) * f, t) : undefined);
  if (!start) {
    const made = await makeSolid(o, mesh, null, sheet, true, sub(0, 0.4));
    start = made.solid;
    remade = true;
    lo = 0.4;
    notes.push("The model wasn't a clean closed solid, so it was made solid again first, as Make watertight does.", ...made.notes);
    if (made.parts > 1) notes.push(`${made.parts} parts joined into one; the surfaces inside one another removed.`);
  }
  let solid = start;
  let hollows = 0, gapVolume = 0, looseRemoved = 0;
  /** a new solid with the same surface */
  let same = false;
  switch (op.kind) {
    case 'fillHollows': {
      progress?.(lo + 0.05, 'Filling hollows inside the model');
      await idle();
      const r = fillHollows(o, solid);
      solid = r.solid;
      hollows = r.hollows;
      notes.push(r.hollows ? `${plural(r.hollows, 'hollow')} sealed inside the model filled (${cm3(r.volume)} cm³).` : 'No hollows sealed inside the model were found.');
      break;
    }
    case 'closeGaps': {
      if (!(op.width > 0)) { notes.push('No gaps were closed: the width is 0.'); break; }
      const before = hollowsIn(o, solid);
      const r = await closeGaps(o, solid, op.width, sub(lo, 0.9), before?.solid ?? null);
      before?.solid.delete();
      solid = r.solid;
      gapVolume = r.volume;
      // bridges wholly inside the model (closing also rounds its inside corners) add nothing: the surface is the same
      if (!(r.volume >= SPECK)) same = true;
      if (r.note) notes.push(r.note);
      else if (r.volume > 0) notes.push(`Gaps up to ${op.width} mm wide closed (${cm3(r.volume)} cm³ added).`);
      else notes.push(`No gaps up to ${op.width} mm wide were found.`);
      if (!same) {
        // bridging seals off pockets (and specks of space where a bridge meets the surface); hollows there before stay
        const f = fillNewHollows(o, solid, before?.boxes ?? []);
        solid = f.solid;
        hollows = f.hollows;
      }
      break;
    }
    case 'removeLoose': {
      const r = removeLooseKeepingHollows(o, solid, op.percent);
      solid = r.solid;
      looseRemoved = r.removed;
      notes.push(r.removed ? `${plural(r.removed, 'loose bit')} smaller than ${op.percent}% of the model removed.` : `No loose bits smaller than ${op.percent}% of the model were found.`);
      break;
    }
    case 'flatten': {
      if (!(op.depth > 0)) { notes.push('Nothing was cut off: the depth is 0.'); break; }
      const bb = solid.boundingBox();
      if (op.depth >= bb.max[2] - bb.min[2]) { solid.delete(); throw new Error(`Cutting ${op.depth} mm off the bottom would leave nothing: the model is ${(bb.max[2] - bb.min[2]).toFixed(1)} mm tall.`); }
      const cut = solid.trimByPlane([0, 0, 1], bb.min[2] + op.depth);
      solid.delete();
      solid = cut;
      notes.push(`The bottom ${op.depth} mm cut off, so it stands on a flat face.`);
      break;
    }
    case 'base': {
      const r = addBase(o, solid, { ...FINISH_DEFAULTS, base: op.shape, baseHeight: op.height, baseMargin: op.margin });
      solid = r.solid;
      notes.push(r.note);
      break;
    }
    case 'closeUnderside': {
      progress?.(lo + 0.05, 'Closing the underside');
      await idle();
      const r = closeUnderside(o, solid, sheet, op.fill);
      solid = r.solid;
      if (r.closed) notes.push(`The open underside closed with a floor (${r.area >= 100 ? `${(r.area / 100).toFixed(1)} cm²` : `${r.area.toFixed(0)} mm²`}).`);
      if (r.lowered) notes.push(`${plural(r.lowered, 'piece')} stopping just above the bottom carried down to it.`);
      if (!r.closed && !r.lowered) notes.push('No open underside was found.');
      else if (op.fill) {
        const f = fillHollows(o, solid);
        solid = f.solid;
        hollows = f.hollows;
        if (f.hollows) notes.push(`${plural(f.hollows, 'hollow')} sealed inside the model filled (${cm3(f.volume)} cm³).`);
      }
      break;
    }
    case 'hollow': {
      if (!(op.wall > 0)) { notes.push("It wasn't hollowed: the wall thickness is 0."); break; }
      progress?.(lo + 0.05, 'Hollowing it');
      await idle();
      solid = hollowOut(o, solid, { ...FINISH_DEFAULTS, hollow: op.wall, drainHoles: op.drainHoles, drainDiameter: op.drainDiameter }, notes);
      break;
    }
  }
  const changed = remade || (solid !== start && !same);
  progress?.(0.95, 'Reading the result');
  const read = shellsOf(o, solid);
  let out = read.mesh, source = read.source;
  let outer = read.shells.filter((x) => x.volume > 0).length;
  if (changed) {
    // slivers with next to no volume (and specks of space), left where surfaces met
    const keep = read.shells.filter((x) => Math.abs(x.volume) >= SPECK);
    if (keep.length && keep.length < read.shells.length) {
      const s2 = fromShells(o, read.mesh, read.source, keep);
      if (s2) {
        const slivers = read.shells.filter((x) => x.volume > 0 && x.volume < SPECK).length;
        if (slivers) notes.push(`${plural(slivers, 'sliver')} with no volume, left where parts met, removed.`);
        solid.delete();
        solid = s2;
        ({ mesh: out, source } = o.read(solid));
        outer = keep.filter((x) => x.volume > 0).length;
      }
    }
  }
  const shells = Math.max(1, outer);
  if (shells > 1) notes.push(`${shells} separate pieces don't touch the rest; each is watertight.`);
  const volume = solid.volume();
  solid.delete();
  // nothing done: the model as it was, triangle for triangle (copied, so the caller's mesh is its own)
  if (!changed && !welded) { out = { positions: Float32Array.from(mesh.positions), triangles: Uint32Array.from(mesh.triangles) }; source = own; }
  progress?.(1, 'Done');
  return { mesh: out, source, notes, volume, shells, hollows, gapVolume, looseRemoved, changed, remade };
}
