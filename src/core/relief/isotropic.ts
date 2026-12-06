// Isotropic remeshing to a vertex count: Mesh's second method, as Dark STL
// offers it (geometry/remesh.py, by ACVD clustering with pyacvd, which can't
// run in a browser). This is incremental remeshing as Botsch and Kobbelt
// describe it ("A remeshing approach to multiresolution modeling", 2004): a
// few rounds of splitting edges longer than 4/3 of the target length,
// collapsing those shorter than 4/5 of it, flipping edges so vertices have
// six neighbours (four on an open border), sliding every vertex towards the
// middle of its neighbours along the surface, and putting it back on the
// model's own surface. The target length comes from the surface's area and
// the count asked for, adjusted between rounds as the count comes out, and a
// last step splits the longest or collapses the shortest edges to land on
// the count exactly. It goes below the model's own count as well as above.
//
// Feature edges (creases sharper than `crease` degrees, where materials or
// parts meet, UV seams, open borders) are kept: the surface is cut along
// them into patches; an edge on a feature is split and collapsed only along
// it, a vertex on one slides only along it (put back onto the model's own
// feature edges between the same two patches), and where features meet, end
// or turn sharply the vertex stays where it is. No triangle crosses a
// feature, so each lies in one patch, and at the end each corner takes its
// UV, shading normal and place on the model (`parent`, `bary`) from the
// point of the model's surface it lies on, on its own triangle's side of any
// seam; material and part come with the patch. (Dark STL projects each new
// vertex once and gives a triangle its first corner's material, so a
// triangle across a seam reads UVs from both sides; here none crosses one.)
// Features that would take more than half the count (a model cut into a
// great many UV islands, a great many small creases) can't all be followed:
// then UV seams, and if need be creases, are let go and said so, and a
// corner whose UV would jump across a seam carries on its triangle's UVs
// instead. Material and part borders and open borders are always kept. With
// `smooth`, the surface is first bent onto the curve the shading normals
// describe, by subdivision (as Dark STL samples it densely first). Pure.

import { TriangleIndex, pointTriangle2 } from '../bvh.ts';
import { closestBary } from '../clean/spatial.ts';
import { edgeForVertexCount, faceNormals, pickTriangles, surfaceArea, uniqueEdges, vertexFaceTable, type Progress, type RMesh } from './rmesh.ts';
import { subdivideMaxEdge } from './subdivide.ts';

export interface IsotropicOptions {
  /** Original vertices shared with geometry outside this patch. */
  fixed?: Uint8Array;
  /** Receives the output vertex index for each original vertex that survived. */
  vertexMap?: Int32Array;
  /** what was given up to reach the count, in words, added here */
  notes?: string[];
  /** 0..1: the surface first bent onto the curve the shading normals describe (Round off curved surfaces) */
  smooth?: number;
  /** degrees: an edge where the surface bends more than this is a crease, kept */
  crease?: number;
  /** rounds of split, collapse, flip, relax and project */
  iterations?: number;
  /** land on the count exactly (else within a few per cent) */
  exact?: boolean;
  progress?: Progress;
}

export const ISOTROPIC_DEFAULTS = { crease: 40, iterations: 6, exact: true };

const nx = (h: number) => (h % 3 === 2 ? h - 2 : h + 1);
const pv = (h: number) => (h % 3 === 0 ? h + 2 : h - 1);
const UV_EPS = 1e-5;
/** a collapse, relaxation or flip may turn no triangle further than this (cosine) */
const MIN_COS = 0.5;
const RING = 1024;
/** features may take at most this share of the vertices asked for, else seams and then creases are let go */
const FEATURE_SHARE = 0.5;

/** The squared distance from p to the segment ab, and where on it (0 at a, 1 at b). */
function segment2(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): [number, number] {
  const dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px, qy = ay + dy * t - py, qz = az + dz * t - pz;
  return [qx * qx + qy * qy + qz * qz, t];
}

/**
 * Each corner's opposite (the same edge in the neighbouring triangle, the
 * other way round), −1 on an open border; an edge with more than two
 * triangles, or two the same way round, has none and is locked.
 */
function pairUp(T: ArrayLike<number>, nv: number): { opp: Int32Array; lock: Uint8Array } {
  const { edges, faceEdge } = uniqueEdges(T, nv);
  const ne = edges.length / 2;
  const first = new Int32Array(ne).fill(-1), second = new Int32Array(ne).fill(-1), count = new Uint32Array(ne);
  for (let c = 0; c < T.length; c++) { const e = faceEdge[c]; if (count[e] === 0) first[e] = c; else if (count[e] === 1) second[e] = c; count[e]++; }
  const opp = new Int32Array(T.length).fill(-1), lock = new Uint8Array(T.length);
  for (let c = 0; c < T.length; c++) {
    const e = faceEdge[c];
    if (count[e] === 1) continue;
    if (count[e] === 2 && T[first[e]] !== T[second[e]]) { opp[first[e]] = second[e]; opp[second[e]] = first[e]; continue; }
    lock[c] = 1;
  }
  return { opp, lock };
}

/** The surface the remeshed vertices are put back on: the model's own (maybe bent) mesh, its features and patches. */
class Reference {
  readonly m: RMesh;
  readonly P: Float64Array;
  readonly T: Uint32Array;
  readonly opp: Int32Array;
  /** per corner (its edge to the next): 0 none, 1 a feature, 2 locked (more than two triangles) */
  readonly feat: Uint8Array;
  readonly patch: Int32Array;
  readonly faces: TriangleIndex;
  /** per feature edge: one of its corners, and the two patches either side (lower first; −1 for none) */
  readonly segs: Int32Array;
  readonly segA: Int32Array;
  readonly segB: Int32Array;
  readonly segIndex: TriangleIndex;
  readonly vf: { start: Uint32Array; faces: Uint32Array };
  // the query in hand
  private qx = 0; private qy = 0; private qz = 0; private qp = 0; private qa = 0; private qb = 0;
  readonly w = new Float64Array(3);
  /** the point found */
  x = 0; y = 0; z = 0;
  /** where on the segment found */
  t = 0;

  /** what is kept as a feature besides material and part borders and open borders */
  readonly keep: { seams: boolean; creases: boolean };
  /** vertices where features meet or end (held), and the features' whole length: what they would take of the count */
  corners = 0;
  featureLength = 0;

