// How far each vertex can move before it meets another surface: the room
// round thin parts, ported from Dark STL's geometry/room.py (and the
// crossing test of geometry/intersect.py). For every vertex two balls are
// grown from it, touching the surface there, one inside and one outside;
// each shrinks until no other part of the surface is inside it (the
// shrinking-ball method of Ma, Bae, Choi and Kim 2012). Inward room is half
// the thickness behind the vertex, outward room half the gap in front of it.
// Displacement caps its heights by it (R tanh(h / R), R a share of the room),
// calms the directions where much of it is used, and damps the heights round
// any triangles that still cross; the Thickness view shows twice the inward
// room. A sample stops a ball only when the vertex is clearly off the
// sample's tangent plane; for walls, only when it faces towards or away from
// the vertex. Pure.

import { KdTree } from './kdtree.ts';
import { median } from './maps.ts';
import { boxOf, uniqueEdges, vertexNeighbours, vertexNormals, faceCountOf, type RMesh, type Progress } from './rmesh.ts';
import { subdivideToVertexCount } from './subdivide.ts';
import { edgeForVertexCount, surfaceArea } from './rmesh.ts';

const OFF_PLANE = 0.5;
const FACING = 0.5;
const NEIGHBOURS = 8;
const ROUNDS = 32;
const GROW = 3.0;
const SETTLED = 0.01;
/** the balls look this many times further than the relief may go */
export const REACH = 8.0;
/** vertices whose room is measured; on denser meshes the others take it from those round them */
export const QUERIES = 150_000;

export interface Room {
  /** half the thickness behind each vertex; Infinity where nothing was met within its reach */
  inward: Float64Array;
  /** half the gap in front of it */
  outward: Float64Array;
  /** the inward ball ended inside a solid, so 2 × inward is a real thickness */
  solid: Uint8Array;
  reach: Float64Array;
}

export type Pairs = { start: Uint32Array; other: Uint32Array };

/** The surface samples, and coarser copies (one sample a cell, the cells doubling) for bigger balls. */
class Cloud {
  static RATIO = 6.0;
  base: number;
  levels: { tree: KdTree; pts: Float64Array; nrm: Float64Array }[] = [];
  constructor(pts: Float64Array, nrm: Float64Array, spacing: number) {
    this.base = spacing;
    let cell = spacing;
    for (;;) {
      this.levels.push({ tree: new KdTree(pts), pts, nrm });
      const n = pts.length / 3;
      if (n < 512 || this.levels.length >= 16) break;
      cell *= 2;
      const lo = [Infinity, Infinity, Infinity];
      for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) lo[d] = Math.min(lo[d], pts[i * 3 + d]);
      const seen = new Map<string, number>();
      for (let i = 0; i < n; i++) {
        const k = `${Math.floor((pts[i * 3] - lo[0]) / cell)},${Math.floor((pts[i * 3 + 1] - lo[1]) / cell)},${Math.floor((pts[i * 3 + 2] - lo[2]) / cell)}`;
        if (!seen.has(k)) seen.set(k, i);
      }
      const pick = [...seen.values()];
      const np = new Float64Array(pick.length * 3), nn = new Float64Array(pick.length * 3);
      pick.forEach((i, j) => { for (let d = 0; d < 3; d++) { np[j * 3 + d] = pts[i * 3 + d]; nn[j * 3 + d] = nrm[i * 3 + d]; } });
      pts = np; nrm = nn;
    }
  }
  level(radius: number): number {
    const lv = Math.floor(Math.log2(Math.max(radius, 1e-300) / (Cloud.RATIO * this.base)));
    return Number.isFinite(lv) ? Math.max(0, Math.min(this.levels.length - 1, lv)) : 0;
  }
}

/**
 * The ball on one side of each point (+1 along its normal, −1 against it):
 * its radius (Infinity when it reached the point's reach meeting nothing),
 * and the sample it ends against (Dark STL's _shrink).
 */