  constructor(m: RMesh, crease: number, keep: { seams: boolean; creases: boolean }, fixed?: Uint8Array) {
    this.m = m;
    this.keep = keep;
    const P = this.P = m.positions, T = this.T = m.triangles;
    const nv = P.length / 3, nf = T.length / 3;
    const { opp, lock } = pairUp(T, nv);
    this.opp = opp;
    const N = faceNormals(P, T), UV = m.uvs;
    const cos = Math.cos((crease * Math.PI) / 180);
    const feat = this.feat = new Uint8Array(T.length);
    const uvDiffer = (c: number, d: number) => Math.abs(UV![c * 2] - UV![d * 2]) > UV_EPS || Math.abs(UV![c * 2 + 1] - UV![d * 2 + 1]) > UV_EPS;
    for (let h = 0; h < T.length; h++) {
      const o = opp[h];
      if (o < 0) { feat[h] = lock[h] || (fixed?.[T[h]] && fixed[T[nx(h)]]) ? 2 : 1; continue; }
      if (o < h) { feat[h] = feat[o]; continue; }
      const f = (h / 3) | 0, g = (o / 3) | 0;
      let on = m.material[f] !== m.material[g] || m.group[f] !== m.group[g];
      if (!on && keep.creases) on = N[f * 3] * N[g * 3] + N[f * 3 + 1] * N[g * 3 + 1] + N[f * 3 + 2] * N[g * 3 + 2] < cos;
      // the edge's start is corner h of f and the end of o in g; its end the start of o
      if (!on && UV && keep.seams) on = uvDiffer(h, nx(o)) || uvDiffer(nx(h), o);
      feat[h] = on ? 1 : 0;
    }
    // patches: the triangles joined across edges that are no feature
    const root = Int32Array.from({ length: nf }, (_, i) => i);
    const find = (x: number) => { while (root[x] !== x) { root[x] = root[root[x]]; x = root[x]; } return x; };
    for (let h = 0; h < T.length; h++) {
      const o = opp[h];
      if (o < h || feat[h]) continue;
      const a = find((h / 3) | 0), b = find((o / 3) | 0);
      if (a !== b) root[a < b ? b : a] = a < b ? a : b;
    }
    const label = new Int32Array(nf).fill(-1);
    this.patch = new Int32Array(nf);
    let np = 0;
    for (let f = 0; f < nf; f++) { const r = find(f); if (label[r] < 0) label[r] = np++; this.patch[f] = label[r]; }
    this.faces = new TriangleIndex({ positions: P as unknown as Float32Array, triangles: T });
    const segs: number[] = [];
    for (let h = 0; h < T.length; h++) if (feat[h] === 1 && (opp[h] < 0 || opp[h] > h)) segs.push(h);
    this.segs = Int32Array.from(segs);
    this.segA = new Int32Array(segs.length); this.segB = new Int32Array(segs.length);
    const st = new Uint32Array(segs.length * 3);
    segs.forEach((h, s) => {
      const pa = this.patch[(h / 3) | 0], pb = opp[h] >= 0 ? this.patch[(opp[h] / 3) | 0] : -1;
      this.segA[s] = Math.min(pa, pb); this.segB[s] = Math.max(pa, pb);
      st[s * 3] = T[h]; st[s * 3 + 1] = T[nx(h)]; st[s * 3 + 2] = T[nx(h)];
    });
    this.segIndex = new TriangleIndex({ positions: P as unknown as Float32Array, triangles: st });
    this.vf = vertexFaceTable(T, nv);
    const at = new Uint32Array(nv);
    for (let h = 0; h < T.length; h++) {
      if (!feat[h] || (opp[h] >= 0 && opp[h] < h)) continue;
      at[T[h]]++; at[T[nx(h)]]++;
      const a = T[h] * 3, b = T[nx(h)] * 3;
      this.featureLength += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
    }
    for (let v = 0; v < nv; v++) if (at[v] && at[v] !== 2) this.corners++;
    // the feature edges at every vertex
    const start = this.segStart = new Uint32Array(nv + 1);
    for (const h of segs) { start[T[h] + 1]++; start[T[nx(h)] + 1]++; }
    for (let v = 0; v < nv; v++) start[v + 1] += start[v];
    const fill = start.slice(0, nv);
    this.segOf = new Int32Array(segs.length * 2);
    segs.forEach((h, s) => { this.segOf[fill[T[h]]++] = s; this.segOf[fill[T[nx(h)]]++] = s; });
  }

  /** a squared distance that is as good as none (set from the spacing) */
  eps2 = 0;
  readonly segStart: Uint32Array;
  readonly segOf: Int32Array;

  /** A feature edge at the model's vertex r between patches a ≤ b, or −1. */
  segAt(r: number, a: number, b: number): number {
    if (r >= this.segStart.length - 1) return -1;
    for (let i = this.segStart[r]; i < this.segStart[r + 1]; i++) { const s = this.segOf[i]; if (this.segA[s] === a && this.segB[s] === b) return s; }
    return -1;
  }

  /** A triangle of patch p at the model's vertex r, or −1. */
  faceAt(r: number, p: number): number {
    const { start, faces } = this.vf;
    if (r >= start.length - 1) return -1;
    for (let i = start[r]; i < start[r + 1]; i++) if (this.patch[faces[i]] === p) return faces[i];
    return -1;
  }

  /** A triangle of patch p beside feature edge s, or −1. */
  faceBeside(s: number, p: number): number {
    const e = this.segs[s], o = this.opp[e];
    return this.patch[(e / 3) | 0] === p ? (e / 3) | 0 : o >= 0 && this.patch[(o / 3) | 0] === p ? (o / 3) | 0 : -1;
  }

  private faceDist = (f: number): number => {
    if (this.patch[f] !== this.qp) return Infinity;
    const P = this.P, T = this.T, a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    return pointTriangle2(this.qx, this.qy, this.qz, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]);
  };

  private segDist = (s: number): number => {
    if (this.segA[s] !== this.qa || this.segB[s] !== this.qb) return Infinity;
    const P = this.P, h = this.segs[s], a = this.T[h] * 3, b = this.T[nx(h)] * 3;
    return segment2(this.qx, this.qy, this.qz, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2])[0];
  };

  /** The point of patch `p` nearest (x, y, z), `seed` a triangle of it near there (or −1): its triangle (−1 for none), the point in x, y, z, its corner weights in w. */
  onPatch(x: number, y: number, z: number, p: number, seed: number): number {
    this.qx = x; this.qy = y; this.qz = z; this.qp = p;
    let within = Infinity, r: { face: number; d2: number } | null = null;
    if (seed >= 0) {
      const d = this.faceDist(seed);
      // on the seed itself: nothing is nearer
      if (d <= this.eps2) r = { face: seed, d2: d };
      else if (d < Infinity) within = Math.sqrt(d) * (1 + 1e-9) + 1e-12;
    }
    if (!r) r = this.faces.nearest(x, y, z, this.faceDist, within);
    if (!r && within < Infinity) r = { face: seed, d2: 0 };
    if (!r) r = this.faces.nearest(x, y, z, this.faceDist);
    if (!r) return -1;
    const f = r.face, P = this.P, T = this.T, a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3, w = this.w;
    closestBary(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2], w);
    this.x = w[0] * P[a] + w[1] * P[b] + w[2] * P[c];
    this.y = w[0] * P[a + 1] + w[1] * P[b + 1] + w[2] * P[c + 1];
    this.z = w[0] * P[a + 2] + w[1] * P[b + 2] + w[2] * P[c + 2];
    return f;
  }

  /** The point nearest (x, y, z) on the feature edges between patches a ≤ b: the edge (index into segs, −1 for none), the point in x, y, z, where on it in t. */
  onFeature(x: number, y: number, z: number, a: number, b: number, seed: number): number {
    this.qx = x; this.qy = y; this.qz = z; this.qa = a; this.qb = b;
    let within = Infinity, r: { face: number; d2: number } | null = null;
    if (seed >= 0) {
      const d = this.segDist(seed);
      if (d <= this.eps2) r = { face: seed, d2: d };
      else if (d < Infinity) within = Math.sqrt(d) * (1 + 1e-9) + 1e-12;
    }
    if (!r) r = this.segIndex.nearest(x, y, z, this.segDist, within);
    if (!r && within < Infinity) r = { face: seed, d2: 0 };
    if (!r) r = this.segIndex.nearest(x, y, z, this.segDist);
    if (!r) return -1;
    const s = r.face, P = this.P, h = this.segs[s], i = this.T[h] * 3, j = this.T[nx(h)] * 3;
    const t = this.t = segment2(x, y, z, P[i], P[i + 1], P[i + 2], P[j], P[j + 1], P[j + 2])[1];
    this.x = P[i] + (P[j] - P[i]) * t; this.y = P[i + 1] + (P[j + 1] - P[i + 1]) * t; this.z = P[i + 2] + (P[j + 2] - P[i + 2]) * t;
    return s;
  }
}

/**
 * The mesh being remeshed, as a corner table: triangle f's corners are
 * 3f..3f+2, corner h also standing for its edge to the next corner, `opp`
 * the same edge in the neighbouring triangle. Triangles and vertices taken
 * away are only marked; the output leaves them out.
 */
class Work {
  readonly ref: Reference;
  nv = 0; nf = 0;
  /** vertices there are, a copy made at a pinch (two fans meeting at one point) not counted */
  count = 0;
  P: Float64Array; vc: Int32Array; vtype: Uint8Array; vdead: Uint8Array; seed: Int32Array; weld: Int32Array; mark: Int32Array;
  T: Int32Array; opp: Int32Array; feat: Uint8Array; patch: Int32Array; fdead: Uint8Array;
  private stamp = 0;
  private ringA = new Int32Array(RING); private ringB = new Int32Array(RING); private ringC = new Int32Array(RING);
  /** after circ(): the neighbour along the open border coming in, or −1 */
  extra = -1;

  constructor(ref: Reference, want: number, crease: number) {
    this.ref = ref;
    const m = ref.m, nv = m.positions.length / 3, nf = m.triangles.length / 3;
    const capV = Math.ceil(Math.max(nv, want) * 1.3) + 64, capF = Math.ceil(Math.max(nf, want * 2) * 1.3) + 64;
    this.P = new Float64Array(capV * 3); this.P.set(m.positions);
    this.vc = new Int32Array(capV).fill(-1); this.vtype = new Uint8Array(capV); this.vdead = new Uint8Array(capV);
    this.seed = new Int32Array(capV).fill(-1); this.weld = new Int32Array(capV).fill(-1); this.mark = new Int32Array(capV);
    this.T = new Int32Array(capF * 3); this.T.set(m.triangles);
    this.opp = new Int32Array(capF * 3).fill(-1); this.opp.set(ref.opp);
    this.feat = new Uint8Array(capF * 3); this.feat.set(ref.feat);
    this.patch = new Int32Array(capF); this.patch.set(ref.patch);
    this.fdead = new Uint8Array(capF);
    this.nv = nv; this.nf = nf; this.count = nv;
    const T = this.T, opp = this.opp, feat = this.feat;
    // one fan per vertex: where fans meet at a point only, each further fan gets a copy of the vertex, held in place
    const seen = new Uint8Array(nf * 3), { start, faces } = ref.vf;
    const fan: number[] = [];
    for (let v = 0; v < nv; v++) {
      let fans = 0;
      for (let i = start[v]; i < start[v + 1]; i++) {
        const f = faces[i];
        const isV = (x: number) => T[x] === v || this.weld[T[x]] === v;
        const c = isV(f * 3) ? f * 3 : isV(f * 3 + 1) ? f * 3 + 1 : f * 3 + 2;
        if (seen[c]) continue;
        fan.length = 0;
        let h = c, closed = false;
        for (let n = 0; n < 100000; n++) {
          seen[h] = 1; fan.push(h);
          const o = opp[pv(h)];
          if (o < 0) break;
          if (o === c) { closed = true; break; }
          h = o;
        }
        if (!closed) for (let o = opp[c], n = 0; o >= 0 && n < 100000; n++) { h = nx(o); if (seen[h]) break; seen[h] = 1; fan.push(h); o = opp[h]; }
        let u = v;
        if (fans++ > 0) {
          u = this.newVertex(this.P[v * 3], this.P[v * 3 + 1], this.P[v * 3 + 2]);
          this.weld[u] = v; this.vtype[u] = 2; this.vtype[v] = 2;
          for (const x of fan) T[x] = u;
        }
        this.vc[u] = c;
        this.seed[u] = (c / 3) | 0;
      }
    }
    // a vertex no triangle uses is left out
    for (let v = 0; v < nv; v++) if (this.vc[v] < 0) { this.vdead[v] = 1; this.count--; }
    // the vertices' kinds: none, one line of features through it, or held (features meet or end there, a pinch, a locked edge)
    const cnt = new Uint8Array(this.nv), ka = new Int32Array(this.nv).fill(-2), kb = new Int32Array(this.nv), held = new Uint8Array(this.nv);
    for (let h = 0; h < nf * 3; h++) {
      if (!feat[h]) continue;
      const o = opp[h];
      if (o >= 0 && o < h) continue;
      const a = T[h], b = T[nx(h)], pa = this.patch[(h / 3) | 0], pb = o >= 0 ? this.patch[(o / 3) | 0] : -1;
      const k0 = Math.min(pa, pb), k1 = Math.max(pa, pb);
      for (const v of [a, b]) {
        if (cnt[v] < 255) cnt[v]++;
        if (ka[v] === -2) { ka[v] = k0; kb[v] = k1; } else if (ka[v] !== k0 || kb[v] !== k1) held[v] = 1;
        if (feat[h] === 2) held[v] = 1;
      }
    }
    // a vertex on a line of features starts from one of the model's feature edges along it
    for (let v = 0; v < this.nv; v++) {
      if (this.vtype[v] === 2) continue;
      this.vtype[v] = cnt[v] === 0 ? 0 : cnt[v] === 2 && !held[v] ? 1 : 2;
      if (this.vtype[v] === 1) this.seed[v] = ref.segAt(v, ka[v], kb[v]);
    }
    // a line of features turning sharply (a border's corner, a seam's) is held there too
    const ring = this.ringA, P = this.P, cos = Math.cos((crease * Math.PI) / 180);
    for (let v = 0; v < this.nv; v++) {
      if (this.vtype[v] !== 1) continue;
      const k = this.lineEnds(v, ring);
      if (!k) { this.vtype[v] = 2; continue; }
      const [a, b] = k;
      const ax = P[a * 3] - P[v * 3], ay = P[a * 3 + 1] - P[v * 3 + 1], az = P[a * 3 + 2] - P[v * 3 + 2];
      const bx = P[b * 3] - P[v * 3], by = P[b * 3 + 1] - P[v * 3 + 1], bz = P[b * 3 + 2] - P[v * 3 + 2];
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
      // straight on: the two edges opposite ways (cosine −1)
      if (!(la > 0 && lb > 0) || -(ax * bx + ay * by + az * bz) / (la * lb) < cos) this.vtype[v] = 2;
    }
  }

  /** The two vertices next to v along its line of features, or null when it hasn't exactly two. */
  lineEnds(v: number, ring: Int32Array): [number, number] | null {
    const n = this.circ(v, ring), extra = this.extra;
    if (n <= 0) return null;
    let a = -1, b = -1, more = false;
    const take = (w: number) => { if (a < 0) a = w; else if (b < 0) b = w; else more = true; };
    for (let i = 0; i < n; i++) if (this.feat[ring[i]]) take(this.T[nx(ring[i])]);
    if (extra >= 0) take(extra);
    return a >= 0 && b >= 0 && !more ? [a, b] : null;
  }

  private growV(n: number) {
    const cap = this.vc.length;
    if (n <= cap) return;
    const c = Math.ceil(Math.max(n, cap * 1.5));
    const g = <A extends Float64Array | Int32Array | Uint8Array>(a: A, w: number, fill = 0): A => { const b = new (a.constructor as new (n: number) => A)(c * w); b.set(a); if (fill) b.fill(fill, a.length); return b; };
    this.P = g(this.P, 3); this.vc = g(this.vc, 1, -1); this.vtype = g(this.vtype, 1); this.vdead = g(this.vdead, 1);
    this.seed = g(this.seed, 1, -1); this.weld = g(this.weld, 1, -1); this.mark = g(this.mark, 1);
  }

  private growF(n: number) {
    const cap = this.patch.length;
    if (n <= cap) return;
    const c = Math.ceil(Math.max(n, cap * 1.5));
    const g = <A extends Int32Array | Uint8Array>(a: A, w: number, fill = 0): A => { const b = new (a.constructor as new (n: number) => A)(c * w); b.set(a); if (fill) b.fill(fill, a.length); return b; };
    this.T = g(this.T, 3); this.opp = g(this.opp, 3, -1); this.feat = g(this.feat, 3); this.patch = g(this.patch, 1); this.fdead = g(this.fdead, 1);
  }

  newVertex(x: number, y: number, z: number): number {
    this.growV(this.nv + 1);
    const v = this.nv++;
    this.P[v * 3] = x; this.P[v * 3 + 1] = y; this.P[v * 3 + 2] = z;
    this.vtype[v] = 0; this.vdead[v] = 0; this.seed[v] = -1; this.weld[v] = -1; this.vc[v] = -1;
    return v;
  }

  private newFace(): number {
    this.growF(this.nf + 1);
    this.fdead[this.nf] = 0;
    return this.nf++;
  }

  private setFace(f: number, a: number, b: number, c: number, patch: number) {
    this.T[f * 3] = a; this.T[f * 3 + 1] = b; this.T[f * 3 + 2] = c; this.patch[f] = patch;
  }