function shrink(points: Float64Array, normals: Float64Array, side: number, cloud: Cloud, reach: Float64Array, facingOnly: boolean, backOnly: Uint8Array | null) {
  const n = points.length / 3;
  const start = cloud.base;
  const radius = Float64Array.from(reach, (r) => Math.min(start, r));
  const hitP = new Float64Array(n * 3), hitN = new Float64Array(n * 3);
  const metAny = new Uint8Array(n), growing = new Uint8Array(n).fill(1);
  if (!n) return { radius: new Float64Array(0), hitP, hitN };
  const floor = start * 1e-4;
  let active: number[] = [];
  let most = 0;
  for (let i = 0; i < n; i++) { if (reach[i] > floor) active.push(i); most = Math.max(most, reach[i]); }
  const rounds = Math.ceil(Math.log(Math.max(most / start, 1)) / Math.log(GROW)) + ROUNDS;
  const ci = new Int32Array(NEIGHBOURS), cd = new Float64Array(NEIGHBOURS);
  for (let round = 0; round < rounds && active.length; round++) {
    const keep: number[] = [];
    for (const id of active) {
      const r = radius[id];
      const L = cloud.levels[cloud.level(r)];
      const k = Math.min(NEIGHBOURS, L.tree.n);
      const px = points[id * 3], py = points[id * 3 + 1], pz = points[id * 3 + 2];
      const dx = normals[id * 3] * side, dy = normals[id * 3 + 1] * side, dz = normals[id * 3 + 2] * side;
      const found = L.tree.query(px + dx * r, py + dy * r, pz + dz * r, k, ci, cd, r);
      let best = Infinity, bi = -1;
      if (found && cd[0] < r) {
        for (let j = 0; j < found; j++) {
          const q = ci[j] * 3;
          const ax = L.pts[q] - px, ay = L.pts[q + 1] - py, az = L.pts[q + 2] - pz;
          const len2 = ax * ax + ay * ay + az * az;
          const nx = L.nrm[q], ny = L.nrm[q + 1], nz = L.nrm[q + 2];
          const off = nx * ax + ny * ay + nz * az;
          const along = dx * ax + dy * ay + dz * az;
          let counts = len2 > floor * floor && off * off > OFF_PLANE * OFF_PLANE * len2 && along > 0 && cd[j] < r * (1 - 1e-9);
          const facing = dx * nx + dy * ny + dz * nz;
          if (counts && facingOnly && !(Math.abs(facing) > FACING)) counts = false;
          let fit = counts ? len2 / (2 * along) : Infinity;
          if (backOnly && backOnly[id] && fit < Infinity) {
            const ahead = fit * facing - off;
            if (!(ahead < 0)) fit = Infinity;
          }
          if (fit < best) { best = fit; bi = q; }
        }
      }
      const met = best < r * (1 - 1e-6);
      const wasGrowing = growing[id] === 1;
      if (met) {
        radius[id] = Math.max(best, floor);
        hitP[id * 3] = L.pts[bi]; hitP[id * 3 + 1] = L.pts[bi + 1]; hitP[id * 3 + 2] = L.pts[bi + 2];
        hitN[id * 3] = L.nrm[bi]; hitN[id * 3 + 1] = L.nrm[bi + 1]; hitN[id * 3 + 2] = L.nrm[bi + 2];
        metAny[id] = 1; growing[id] = 0;
        if (best > floor && (wasGrowing || best < r * (1 - SETTLED))) keep.push(id);
      } else if (wasGrowing) {
        if (r >= reach[id]) radius[id] = Infinity;
        else { radius[id] = Math.min(r * GROW, reach[id]); keep.push(id); }
      }
    }
    active = keep;
  }
  for (let i = 0; i < n; i++) if (!metAny[i]) radius[i] = Infinity;
  return { radius, hitP, hitN };
}

/** A typical distance between neighbouring vertices (Dark STL's _spacing). */
export function spacingOf(P: ArrayLike<number>, T: ArrayLike<number>): number {
  const nf = T.length / 3;
  const diag = boxOf(P).size;
  if (!nf) return Math.max(diag * 1e-3, 1e-9);
  const stepF = Math.max(1, Math.floor(nf / 200_000));
  const lengths: number[] = [];
  for (let f = 0; f < nf; f += stepF) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k] * 3, b = T[f * 3 + ((k + 2) % 3)] * 3;
    lengths.push(Math.sqrt((P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2));
  }
  return Math.max(median(lengths), diag * 1e-6, 1e-12);
}

export function neighbourPairs(T: ArrayLike<number>, nv: number): Pairs {
  const { edges } = uniqueEdges(T, nv);
  return vertexNeighbours(edges, nv);
}

/** The room smoothed over a few vertex spacings, so the limit has no steps (Dark STL's settle). */
export function settle(room: Float64Array, pairs: Pairs, rings = 1, passes = 2): Float64Array {
  const n = room.length;
  let tight = Float64Array.from(room, (r) => (Number.isFinite(r) ? 1 / Math.max(r, 1e-30) : 0));
  for (let k = 0; k < rings; k++) {
    const next = Float64Array.from(tight);
    for (let v = 0; v < n; v++) for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) next[v] = Math.max(next[v], tight[pairs.other[i]]);
    tight = next;
  }
  for (let k = 0; k < passes; k++) {
    const next = Float64Array.from(tight);
    for (let v = 0; v < n; v++) {
      const deg = pairs.start[v + 1] - pairs.start[v];
      if (!deg) continue;
      let s = 0;
      for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) s += tight[pairs.other[i]];
      next[v] = 0.5 * tight[v] + 0.5 * (s / deg);
    }
    tight = next;
  }
  return Float64Array.from(tight, (t) => (t > 0 ? 1 / t : Infinity));
}

/** Solid or sheet decided with the neighbours (Dark STL's _vote). */
function vote(solid: Uint8Array, known: Uint8Array, pairs: Pairs, passes = 2): Uint8Array {
  const n = solid.length;
  let v = Float64Array.from(solid, (s, i) => (known[i] ? (s ? 1 : -1) : 0));
  for (let k = 0; k < passes; k++) {
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const deg = Math.max(pairs.start[i + 1] - pairs.start[i], 1);
      let s = 0;
      for (let j = pairs.start[i]; j < pairs.start[i + 1]; j++) s += v[pairs.other[j]];
      next[i] = 0.5 * v[i] + 0.5 * (s / deg);
    }
    v = next;
  }
  return Uint8Array.from(v, (x) => (x > 0 ? 1 : 0));
}

function balls(points: Float64Array, nrm: Float64Array, cloud: Cloud, reach: Float64Array, both: boolean, walls: boolean, backOnly: Uint8Array | null) {
  const n = points.length / 3;
  const inn = shrink(points, nrm, -1, cloud, reach, walls, backOnly);
  const outward = both ? shrink(points, nrm, 1, cloud, reach, walls, null).radius : new Float64Array(n).fill(Infinity);
  const solid = new Uint8Array(n), known = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(inn.radius[i])) continue;
    known[i] = 1;
    let s = 0;
    for (let d = 0; d < 3; d++) s += inn.hitN[i * 3 + d] * (points[i * 3 + d] - nrm[i * 3 + d] * inn.radius[i] - inn.hitP[i * 3 + d]);
    solid[i] = s < 0 ? 1 : 0;
  }
  return { inward: inn.radius, outward, solid, known };
}

export interface MeasureOptions {
  normals?: Float64Array;
  /** a mesh whose vertices stand for the surface (default: the mesh itself) */
  samples?: { positions: Float64Array; triangles: Uint32Array } | null;
  sides?: 'both' | 'in';
  walls?: boolean;
  pairs?: Pairs;
  queries?: number;
  hidden?: Uint8Array | null;
  solid?: Uint8Array | null;
  progress?: Progress;
}