  /** corner h's edge opposite e (or an open border), flagged `fl` */
  private link(h: number, e: number, fl: number) {
    this.opp[h] = e; this.feat[h] = e < 0 ? Math.max(1, fl) : fl;
    if (e >= 0) { this.opp[e] = h; this.feat[e] = fl; }
  }

  len2(h: number): number {
    const P = this.P, a = this.T[h] * 3, b = this.T[nx(h)] * 3;
    const dx = P[a] - P[b], dy = P[a + 1] - P[b + 1], dz = P[a + 2] - P[b + 2];
    return dx * dx + dy * dy + dz * dz;
  }

  /** The corners (edges going out) round vertex v into `out`; −1 if more than fit. Sets `extra`. */
  circ(v: number, out: Int32Array): number {
    const opp = this.opp, T = this.T;
    const h0 = this.vc[v];
    this.extra = -1;
    if (h0 < 0) return 0;
    let n = 0, h = h0, open = false;
    for (;;) {
      if (n >= out.length) return -1;
      out[n++] = h;
      const p = pv(h), o = opp[p];
      if (o < 0) { this.extra = T[p]; open = true; break; }
      if (o === h0) break;
      h = o;
    }
    if (open) for (let o = opp[h0]; o >= 0;) {
      if (n >= out.length) return -1;
      h = nx(o); out[n++] = h; o = opp[h];
    }
    return n;
  }

  valence(v: number): number {
    const n = this.circ(v, this.ringC);
    return n < 0 ? RING : n + (this.extra >= 0 ? 1 : 0);
  }

  /** The cross product of triangle f's sides with vertex v at (x, y, z) (v = −1: as it is). */
  private cross(f: number, v: number, x: number, y: number, z: number, out: Float64Array, o: number) {
    const P = this.P, T = this.T;
    let ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number;
    const a = T[f * 3], b = T[f * 3 + 1], c = T[f * 3 + 2];
    if (a === v) { ax = x; ay = y; az = z; } else { ax = P[a * 3]; ay = P[a * 3 + 1]; az = P[a * 3 + 2]; }
    if (b === v) { bx = x; by = y; bz = z; } else { bx = P[b * 3]; by = P[b * 3 + 1]; bz = P[b * 3 + 2]; }
    if (c === v) { cx = x; cy = y; cz = z; } else { cx = P[c * 3]; cy = P[c * 3 + 1]; cz = P[c * 3 + 2]; }
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    out[o] = uy * wz - uz * wy; out[o + 1] = uz * wx - ux * wz; out[o + 2] = ux * wy - uy * wx;
  }

  private cr = new Float64Array(6);
  /** Whether triangle f, vertex v moved to (x, y, z), keeps facing about as it did and keeps some area. */
  private keeps(f: number, v: number, x: number, y: number, z: number, minArea2: number): boolean {
    const c = this.cr;
    this.cross(f, -1, 0, 0, 0, c, 0);
    this.cross(f, v, x, y, z, c, 3);
    const n0 = c[0] * c[0] + c[1] * c[1] + c[2] * c[2], n1 = c[3] * c[3] + c[4] * c[4] + c[5] * c[5];
    if (n1 <= minArea2) return false;
    if (n0 <= minArea2) return true;
    const d = c[0] * c[3] + c[1] * c[4] + c[2] * c[5];
    return d > MIN_COS * Math.sqrt(n0 * n1);
  }

  minArea2 = 0;

  /**
   * Where on the model to start looking for new vertex m, made on edge h
   * (of triangle f) at its end v: v's own start if it is the same kind, else
   * the model's triangle or feature edge at v that m belongs to; undefined
   * if none is found.
   */
  private seedNear(v: number, m: number, f: number, h: number): number | undefined {
    const ref = this.ref, tv = this.vtype[v], tm = this.vtype[m], s = this.seed[v];
    if (tm === 0) {
      const p = this.patch[f];
      if (tv === 0) return s >= 0 && ref.patch[s] === p ? s : undefined;
      if (tv === 1) { const g = s >= 0 ? ref.faceBeside(s, p) : -1; return g >= 0 ? g : undefined; }
      const g = ref.faceAt(this.weld[v] >= 0 ? this.weld[v] : v, p);
      return g >= 0 ? g : undefined;
    }
    if (tv === 1) return s >= 0 ? s : undefined;
    if (tv === 2) {
      // m's line: the patches either side of the edge it splits
      const o = this.opp[h], pa = this.patch[f], pb = o >= 0 ? this.patch[(o / 3) | 0] : -1;
      const g = ref.segAt(this.weld[v] >= 0 ? this.weld[v] : v, Math.min(pa, pb), Math.max(pa, pb));
      return g >= 0 ? g : undefined;
    }
    return undefined;
  }

  // ---------- split ----------

  /**
   * Splits edge h (a → b, triangle (a, b, c)) at its middle m: the triangle
   * keeps its corners' places as (a, m, c) and (m, b, c) is added, and so on
   * the other side; false when it can't be split.
   */
  split(h: number): boolean {
    const T = this.T, opp = this.opp, feat = this.feat;
    if (feat[h] === 2) return false;
    const f = (h / 3) | 0, hb = nx(h), a = T[h], b = T[hb], c = T[pv(h)];
    const o = opp[h], fe = feat[h];
    if (o >= 0 && T[pv(o)] === c) return false;
    const e1 = opp[hb], fl1 = feat[hb];
    const P = this.P;
    const mv = this.newVertex(0.5 * (P[a * 3] + P[b * 3]), 0.5 * (P[a * 3 + 1] + P[b * 3 + 1]), 0.5 * (P[a * 3 + 2] + P[b * 3 + 2]));
    this.count++;
    this.vtype[mv] = fe ? 1 : 0;
    const f2 = this.newFace();
    this.seed[mv] = this.seedNear(a, mv, f, h) ?? this.seedNear(b, mv, f, h) ?? -1;
    this.T[hb] = mv;
    this.setFace(f2, mv, b, c, this.patch[f]);
    this.link(f2 * 3 + 1, e1, fl1);
    this.link(hb, f2 * 3 + 2, 0);
    this.vc[a] = h; this.vc[mv] = hb; this.vc[b] = f2 * 3 + 1;
    if (o >= 0) {
      const ob = nx(o), d = this.T[pv(o)];
      const e3 = this.opp[ob], fl3 = this.feat[ob];
      const g2 = this.newFace();
      this.T[ob] = mv;
      this.setFace(g2, mv, a, d, this.patch[(o / 3) | 0]);
      this.link(g2 * 3 + 1, e3, fl3);
      this.link(ob, g2 * 3 + 2, 0);
      this.link(h, g2 * 3, fe);
      this.link(f2 * 3, o, fe);
    } else {
      this.link(h, -1, 1); this.link(f2 * 3, -1, 1);
    }
    return true;
  }

  /** Splits every edge longer than `hi`, the longest first, again until none is. */
  splitLong(hi: number, maxVertices = Infinity): number {
    const hi2 = hi * hi;
    let total = 0;
    for (let sweep = 0; sweep < 64; sweep++) {
      const hs: number[] = [], ls: number[] = [];
      for (let f = 0; f < this.nf; f++) {
        if (this.fdead[f]) continue;
        for (let k = 0; k < 3; k++) {
          const h = f * 3 + k, o = this.opp[h];
          if ((o >= 0 && o < h) || this.feat[h] === 2) continue;
          const l = this.len2(h);
          if (l > hi2) { hs.push(h); ls.push(l); }
        }
      }
      if (!hs.length) break;
      const order = Uint32Array.from(hs.keys()).sort((i, j) => ls[j] - ls[i]);
      const ends = Int32Array.from(hs, (h) => this.T[nx(h)]);
      const starts = Int32Array.from(hs, (h) => this.T[h]);
      let n = 0;
      for (const i of order) {
        const h = hs[i];
        // still the same edge, still long (a split beside it may have changed it)
        if (this.T[h] !== starts[i] || this.T[nx(h)] !== ends[i] || this.len2(h) <= hi2) continue;
        if (this.count >= maxVertices) return total + n;
        if (this.split(h)) n++;
      }
      total += n;
      if (!n) break;
    }
    return total;
  }