/** Inward and outward room at every vertex, the balls grown up to `reach` (Dark STL's measure_room). */
export function measureRoom(mesh: { positions: Float64Array; triangles: Uint32Array }, reach: number | Float64Array, opts: MeasureOptions = {}): Room {
  const P = mesh.positions, n = P.length / 3;
  const reachV = typeof reach === 'number' ? new Float64Array(n).fill(reach) : Float64Array.from(reach);
  if (!n) return { inward: new Float64Array(0), outward: new Float64Array(0), solid: new Uint8Array(0), reach: reachV };
  const nrm = opts.normals ?? vertexNormals(P, mesh.triangles);
  const sm = opts.samples ?? mesh;
  let ptsS = sm.positions, nrmS = opts.samples ? vertexNormals(sm.positions, sm.triangles) : nrm;
  if (opts.hidden && opts.hidden.some((h) => !h)) {
    const keep: number[] = [];
    opts.hidden.forEach((h, i) => { if (!h) keep.push(i); });
    if (keep.length < opts.hidden.length) {
      const a = new Float64Array(keep.length * 3), b = new Float64Array(keep.length * 3);
      keep.forEach((i, j) => { for (let d = 0; d < 3; d++) { a[j * 3 + d] = ptsS[i * 3 + d]; b[j * 3 + d] = nrmS[i * 3 + d]; } });
      ptsS = a; nrmS = b;
    }
  }
  const cloud = new Cloud(Float64Array.from(ptsS), Float64Array.from(nrmS), spacingOf(sm.positions, sm.triangles));
  opts.progress?.(0.05, 'Measuring the room round thin parts');
  const pairs = opts.pairs ?? neighbourPairs(mesh.triangles, n);
  const both = (opts.sides ?? 'both') === 'both';
  const walls = !!opts.walls;
  const queries = opts.queries ?? QUERIES;
  let rings = 1;
  let inward: Float64Array, outward: Float64Array, found: Uint8Array, known: Uint8Array;
  if (n > queries * 1.3) {
    // measured at about `queries` vertices spread evenly; the others take the tightest room of those near them facing their way
    const cell = spacingOf(P, mesh.triangles) * Math.sqrt(n / queries);
    const lo = boxOf(P).min;
    const cellOf = new Map<string, number>();
    const pick: number[] = [], cube = new Int32Array(n);
    for (let v = 0; v < n; v++) {
      const k = `${Math.floor((P[v * 3] - lo[0]) / cell)},${Math.floor((P[v * 3 + 1] - lo[1]) / cell)},${Math.floor((P[v * 3 + 2] - lo[2]) / cell)}`;
      let c = cellOf.get(k);
      if (c === undefined) { c = pick.length; cellOf.set(k, c); pick.push(v); }
      cube[v] = c;
    }
    const far = new Float64Array(pick.length);
    for (let v = 0; v < n; v++) far[cube[v]] = Math.max(far[cube[v]], reachV[v]);
    const sub = (arr: ArrayLike<number>) => { const o = new Float64Array(pick.length * 3); pick.forEach((v, j) => { for (let d = 0; d < 3; d++) o[j * 3 + d] = arr[v * 3 + d]; }); return o; };
    const pp = sub(P), pn = sub(nrm);
    const b = balls(pp, pn, cloud, far, both, walls, opts.solid ? Uint8Array.from(pick, (v) => opts.solid![v]) : null);
    const tree = new KdTree(pp);
    inward = new Float64Array(n); outward = new Float64Array(n); found = new Uint8Array(n); known = new Uint8Array(n);
    const ci = new Int32Array(6), cd = new Float64Array(6);
    const alone: number[] = [];
    for (let v = 0; v < n; v++) {
      const k = tree.query(P[v * 3], P[v * 3 + 1], P[v * 3 + 2], 6, ci, cd, 2 * cell);
      let ti = 0, to = 0, votes = 0, ok = 0;
      for (let j = 0; j < k; j++) {
        const q = ci[j];
        if (pn[q * 3] * nrm[v * 3] + pn[q * 3 + 1] * nrm[v * 3 + 1] + pn[q * 3 + 2] * nrm[v * 3 + 2] <= 0.5) continue;
        ok++;
        if (Number.isFinite(b.inward[q])) ti = Math.max(ti, 1 / Math.max(b.inward[q], 1e-30));
        if (Number.isFinite(b.outward[q])) to = Math.max(to, 1 / Math.max(b.outward[q], 1e-30));
        if (b.known[q]) votes += b.solid[q] ? 1 : -1;
      }
      if (!ok) { alone.push(v); continue; }
      inward[v] = ti > 0 ? 1 / ti : Infinity; outward[v] = to > 0 ? 1 / to : Infinity;
      known[v] = votes !== 0 ? 1 : 0; found[v] = votes > 0 ? 1 : 0;
    }
    if (alone.length) {
      const ap = new Float64Array(alone.length * 3), an = new Float64Array(alone.length * 3);
      alone.forEach((v, j) => { for (let d = 0; d < 3; d++) { ap[j * 3 + d] = P[v * 3 + d]; an[j * 3 + d] = nrm[v * 3 + d]; } });
      const a = balls(ap, an, cloud, Float64Array.from(alone, (v) => reachV[v]), both, walls, opts.solid ? Uint8Array.from(alone, (v) => opts.solid![v]) : null);
      alone.forEach((v, j) => { inward[v] = a.inward[j]; outward[v] = a.outward[j]; found[v] = a.solid[j]; known[v] = a.known[j]; });
    }
    rings = 0;
  } else {
    const b = balls(P, nrm, cloud, reachV, both, walls, opts.solid ?? null);
    inward = b.inward; outward = b.outward; found = b.solid; known = b.known;
  }
  found = vote(found, known, pairs);
  if (opts.solid) for (let v = 0; v < n; v++) if (opts.solid[v]) found[v] = 1;
  inward = settle(inward, pairs, rings);
  if (both) outward = settle(outward, pairs, rings);
  opts.progress?.(1, 'Measured the room');
  return { inward, outward, solid: found, reach: reachV };
}

export interface CapInfo { capped: number; maxReduction: number; kept: number }

/** Heights softly limited to the room on their side: R tanh(h / R), R = used × room, fading out where the room nears the reach (Dark STL's cap_heights). */
export function capHeights(heights: Float64Array, room: Room, used = 0.8): { heights: Float64Array; info: CapInfo } {
  const u = Math.min(Math.max(used, 0.05), 1);
  const out = Float64Array.from(heights);
  let capped = 0, maxRed = 0, s2 = 0, o2 = 0;
  for (let v = 0; v < heights.length; v++) {
    const h = heights[v];
    const side = h >= 0 ? room.outward[v] : room.inward[v];
    if (Number.isFinite(side)) {
      const lim = Math.max(u * side, 1e-30);
      const c = lim * Math.tanh(h / lim);
      const fade = Math.min(1, Math.max(0, 2 - (2 * side) / Math.max(room.reach[v], 1e-30)));
      out[v] = h + (c - h) * fade;
    }
    const cut = Math.abs(h) - Math.abs(out[v]);
    if (cut > 0.05 * Math.abs(h)) capped++;
    maxRed = Math.max(maxRed, cut);
    s2 += h * h; o2 += out[v] * out[v];
  }
  return { heights: out, info: { capped, maxReduction: maxRed, kept: s2 > 0 ? Math.sqrt(o2 / s2) : 1 } };
}

/** Directions blended towards their neighbours' mean by `weight`, a few passes (Dark STL's calm). */
export function calm(normals: Float64Array, weight: Float64Array, pairs: Pairs, passes = 4): Float64Array {
  if (!weight.some((w) => w > 0)) return normals;
  const n = weight.length;
  let out = Float64Array.from(normals);
  for (let k = 0; k < passes; k++) {
    const next = new Float64Array(n * 3);
    for (let v = 0; v < n; v++) {
      const deg = Math.max(pairs.start[v + 1] - pairs.start[v], 1);
      const m = [0, 0, 0];
      for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) for (let d = 0; d < 3; d++) m[d] += out[pairs.other[i] * 3 + d];
      const w = weight[v];
      for (let d = 0; d < 3; d++) next[v * 3 + d] = out[v * 3 + d] * (1 - w) + (m[d] / deg) * w;
      const l = Math.max(Math.hypot(next[v * 3], next[v * 3 + 1], next[v * 3 + 2]), 1e-12);
      for (let d = 0; d < 3; d++) next[v * 3 + d] /= l;
    }
    out = next;
  }
  return out;
}

// ---------- triangles that cross (intersect.py) ----------

/** Whether segment P[s]-P[e] passes through the inside of triangle P[a] P[b] P[c] (Moller-Trumbore); touching and lying in its plane don't count. */
function segmentCrosses(P: ArrayLike<number>, s: number, e: number, a: number, b: number, c: number): boolean {
  const s3 = s * 3, a3 = a * 3, b3 = b * 3, c3 = c * 3, e3 = e * 3;
  const dx = P[e3] - P[s3], dy = P[e3 + 1] - P[s3 + 1], dz = P[e3 + 2] - P[s3 + 2];
  const e1x = P[b3] - P[a3], e1y = P[b3 + 1] - P[a3 + 1], e1z = P[b3 + 2] - P[a3 + 2];
  const e2x = P[c3] - P[a3], e2y = P[c3 + 1] - P[a3 + 1], e2z = P[c3 + 2] - P[a3 + 2];
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  const scale = Math.sqrt((dx * dx + dy * dy + dz * dz) * (e1x * e1x + e1y * e1y + e1z * e1z) * (e2x * e2x + e2y * e2y + e2z * e2z));
  if (!(Math.abs(det) > 1e-9 * Math.max(scale, 1e-300))) return false;
  const inv = 1 / det;
  const tx = P[s3] - P[a3], ty = P[s3 + 1] - P[a3 + 1], tz = P[s3 + 2] - P[a3 + 2];
  const eps = 1e-7;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (!(u > eps)) return false;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (!(v > eps) || !(u + v < 1 - eps)) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > eps && t < 1 - eps;
}

/** Whether triangles f and g of T pass through each other (those sharing a corner never do). */
function trianglesCross(P: ArrayLike<number>, T: ArrayLike<number>, f: number, g: number): boolean {
  const a0 = T[f * 3], a1 = T[f * 3 + 1], a2 = T[f * 3 + 2], b0 = T[g * 3], b1 = T[g * 3 + 1], b2 = T[g * 3 + 2];
  if (a0 === b0 || a0 === b1 || a0 === b2 || a1 === b0 || a1 === b1 || a1 === b2 || a2 === b0 || a2 === b1 || a2 === b2) return false;
  return segmentCrosses(P, a0, a1, b0, b1, b2) || segmentCrosses(P, a1, a2, b0, b1, b2) || segmentCrosses(P, a2, a0, b0, b1, b2)
    || segmentCrosses(P, b0, b1, a0, a1, a2) || segmentCrosses(P, b1, b2, a0, a1, a2) || segmentCrosses(P, b2, b0, a0, a1, a2);
}

/** candidate pairs one search tests at most, as in Dark STL; past it each triangle is tested against its nearest few */
export const MAX_PAIRS = 25_000_000;
const NEAREST = 16;
/** grid cells the triangles' boxes may cover in all before the search falls back the same way */
const MAX_CELLS = 40_000_000;