  // ---------- collapse ----------

  private ringN(buf: Int32Array, n: number, extra: number, i: number): number { return i < n ? this.T[nx(buf[i])] : extra; }

  /** Collapses edge h (into its middle, or into the end that has to stay), if that keeps the mesh sound and no edge longer than `hi`. */
  collapse(h: number, hi: number): boolean {
    const T = this.T, opp = this.opp, feat = this.feat, vtype = this.vtype, P = this.P;
    if (feat[h] === 2) return false;
    const f = (h / 3) | 0, a = T[h], b = T[nx(h)], x = T[pv(h)];
    const o = opp[h], g = o >= 0 ? (o / 3) | 0 : -1, y = o >= 0 ? T[pv(o)] : -1;
    const ta = vtype[a], tb = vtype[b];
    if (ta === 2 && tb === 2) return false;
    let r: number, s: number, mid = false;
    if (!feat[h]) {
      if (ta && tb) return false;
      if (!ta && !tb) { mid = true; r = a; s = b; } else if (!ta) { r = a; s = b; } else { r = b; s = a; }
    } else if (ta === 2) { r = b; s = a; } else if (tb === 2) { r = a; s = b; } else { mid = true; r = a; s = b; }
    const hb = nx(h), hx = pv(h);
    if (feat[hb] === 2 || feat[hx] === 2 || (feat[hb] && feat[hx])) return false;
    const o1 = opp[hb], o2 = opp[hx];
    if (o1 < 0 && o2 < 0) return false;
    let o3 = -1, o4 = -1, ga = -1, gy = -1;
    if (o >= 0) {
      ga = nx(o); gy = pv(o);
      if (feat[ga] === 2 || feat[gy] === 2 || (feat[ga] && feat[gy])) return false;
      o3 = opp[ga]; o4 = opp[gy];
      if (o3 < 0 && o4 < 0) return false;
      if (x === y) return false;
    }
    const px = mid ? 0.5 * (P[a * 3] + P[b * 3]) : P[s * 3], py = mid ? 0.5 * (P[a * 3 + 1] + P[b * 3 + 1]) : P[s * 3 + 1], pz = mid ? 0.5 * (P[a * 3 + 2] + P[b * 3 + 2]) : P[s * 3 + 2];
    // the link condition: a and b share only the neighbours across the edge
    const R = this.ringA, S = this.ringB;
    const nr = this.circ(r, R), er = this.extra;
    if (nr < 0) return false;
    const ns = this.circ(s, S), es = this.extra;
    if (ns < 0) return false;
    const stamp = ++this.stamp, mark = this.mark;
    for (let i = 0; i <= nr; i++) { const w = this.ringN(R, nr, er, i); if (w >= 0) mark[w] = stamp; }
    let common = 0;
    for (let i = 0; i <= ns; i++) {
      const w = this.ringN(S, ns, es, i);
      if (w < 0 || mark[w] !== stamp) continue;
      if (w !== x && w !== y) return false;
      mark[w] = 0; common++;
    }
    if (common !== (o >= 0 ? 2 : 1)) return false;
    if (this.valence(x) <= 3 || (y >= 0 && this.valence(y) <= 3)) return false;
    // no edge too long, no triangle turned over
    const hi2 = hi * hi, ma = this.minArea2;
    for (let i = 0; i <= nr; i++) {
      const w = this.ringN(R, nr, er, i);
      if (w < 0 || w === s) continue;
      if ((P[w * 3] - px) ** 2 + (P[w * 3 + 1] - py) ** 2 + (P[w * 3 + 2] - pz) ** 2 > hi2) return false;
    }
    for (let i = 0; i < nr; i++) { const fr = (R[i] / 3) | 0; if (fr !== f && fr !== g && !this.keeps(fr, r, px, py, pz, ma)) return false; }
    if (mid) {
      for (let i = 0; i <= ns; i++) {
        const w = this.ringN(S, ns, es, i);
        if (w < 0 || w === r) continue;
        if ((P[w * 3] - px) ** 2 + (P[w * 3 + 1] - py) ** 2 + (P[w * 3 + 2] - pz) ** 2 > hi2) return false;
      }
      for (let i = 0; i < ns; i++) { const fs = (S[i] / 3) | 0; if (fs !== f && fs !== g && !this.keeps(fs, s, px, py, pz, ma)) return false; }
    }
    // done: r's triangles go to s, f and g go, their outer edges joined up
    for (let i = 0; i < nr; i++) { const fr = (R[i] / 3) | 0; if (fr !== f && fr !== g) T[R[i]] = s; }
    const join = (p: number, q: number, fl: number) => {
      const k = p < 0 || q < 0 ? 1 : fl;
      if (p >= 0) { opp[p] = q; feat[p] = k; }
      if (q >= 0) { opp[q] = p; feat[q] = k; }
    };
    join(o1, o2, feat[hb] | feat[hx]);
    if (o >= 0) join(o3, o4, feat[ga] | feat[gy]);
    this.fdead[f] = 1;
    if (g >= 0) this.fdead[g] = 1;
    this.vdead[r] = 1; this.vc[r] = -1; this.count--;
    P[s * 3] = px; P[s * 3 + 1] = py; P[s * 3 + 2] = pz;
    let vs = -1;
    for (let i = 0; i < nr && vs < 0; i++) { const fr = (R[i] / 3) | 0; if (fr !== f && fr !== g) vs = R[i]; }
    for (let i = 0; i < ns && vs < 0; i++) { const fs = (S[i] / 3) | 0; if (fs !== f && fs !== g) vs = S[i]; }
    this.vc[s] = vs;
    this.vc[x] = o1 >= 0 ? o1 : nx(o2);
    if (y >= 0) this.vc[y] = o3 >= 0 ? o3 : nx(o4);
    return true;
  }

  /** Collapses edges shorter than `lo`, again until none can be. */
  collapseShort(lo: number, hi: number): number {
    const lo2 = lo * lo;
    let total = 0;
    for (let sweep = 0; sweep < 12; sweep++) {
      let n = 0;
      for (let f = 0; f < this.nf; f++) {
        if (this.fdead[f]) continue;
        for (let k = 0; k < 3; k++) {
          const h = f * 3 + k, o = this.opp[h];
          if (o >= 0 && o < h) continue;
          if (this.len2(h) < lo2 && this.collapse(h, hi)) { n++; break; }
        }
      }
      total += n;
      if (!n) break;
    }
    return total;
  }

  // ---------- flip ----------