/**
 * Pairs of the chosen triangles that pass through each other (Dark STL's
 * crossing_pairs_among). Two triangles can only cross where their boxes
 * overlap, so each box is dropped into the cells of a grid about two usual
 * triangles wide, and only triangles sharing a cell are tested, each pair in
 * the one cell where the overlap of their boxes starts. When the relief makes
 * long spikes (boxes over many cells, or cells holding very many), each
 * triangle is tested against its nearest few by centre instead.
 */
export function crossingPairs(P: ArrayLike<number>, T: ArrayLike<number>, faces: ArrayLike<number>): [number, number][] {
  const m = faces.length;
  if (m < 2) return [];
  const box = new Float64Array(m * 6), rad = new Float64Array(m);
  const lo = [Infinity, Infinity, Infinity];
  for (let i = 0; i < m; i++) {
    const f = faces[i];
    let r2 = 0;
    for (let d = 0; d < 3; d++) {
      const x0 = P[T[f * 3] * 3 + d], x1 = P[T[f * 3 + 1] * 3 + d], x2 = P[T[f * 3 + 2] * 3 + d];
      const l = Math.min(x0, x1, x2), h = Math.max(x0, x1, x2);
      box[i * 6 + d] = l; box[i * 6 + 3 + d] = h;
      if (l < lo[d]) lo[d] = l;
    }
    for (let k = 0; k < 3; k++) {
      let q = 0;
      for (let d = 0; d < 3; d++) { const c = (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3; const x = P[T[f * 3 + k] * 3 + d] - c; q += x * x; }
      if (q > r2) r2 = q;
    }
    rad[i] = Math.sqrt(r2);
  }
  const sorted = Float64Array.from(rad).sort();
  const usual = sorted[Math.min(m - 1, Math.floor(0.99 * (m - 1)))];
  const out: [number, number][] = [];
  const cell = Math.max(2 * usual, 1e-9);
  // the cells each box covers, counted before anything is stored
  const cellOf = (x: number, d: number) => Math.floor((x - lo[d]) / cell);
  let covered = 0, nx = 1, ny = 1;
  for (let i = 0; i < m; i++) {
    const cx = cellOf(box[i * 6 + 3], 0) - cellOf(box[i * 6], 0) + 1, cy = cellOf(box[i * 6 + 4], 1) - cellOf(box[i * 6 + 1], 1) + 1, cz = cellOf(box[i * 6 + 5], 2) - cellOf(box[i * 6 + 2], 2) + 1;
    covered += cx * cy * cz;
    nx = Math.max(nx, cellOf(box[i * 6 + 3], 0) + 1); ny = Math.max(ny, cellOf(box[i * 6 + 4], 1) + 1);
    if (covered > MAX_CELLS) return nearestCrossings(P, T, faces, box);
  }
  const keyOf = (ix: number, iy: number, iz: number) => ix + nx * (iy + ny * iz);
  // cell keys to cell numbers through an open-addressed table, then the members of each cell in one array
  let size = 1;
  while (size < covered * 2) size *= 2;
  const slotKey = new Float64Array(size).fill(-1), slotCell = new Int32Array(size);
  const keys: number[] = [];
  const entryCell = new Int32Array(covered), entryFace = new Int32Array(covered);
  let e = 0;
  for (let i = 0; i < m; i++) {
    const x0 = cellOf(box[i * 6], 0), x1 = cellOf(box[i * 6 + 3], 0), y0 = cellOf(box[i * 6 + 1], 1), y1 = cellOf(box[i * 6 + 4], 1), z0 = cellOf(box[i * 6 + 2], 2), z1 = cellOf(box[i * 6 + 5], 2);
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const key = keyOf(x, y, z);
      let s = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
      while (slotKey[s] !== -1 && slotKey[s] !== key) s = (s + 1) & (size - 1);
      if (slotKey[s] === -1) { slotKey[s] = key; slotCell[s] = keys.length; keys.push(key); }
      entryCell[e] = slotCell[s]; entryFace[e++] = i;
    }
  }
  const cells = keys.length;
  const start = new Int32Array(cells + 1);
  for (let k = 0; k < covered; k++) start[entryCell[k] + 1]++;
  let pairs = 0;
  for (let c = 0; c < cells; c++) { const k = start[c + 1]; pairs += (k * (k - 1)) / 2; start[c + 1] += start[c]; }
  if (pairs > MAX_PAIRS) return nearestCrossings(P, T, faces, box);
  const member = new Int32Array(covered), fill = start.slice(0, cells);
  for (let k = 0; k < covered; k++) member[fill[entryCell[k]]++] = entryFace[k];
  for (let c = 0; c < cells; c++) {
    const key = keys[c];
    for (let p = start[c]; p < start[c + 1]; p++) {
      const i = member[p], bi = i * 6;
      for (let q = p + 1; q < start[c + 1]; q++) {
        const j = member[q], bj = j * 6;
        if (box[bi] > box[bj + 3] || box[bj] > box[bi + 3] || box[bi + 1] > box[bj + 4] || box[bj + 1] > box[bi + 4] || box[bi + 2] > box[bj + 5] || box[bj + 2] > box[bi + 5]) continue;
        // test each pair once: in the cell holding the low corner of the overlap of their boxes
        if (keyOf(cellOf(Math.max(box[bi], box[bj]), 0), cellOf(Math.max(box[bi + 1], box[bj + 1]), 1), cellOf(Math.max(box[bi + 2], box[bj + 2]), 2)) !== key) continue;
        if (trianglesCross(P, T, faces[i], faces[j])) out.push(i < j ? [faces[i], faces[j]] : [faces[j], faces[i]]);
      }
    }
  }
  return out;
}