  /** Flips edges so vertices come nearer six neighbours (four on an open border). */
  flipEdges(): number {
    const nv = this.nv, T = this.T, opp = this.opp, feat = this.feat;
    const val = new Int32Array(nv), open = new Uint8Array(nv);
    for (let f = 0; f < this.nf; f++) {
      if (this.fdead[f]) continue;
      for (let k = 0; k < 3; k++) { const h = f * 3 + k; val[T[h]]++; if (opp[h] < 0) { open[T[h]] = 1; open[T[nx(h)]] = 1; } }
    }
    for (let v = 0; v < nv; v++) if (open[v]) val[v]++;
    const goal = (v: number) => (open[v] ? 4 : 6);
    const c = new Float64Array(12);
    let n = 0;
    for (let f = 0; f < this.nf; f++) {
      if (this.fdead[f]) continue;
      for (let k = 0; k < 3; k++) {
        const h = f * 3 + k, o = opp[h];
        if (o < h || feat[h]) continue;
        const a = T[h], b = T[nx(h)], x = T[pv(h)], y = T[pv(o)];
        if (x === y || val[a] <= 3 || val[b] <= 3) continue;
        const before = Math.abs(val[a] - goal(a)) + Math.abs(val[b] - goal(b)) + Math.abs(val[x] - goal(x)) + Math.abs(val[y] - goal(y));
        const after = Math.abs(val[a] - 1 - goal(a)) + Math.abs(val[b] - 1 - goal(b)) + Math.abs(val[x] + 1 - goal(x)) + Math.abs(val[y] + 1 - goal(y));
        if (after >= before) continue;
        // x and y not already joined
        const nn = this.circ(x, this.ringC);
        if (nn < 0) continue;
        let joined = this.extra === y;
        for (let i = 0; i < nn && !joined; i++) if (T[nx(this.ringC[i])] === y) joined = true;
        if (joined) continue;
        // the two new triangles (a, y, x) and (y, b, x) face as the two old ones did, and don't fold
        const g = (o / 3) | 0, P = this.P;
        this.cross(f, -1, 0, 0, 0, c, 0); this.cross(g, -1, 0, 0, 0, c, 3);
        const tri = (p: number, q: number, r: number, at: number) => {
          const ux = P[q * 3] - P[p * 3], uy = P[q * 3 + 1] - P[p * 3 + 1], uz = P[q * 3 + 2] - P[p * 3 + 2];
          const wx = P[r * 3] - P[p * 3], wy = P[r * 3 + 1] - P[p * 3 + 1], wz = P[r * 3 + 2] - P[p * 3 + 2];
          c[at] = uy * wz - uz * wy; c[at + 1] = uz * wx - ux * wz; c[at + 2] = ux * wy - uy * wx;
        };
        tri(a, y, x, 6); tri(y, b, x, 9);
        const sx = c[0] + c[3], sy = c[1] + c[4], sz = c[2] + c[5];
        const l1 = Math.hypot(c[6], c[7], c[8]), l2 = Math.hypot(c[9], c[10], c[11]), ls = Math.hypot(sx, sy, sz);
        if (l1 * l1 <= this.minArea2 || l2 * l2 <= this.minArea2 || !(ls > 0)) continue;
        if ((c[6] * sx + c[7] * sy + c[8] * sz) < MIN_COS * l1 * ls || (c[9] * sx + c[10] * sy + c[11] * sz) < MIN_COS * l2 * ls) continue;
        if (c[6] * c[9] + c[7] * c[10] + c[8] * c[11] < MIN_COS * l1 * l2) continue;
        // flip: the quad a → y → b → x cut along y–x
        const hay = nx(o), hyb = pv(o), hbx = nx(h), hxa = pv(h);
        const eay = opp[hay], fay = feat[hay], eyb = opp[hyb], fyb = feat[hyb], ebx = opp[hbx], fbx = feat[hbx], exa = opp[hxa], fxa = feat[hxa];
        const pf = this.patch[f];
        this.setFace(f, a, y, x, pf); this.setFace(g, y, b, x, pf);
        this.link(f * 3, eay, fay); this.link(f * 3 + 1, g * 3 + 2, 0); this.link(f * 3 + 2, exa, fxa);
        this.link(g * 3, eyb, fyb); this.link(g * 3 + 1, ebx, fbx);
        this.vc[a] = f * 3; this.vc[y] = g * 3; this.vc[b] = g * 3 + 1; this.vc[x] = f * 3 + 2;
        val[a]--; val[b]--; val[x]++; val[y]++;
        n++;
        break;
      }
    }
    return n;
  }

  // ---------- relax and project ----------

  /** The patches either side of a feature through vertex v (from `ring`, n corners): lower in `ka`, higher in `kb`; false if none found. */
  private ka = 0; private kb = 0;
  private keyOf(ring: Int32Array, n: number): boolean {
    for (let i = 0; i < n; i++) {
      const h = ring[i];
      if (this.feat[h] !== 1) continue;
      const pa = this.patch[(h / 3) | 0], o = this.opp[h], pb = o >= 0 ? this.patch[(o / 3) | 0] : -1;
      this.ka = Math.min(pa, pb); this.kb = Math.max(pa, pb);
      return true;
    }
    return false;
  }

  /**
   * Where vertex v belongs on the model's surface from (x, y, z): on its
   * patch, or on its line of features. Returns the triangle or feature edge
   * found (−1 for none), the point in ref.x/y/z.
   */
  place(v: number, ring: Int32Array, n: number, x: number, y: number, z: number): number {
    const ref = this.ref;
    if (this.vtype[v] === 0) return ref.onPatch(x, y, z, this.patch[(this.vc[v] / 3) | 0], this.seed[v]);
    if (!this.keyOf(ring, n)) return -1;
    return ref.onFeature(x, y, z, this.ka, this.kb, this.seed[v]);
  }

  /** Moves vertex v to (x, y, z) if no triangle round it turns over or flattens. */
  private moveIfSound(v: number, ring: Int32Array, n: number, x: number, y: number, z: number): boolean {
    for (let i = 0; i < n; i++) if (!this.keeps((ring[i] / 3) | 0, v, x, y, z, this.minArea2)) return false;
    this.P[v * 3] = x; this.P[v * 3 + 1] = y; this.P[v * 3 + 2] = z;
    return true;
  }

  /** Every vertex moved towards the middle of its neighbours along the surface (along its line on a feature), and put back on the model's surface. */
  relax(): void {
    const P = this.P, T = this.T, ring = this.ringA, c = this.cr;
    for (let v = 0; v < this.nv; v++) {
      if (this.vdead[v] || this.vtype[v] === 2) continue;
      const n = this.circ(v, ring);
      if (n <= 0) continue;
      const extra = this.extra;
      let tx: number, ty: number, tz: number;
      const x0 = P[v * 3], y0 = P[v * 3 + 1], z0 = P[v * 3 + 2];
      if (this.vtype[v] === 0) {
        if (extra >= 0) continue;
        let cx = 0, cy = 0, cz = 0, nx_ = 0, ny = 0, nz = 0;
        for (let i = 0; i < n; i++) {
          const w = T[nx(ring[i])] * 3;
          cx += P[w]; cy += P[w + 1]; cz += P[w + 2];
          this.cross((ring[i] / 3) | 0, -1, 0, 0, 0, c, 0);
          nx_ += c[0]; ny += c[1]; nz += c[2];
        }
        cx = cx / n - x0; cy = cy / n - y0; cz = cz / n - z0;
        const l2 = nx_ * nx_ + ny * ny + nz * nz;
        if (l2 > 0) { const d = (cx * nx_ + cy * ny + cz * nz) / l2; cx -= d * nx_; cy -= d * ny; cz -= d * nz; }
        tx = x0 + cx; ty = y0 + cy; tz = z0 + cz;
      } else {
        const k = this.lineEnds(v, ring);
        if (!k) continue;
        const [a, b] = k;
        tx = 0.5 * (P[a * 3] + P[b * 3]); ty = 0.5 * (P[a * 3 + 1] + P[b * 3 + 1]); tz = 0.5 * (P[a * 3 + 2] + P[b * 3 + 2]);
      }
      const at = this.place(v, ring, n, tx, ty, tz);
      if (at < 0) continue;
      const ref = this.ref;
      if (this.moveIfSound(v, ring, n, ref.x, ref.y, ref.z)) this.seed[v] = at;
      else {
        // halfway, then only back onto the surface
        const hx = 0.5 * (x0 + tx), hy = 0.5 * (y0 + ty), hz = 0.5 * (z0 + tz);
        const at2 = this.place(v, ring, n, hx, hy, hz);
        if (at2 >= 0 && this.moveIfSound(v, ring, n, ref.x, ref.y, ref.z)) { this.seed[v] = at2; continue; }
        const at3 = this.place(v, ring, n, x0, y0, z0);
        if (at3 >= 0 && this.moveIfSound(v, ring, n, ref.x, ref.y, ref.z)) this.seed[v] = at3;
      }
    }
  }

  // ---------- the count exactly ----------