/** Each triangle against its nearest few by centre (the search's fallback when the triangles are long spikes). */
function nearestCrossings(P: ArrayLike<number>, T: ArrayLike<number>, faces: ArrayLike<number>, box: Float64Array): [number, number][] {
  const m = faces.length;
  const centre = new Float64Array(m * 3);
  for (let i = 0; i < m; i++) for (let d = 0; d < 3; d++) for (let k = 0; k < 3; k++) centre[i * 3 + d] += P[T[faces[i] * 3 + k] * 3 + d] / 3;
  const k = Math.min(m - 1, NEAREST, Math.max(2, Math.floor(MAX_PAIRS / m)));
  const tree = new KdTree(centre);
  const near = new Int32Array(m * (k + 1)).fill(-1), cd = new Float64Array(k + 1);
  const ci = new Int32Array(k + 1);
  for (let i = 0; i < m; i++) {
    const got = tree.query(centre[i * 3], centre[i * 3 + 1], centre[i * 3 + 2], k + 1, ci, cd);
    for (let x = 0; x < got; x++) near[i * (k + 1) + x] = ci[x];
  }
  const out: [number, number][] = [];
  for (let i = 0; i < m; i++) {
    for (let x = 0; x <= k; x++) {
      const j = near[i * (k + 1) + x];
      if (j < 0 || j === i) continue;
      if (j < i) { // found from both ends: test it from the lower only
        let both = false;
        for (let y = 0; y <= k; y++) if (near[j * (k + 1) + y] === i) { both = true; break; }
        if (both) continue;
      }
      const bi = i * 6, bj = j * 6;
      if (box[bi] > box[bj + 3] || box[bj] > box[bi + 3] || box[bi + 1] > box[bj + 4] || box[bj + 1] > box[bi + 4] || box[bi + 2] > box[bj + 5] || box[bj + 2] > box[bi + 5]) continue;
      if (trianglesCross(P, T, faces[i], faces[j])) out.push(faces[i] < faces[j] ? [faces[i], faces[j]] : [faces[j], faces[i]]);
    }
  }
  return out;
}

/** What the cap leaves crossing, found and damped: the heights round each crossing halved (their neighbours' by a quarter), a few rounds (Dark STL's untangle). */
export function untangle(P: Float64Array, T: Uint32Array, heights: Float64Array, normals: Float64Array, share: Float64Array, pairs: Pairs, rounds = 6): { heights: Float64Array; found: number; left: number } {
  const h = Float64Array.from(heights);
  const n = h.length;
  const risky = Uint8Array.from(share, (s) => (s > 0.3 ? 1 : 0));
  if (!risky.some((x) => x)) return { heights: h, found: 0, left: 0 };
  const near = Uint8Array.from(risky);
  for (let v = 0; v < n; v++) if (risky[v]) for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) near[pairs.other[i]] = 1;
  let faces: number[] = [];
  for (let f = 0; f < T.length / 3; f++) if (near[T[f * 3]] || near[T[f * 3 + 1]] || near[T[f * 3 + 2]]) faces.push(f);
  let first = -1, left = 0;
  const moved = new Float64Array(P.length);
  for (let done = 0; done <= rounds; done++) {
    for (let v = 0; v < n; v++) for (let d = 0; d < 3; d++) moved[v * 3 + d] = P[v * 3 + d] + normals[v * 3 + d] * h[v];
    const cross = crossingPairs(moved, T, faces);
    if (first < 0) first = cross.length;
    left = cross.length;
    if (!left || done === rounds) break;
    const hit = new Uint8Array(n), ring = new Uint8Array(n);
    for (const [f, g] of cross) for (const x of [f, g]) for (let k = 0; k < 3; k++) hit[T[x * 3 + k]] = 1;
    for (let v = 0; v < n; v++) if (hit[v]) for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) ring[pairs.other[i]] = 1;
    for (let v = 0; v < n; v++) { if (hit[v]) h[v] *= 0.5; else if (ring[v]) h[v] *= 0.75; }
    const look = new Uint8Array(n);
    for (let v = 0; v < n; v++) if (hit[v] || ring[v]) { look[v] = 1; for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) look[pairs.other[i]] = 1; }
    faces = faces.filter((f) => look[T[f * 3]] || look[T[f * 3 + 1]] || look[T[f * 3 + 2]]);
  }
  return { heights: h, found: Math.max(first, 0), left };
}

export interface ThinInfo extends CapInfo { crossingsFound: number; crossingsLeft: number }

/**
 * Heights and directions for displacing an evenly spaced mesh that keep thin
 * parts from being pushed through themselves (Dark STL's keep_thin_parts):
 * capped by the room, directions calmed where much of it is used, crossings
 * damped.
 */
export function keepThinParts(mesh: RMesh, heights: Float64Array, normals: Float64Array, used = 0.8, progress?: Progress): { heights: Float64Array; normals: Float64Array; info: ThinInfo } {
  const n = heights.length;
  const pairs = neighbourPairs(mesh.triangles, n);
  let need = Float64Array.from(heights, Math.abs);
  for (let k = 0; k < 2; k++) {
    const next = Float64Array.from(need);
    for (let v = 0; v < n; v++) for (let i = pairs.start[v]; i < pairs.start[v + 1]; i++) next[v] = Math.max(next[v], need[pairs.other[i]]);
    need = next;
  }
  const u = Math.min(Math.max(used, 0.05), 1);
  const room = measureRoom(mesh, Float64Array.from(need, (x) => (REACH * x) / u), { normals, pairs, progress });
  const capped = capHeights(heights, room, u);
  const share = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    const side = capped.heights[v] >= 0 ? room.outward[v] : room.inward[v];
    share[v] = Number.isFinite(side) ? Math.abs(capped.heights[v]) / Math.max(side, 1e-30) : 0;
  }
  const nrm = calm(normals, Float64Array.from(share, (s) => Math.min(1, Math.max(0, 2 * s))), pairs);
  const un = untangle(mesh.positions, mesh.triangles, capped.heights, nrm, share, pairs);
  return { heights: un.heights, normals: nrm, info: { ...capped.info, crossingsFound: un.found, crossingsLeft: un.left } };
}

/**
 * Thickness behind every vertex (model units) as Dark STL's Thickness view
 * shows it: 0 on single sheets. The surface is stood for by an evenly spaced
 * copy of it when its edges are long; balls grow to half the model's size.
 * On a closed mesh (a watertight model) every vertex is on a solid.
 */
export function thickness(mesh: { positions: Float64Array; triangles: Uint32Array }, opts: { most?: number; closed?: boolean; progress?: Progress } = {}): Float64Array {
  const P = mesh.positions, n = P.length / 3;
  if (!n) return new Float64Array(0);
  const most = opts.most ?? 300_000;
  const diag = Math.max(boxOf(P).size, 1e-9);
  const area = Math.max(surfaceArea(P, mesh.triangles), 1e-18);
  const spacing = Math.max(Math.sqrt((2 * area) / (Math.sqrt(3) * most)), diag * 1e-4);
  // an evenly spaced stand-in for the surface when the mesh's own edges are long
  let samples: { positions: Float64Array; triangles: Uint32Array } | null = null;
  const { edges } = uniqueEdges(mesh.triangles, n);
  const lengths: number[] = [];
  for (let e = 0; e < edges.length / 2; e++) { const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3; lengths.push(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2])); }
  lengths.sort((a, b) => a - b);
  const p95 = lengths[Math.floor(0.95 * (lengths.length - 1))] ?? 0;
  if (p95 > spacing * 1.5) {
    const want = Math.floor(Math.min(most, (2 * area) / (Math.sqrt(3) * spacing * spacing)));
    if (want > n * 1.2) {
      const nf = faceCountOf(mesh);
      const s = subdivideToVertexCount({ positions: P, triangles: mesh.triangles, uvs: null, normals: null, material: new Int32Array(nf), group: new Int32Array(nf), parent: null, bary: null }, want);
      samples = { positions: s.positions, triangles: s.triangles };
    }
  }
  const solid = opts.closed ? new Uint8Array(n).fill(1) : null;
  const room = measureRoom(mesh, diag / 2, { samples, sides: 'in', walls: true, solid, progress: opts.progress });
  return Float64Array.from(room.inward, (r, v) => (room.solid[v] ? 2 * r : 0));
}

export { edgeForVertexCount };