  /** Splits the longest edges or collapses the shortest until there are `want` vertices. */
  exactly(want: number, hi: number): void {
    for (let round = 0; round < 6 && this.count !== want; round++) {
      const more = this.count < want, k = Math.abs(want - this.count);
      const hs: number[] = [], ls: number[] = [];
      for (let f = 0; f < this.nf; f++) {
        if (this.fdead[f]) continue;
        for (let j = 0; j < 3; j++) {
          const h = f * 3 + j, o = this.opp[h];
          if ((o >= 0 && o < h) || this.feat[h] === 2) continue;
          hs.push(h); ls.push(this.len2(h));
        }
      }
      if (!hs.length) return;
      const sorted = Float64Array.from(ls).sort();
      const take = Math.min(hs.length - 1, more ? k * 2 + 16 : k * (4 + round * 4) + 64);
      const cut = more ? sorted[hs.length - 1 - take] : sorted[take];
      const pick: number[] = [];
      for (let i = 0; i < hs.length; i++) if (more ? ls[i] >= cut : ls[i] <= cut) pick.push(i);
      pick.sort((i, j) => (more ? ls[j] - ls[i] : ls[i] - ls[j]));
      const ends = pick.map((i) => [this.T[hs[i]], this.T[nx(hs[i])]]);
      for (let q = 0; q < pick.length && this.count !== want; q++) {
        const h = hs[pick[q]], f = (h / 3) | 0;
        if (this.fdead[f] || this.T[h] !== ends[q][0] || this.T[nx(h)] !== ends[q][1]) continue;
        if (more) this.split(h); else this.collapse(h, hi * (1 + round * 0.25));
      }
    }
  }

  // ---------- out ----------

  /** The remeshed surface, every corner's UV, normal and place on the model read from the model's surface on its own side of any seam. */
  output(vertexMap?: Int32Array): RMesh {
    const ref = this.ref, rm = ref.m, RT = ref.T, RP = ref.P;
    const nv = this.nv, P = this.P, T = this.T;
    // every vertex put back on the surface where it is (each one: its triangle and weights, or its feature edge and where on it)
    const at = new Int32Array(nv).fill(-1), w = new Float64Array(nv * 3), tOn = new Float64Array(nv);
    const ring = this.ringA;
    for (let v = 0; v < nv; v++) {
      if (this.vdead[v] || this.vtype[v] === 2) continue;
      const n = this.circ(v, ring);
      if (n <= 0) continue;
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      const a = this.place(v, ring, n, x, y, z);
      if (a < 0) continue;
      this.moveIfSound(v, ring, n, ref.x, ref.y, ref.z);
      // what the vertex holds is where it is now (the move may have been refused)
      const b = this.place(v, ring, n, P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      at[v] = b;
      if (this.vtype[v] === 0) { w[v * 3] = ref.w[0]; w[v * 3 + 1] = ref.w[1]; w[v * 3 + 2] = ref.w[2]; } else tOn[v] = ref.t;
    }
    const map = new Int32Array(nv).fill(-1);
    let k = 0;
    for (let v = 0; v < nv; v++) if (!this.vdead[v] && this.weld[v] < 0) map[v] = k++;
    for (let v = 0; v < nv; v++) if (this.weld[v] >= 0) map[v] = map[this.weld[v]];
    if (vertexMap) vertexMap.set(map.subarray(0, vertexMap.length));
    const positions = new Float64Array(k * 3);
    for (let v = 0; v < nv; v++) if (!this.vdead[v] && this.weld[v] < 0) positions.set(P.subarray(v * 3, v * 3 + 3), map[v] * 3);
    const faces: number[] = [];
    for (let f = 0; f < this.nf; f++) if (!this.fdead[f]) faces.push(f);
    const n = faces.length;
    const RUV = rm.uvs, RN = rm.normals, RPar = rm.parent, RB = rm.bary;
    const out: RMesh = {
      positions, triangles: new Uint32Array(n * 3), material: new Int32Array(n), group: new Int32Array(n),
      uvs: RUV ? new Float32Array(n * 6) : null, normals: RN ? new Float32Array(n * 9) : null,
      parent: RPar ? new Int32Array(n) : null, bary: RPar && RB ? new Float64Array(n * 9) : null,
    };
    const candF: number[] = [], candW: number[] = [];
    const lam = [0, 0, 0], ex = new Float64Array(6);
    const { start, faces: around } = ref.vf;
    for (let i = 0; i < n; i++) {
      const f = faces[i], p = this.patch[f];
      for (let c = 0; c < 3; c++) out.triangles[i * 3 + c] = map[T[f * 3 + c]];
      // the triangle's middle on the model: its side of any seam, its material, part and parent
      let sd = -1;
      for (let c = 0; c < 3 && sd < 0; c++) { const v = T[f * 3 + c]; if (this.vtype[v] === 0 && at[v] >= 0) sd = at[v]; }
      // all three corners on features: a triangle of this patch at one of them
      for (let c = 0; c < 3 && sd < 0; c++) {
        const v = T[f * 3 + c];
        if (this.vtype[v] === 1 && at[v] >= 0) sd = ref.faceBeside(at[v], p);
        else if (this.vtype[v] === 2) sd = ref.faceAt(this.weld[v] >= 0 ? this.weld[v] : v, p);
      }
      const a0 = T[f * 3] * 3, b0 = T[f * 3 + 1] * 3, c0 = T[f * 3 + 2] * 3;
      let gc = ref.onPatch((P[a0] + P[b0] + P[c0]) / 3, (P[a0 + 1] + P[b0 + 1] + P[c0 + 1]) / 3, (P[a0 + 2] + P[b0 + 2] + P[c0 + 2]) / 3, p, sd);
      if (gc < 0) gc = 0;
      out.material[i] = rm.material[gc]; out.group[i] = rm.group[gc];
      if (out.parent) out.parent[i] = RPar![gc];
      const ga = RT[gc * 3] * 3, gb = RT[gc * 3 + 1] * 3, gcc = RT[gc * 3 + 2] * 3;
      for (let c = 0; c < 3; c++) {
        const v = T[f * 3 + c], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
        // the corner's weights in the middle's triangle (beyond it, maybe)
        {
          const e0x = RP[gb] - RP[ga], e0y = RP[gb + 1] - RP[ga + 1], e0z = RP[gb + 2] - RP[ga + 2];
          const e1x = RP[gcc] - RP[ga], e1y = RP[gcc + 1] - RP[ga + 1], e1z = RP[gcc + 2] - RP[ga + 2];
          const qx = x - RP[ga], qy = y - RP[ga + 1], qz = z - RP[ga + 2];
          const d00 = e0x * e0x + e0y * e0y + e0z * e0z, d01 = e0x * e1x + e0y * e1y + e0z * e1z, d11 = e1x * e1x + e1y * e1y + e1z * e1z;
          const d20 = qx * e0x + qy * e0y + qz * e0z, d21 = qx * e1x + qy * e1y + qz * e1z, den = d00 * d11 - d01 * d01;
          if (den > 0) { lam[1] = (d11 * d20 - d01 * d21) / den; lam[2] = (d00 * d21 - d01 * d20) / den; lam[0] = 1 - lam[1] - lam[2]; } else { lam[0] = lam[1] = lam[2] = 1 / 3; }
        }
        // where the corner can read from: the triangles of this patch at its point of the surface
        candF.length = 0; candW.length = 0;
        const add = (g: number, w0: number, w1: number, w2: number) => { if (ref.patch[g] === p && candF.length < 64) { candF.push(g); candW.push(w0, w1, w2); } };
        const t = this.vtype[v];
        if (t === 0 && at[v] >= 0) add(at[v], w[v * 3], w[v * 3 + 1], w[v * 3 + 2]);
        else if (t === 1 && at[v] >= 0) {
          const e = ref.segs[at[v]], tt = tOn[v];
          for (const h of [e, ref.opp[e]]) {
            if (h < 0) continue;
            const wt = [0, 0, 0];
            // h runs from the segment's start (e's start) or its end (opposite way)
            const fromStart = h === e;
            wt[h % 3] = fromStart ? 1 - tt : tt; wt[nx(h) % 3] = fromStart ? tt : 1 - tt;
            add((h / 3) | 0, wt[0], wt[1], wt[2]);
          }
        } else if (t === 2) {
          const r = this.weld[v] >= 0 ? this.weld[v] : v;
          if (r < rm.positions.length / 3) for (let j = start[r]; j < start[r + 1]; j++) {
            const g = around[j];
            add(g, RT[g * 3] === r ? 1 : 0, RT[g * 3 + 1] === r ? 1 : 0, RT[g * 3 + 2] === r ? 1 : 0);
          }
        }
        if (!candF.length) {
          const g = ref.onPatch(x, y, z, p, gc);
          if (g >= 0) add(g, ref.w[0], ref.w[1], ref.w[2]);
          else add(gc, lam[0], lam[1], lam[2]);
        }
        // more than one (a seam through the point): the one whose UV runs on from the middle's
        let best = 0;
        if (candF.length > 1) {
          let bd = Infinity;
          for (let q = 0; q < candF.length; q++) {
            const g = candF[q];
            let d = 0;
            if (RUV) {
              for (let dd = 0; dd < 2; dd++) {
                let want = 0, got = 0;
                for (let j = 0; j < 3; j++) { want += lam[j] * RUV[gc * 6 + j * 2 + dd]; got += candW[q * 3 + j] * RUV[g * 6 + j * 2 + dd]; }
                d += (want - got) ** 2;
              }
            } else d = g === gc ? 0 : 1;
            if (d < bd) { bd = d; best = q; }
          }
        }
        const g = candF[best], w0 = candW[best * 3], w1 = candW[best * 3 + 1], w2 = candW[best * 3 + 2];
        if (out.uvs) for (let dd = 0; dd < 2; dd++) {
          out.uvs[i * 6 + c * 2 + dd] = w0 * RUV![g * 6 + dd] + w1 * RUV![g * 6 + 2 + dd] + w2 * RUV![g * 6 + 4 + dd];
          ex[c * 2 + dd] = lam[0] * RUV![gc * 6 + dd] + lam[1] * RUV![gc * 6 + 2 + dd] + lam[2] * RUV![gc * 6 + 4 + dd];
        }
        if (out.normals) {
          let ax = 0, ay = 0, az = 0;
          for (let j = 0; j < 3; j++) { const wj = j === 0 ? w0 : j === 1 ? w1 : w2; ax += wj * RN![g * 9 + j * 3]; ay += wj * RN![g * 9 + j * 3 + 1]; az += wj * RN![g * 9 + j * 3 + 2]; }
          const l = Math.hypot(ax, ay, az) || 1;
          out.normals[i * 9 + c * 3] = ax / l; out.normals[i * 9 + c * 3 + 1] = ay / l; out.normals[i * 9 + c * 3 + 2] = az / l;
        }
        if (out.bary) {
          const same = RPar![g] === out.parent![i];
          for (let d = 0; d < 3; d++) {
            let s = 0;
            if (same) s = w0 * RB![g * 9 + d] + w1 * RB![g * 9 + 3 + d] + w2 * RB![g * 9 + 6 + d];
            else for (let j = 0; j < 3; j++) s += lam[j] * RB![gc * 9 + j * 3 + d];
            out.bary[i * 9 + c * 3 + d] = s;
          }
        }
      }
      // seams not followed (too many): a corner whose UV jumps away from the triangle's middle (across a seam) takes the middle's UVs carried on, so the triangle doesn't spread across the picture
      if (out.uvs && !ref.keep.seams) {
        const span = Math.max(Math.hypot(ex[0] - ex[2], ex[1] - ex[3]), Math.hypot(ex[2] - ex[4], ex[3] - ex[5]), Math.hypot(ex[4] - ex[0], ex[5] - ex[1]));
        for (let c = 0; c < 3; c++) {
          const o = i * 6 + c * 2;
          if (Math.hypot(out.uvs[o] - ex[c * 2], out.uvs[o + 1] - ex[c * 2 + 1]) > span + 1e-6) { out.uvs[o] = ex[c * 2]; out.uvs[o + 1] = ex[c * 2 + 1]; }
        }
      }
    }
    return out;
  }
}

/** The mesh without triangles that use a vertex twice. */
function dropRepeats(m: RMesh): RMesh {
  const T = m.triangles, keep: number[] = [];
  for (let f = 0; f < T.length / 3; f++) if (T[f * 3] !== T[f * 3 + 1] && T[f * 3 + 1] !== T[f * 3 + 2] && T[f * 3] !== T[f * 3 + 2]) keep.push(f);
  return keep.length === T.length / 3 ? m : pickTriangles(m, keep);
}

/**
 * The surface remeshed with `target` vertices about evenly spaced
 * (`exact`: exactly that many), above or below the count it has. UVs,
 * shading normals, materials, parts and each triangle's place on the model
 * (`parent`, `bary`) are carried; feature edges are kept.
 */
export function isotropicRemesh(input: RMesh, target: number, opts: IsotropicOptions = {}): RMesh {
  const crease = opts.crease ?? ISOTROPIC_DEFAULTS.crease, rounds = Math.max(1, Math.trunc(opts.iterations ?? ISOTROPIC_DEFAULTS.iterations));
  const smooth = opts.smooth ?? 0, progress = opts.progress;
  const m = dropRepeats(input);
  if (!m.triangles.length) return input;
  const want = Math.max(Math.trunc(target), 4);
  let L = edgeForVertexCount(surfaceArea(m.positions, m.triangles), want);
  progress?.(0, 'Remeshing: reading the surface');
  // the surface bent round first (its edges no longer than the spacing), and that the one remeshed and put back on
  const surface = smooth > 0 && m.normals ? subdivideMaxEdge(m, (4 / 3) * L, { smooth }) : m;
  // features that would take too much of the count (a model cut into many UV islands, many small creases) are let go: seams first, then creases
  const load = (r: Reference) => r.corners + r.featureLength / L;
  let ref = new Reference(surface, crease, { seams: true, creases: true }, opts.fixed);
  if (load(ref) > FEATURE_SHARE * want && ref.m.uvs) {
    ref = new Reference(surface, crease, { seams: false, creases: true }, opts.fixed);
    opts.notes?.push(`The model's UV seams are too many to follow at ${want.toLocaleString('en')} vertices, so triangles may cross them; each corner's UV is read on its own triangle's side.`);
  }
  if (load(ref) > FEATURE_SHARE * want) {
    ref = new Reference(surface, crease, { seams: false, creases: false }, opts.fixed);
    opts.notes?.push(`The model's sharp edges are too many to keep at ${want.toLocaleString('en')} vertices, so they may be rounded off; more vertices keep them.`);
  }
  ref.eps2 = (1e-9 * L) ** 2;
  const work = new Work(ref, want, crease);
  if (opts.fixed) for (let v = 0; v < opts.fixed.length; v++) if (opts.fixed[v]) work.vtype[v] = 2;
  const mean2 = (L * L * Math.sqrt(3)) / 4;
  work.minArea2 = (1e-6 * mean2) ** 2;
  for (let r = 0; r < rounds; r++) {
    progress?.(0.05 + (0.8 * r) / rounds, `Remeshing: round ${r + 1} of ${rounds}, ${work.count.toLocaleString('en')} vertices`);
    // Long, fixed selection borders cannot be bisected. Bound the temporary
    // vertices created along them before the collapse and relaxation passes.
    work.splitLong((4 / 3) * L, opts.fixed ? Math.max(want, work.count) + Math.ceil(want / 4) : Infinity);
    work.collapseShort((4 / 5) * L, (4 / 3) * L);
    work.flipEdges();
    work.relax();
    // the spacing that gives the count asked for, from the count it gave
    if (r + 1 < rounds) L *= Math.min(1.25, Math.max(0.8, Math.sqrt(work.count / want)));
  }
  if (opts.exact ?? ISOTROPIC_DEFAULTS.exact) {
    progress?.(0.86, `Remeshing: ${work.count.toLocaleString('en')} vertices to ${want.toLocaleString('en')}`);
    work.exactly(want, (4 / 3) * L);
    work.flipEdges();
    work.relax();
  }
  progress?.(0.92, 'Remeshing: carrying the UVs and materials');
  const out = work.output(opts.vertexMap);
  if ((opts.exact ?? ISOTROPIC_DEFAULTS.exact) && work.count !== want) opts.notes?.push(`Remeshing came to ${work.count.toLocaleString('en')} vertices of the ${want.toLocaleString('en')} asked for: the model's borders and corners hold it there.`);
  return out;
}

