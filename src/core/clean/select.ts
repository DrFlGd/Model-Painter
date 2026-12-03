// What a click on the model selects, for the Select section on Model: the
// face clicked; the surface round it (faces joined across edges bending
// less than an angle, against the face clicked or each neighbour, stopping
// at another material or a UV seam if asked); the piece it is in (faces
// joined by their vertices, those within a distance of each other counted
// as one, since game models split their vertices at UV seams and hard
// edges); its material; its part. And the selection grown by a ring of
// neighbours, or shrunk by one. Faces are joined across edges by the
// vertices' positions, so a seam in the UVs does not split a surface unless
// asked to. Works on the model as shown (in millimetres). Pure.

import { faceCountOf, topologyOf, UnionFind, type Topology } from './topology.ts';
import { faceNormals, type MeshLike } from './finders.ts';
import { KdTree } from './spatial.ts';

export interface SelectMesh extends MeshLike {
  faceMaterial?: ArrayLike<number> | null;
  faceGroup?: ArrayLike<number> | null;
  /** UV of every face corner (6 per face) */
  uvs?: ArrayLike<number> | null;
}

export type SelectMode = 'face' | 'surface' | 'piece' | 'material' | 'part';

/** How far a surface spreads from the face clicked. */
export interface SurfaceOptions {
  /** degrees */
  angle: number;
  /** not into another material */
  stopMaterial?: boolean;
  /** not across an edge where the two faces' UVs differ */
  stopSeams?: boolean;
  /** 'clicked': every face within the angle of the face clicked (it cannot creep round a curve); 'neighbour': of the face it spreads from */
  compare?: 'clicked' | 'neighbour';
}

/** What selects a flat panel of a game building with one click. */
export const SURFACE_DEFAULTS: Required<SurfaceOptions> = { angle: 30, stopMaterial: true, stopSeams: false, compare: 'clicked' };
/** mm: vertices this close are one, for a piece */
export const PIECE_JOIN_MM = 0.01;

/** UVs this close are the same */
const UV_SAME = 1e-4;
const MATERIAL_EDGE = 1, SEAM_EDGE = 2;

export class Selector {
  readonly n: number;
  private m: SelectMesh;
  private topo: Topology;
  private normals: Float64Array;
  private areas: Float64Array;
  // faces joined across edges, both ways: the first of a face's links, the next of each, the face it reaches
  private start: Int32Array;
  private next: Int32Array;
  private to: Int32Array;
  /** per edge: the cosine of the angle between its faces (1 when one has no area), and whether materials or UVs differ */
  private cos: Float64Array;
  private flags: Uint8Array;
  private vertexFaces: { start: Int32Array; faces: Int32Array } | null = null;
  private pieces: { join: number; label: Int32Array } | null = null;

  constructor(m: SelectMesh) {
    this.m = m;
    const n = (this.n = faceCountOf(m.triangles));
    this.topo = topologyOf(m.positions, m.triangles);
    const W = this.topo.faces;
    const { normals, areas } = faceNormals(m);
    this.normals = normals;
    this.areas = areas;
    let top = 0;
    for (const v of W) if (v > top) top = v;
    const w = top + 1;
    const key = new Float64Array(n * 3);
    for (let h = 0; h < n * 3; h++) {
      const a = W[h], b = W[((h / 3) | 0) * 3 + ((h % 3) + 1) % 3];
      key[h] = a < b ? a * w + b : b * w + a;
    }
    const order = new Uint32Array(n * 3);
    for (let i = 0; i < order.length; i++) order[i] = i;
    order.sort((x, y) => (key[x] - key[y]) || (x - y));
    // each half-edge joined to the next on the same edge
    const ha: number[] = [], hb: number[] = [];
    for (let i = 0; i + 1 < order.length; i++) {
      if (key[order[i]] !== key[order[i + 1]]) continue;
      if (((order[i] / 3) | 0) !== ((order[i + 1] / 3) | 0)) { ha.push(order[i]); hb.push(order[i + 1]); }
    }
    const e2 = ha.length;
    this.start = new Int32Array(n).fill(-1);
    this.next = new Int32Array(e2 * 2);
    this.to = new Int32Array(e2 * 2);
    this.cos = new Float64Array(e2);
    this.flags = new Uint8Array(e2);
    const M = m.faceMaterial, U = m.uvs;
    for (let e = 0; e < e2; e++) {
      const f = (ha[e] / 3) | 0, g = (hb[e] / 3) | 0;
      const flat = areas[f] === 0 || areas[g] === 0;
      this.cos[e] = flat ? 1 : normals[f * 3] * normals[g * 3] + normals[f * 3 + 1] * normals[g * 3 + 1] + normals[f * 3 + 2] * normals[g * 3 + 2];
      let flag = 0;
      if (M && M[f] !== M[g]) flag |= MATERIAL_EDGE;
      if (U && this.seam(f, ha[e] % 3, g)) flag |= SEAM_EDGE;
      this.flags[e] = flag;
      this.to[e * 2] = g; this.next[e * 2] = this.start[f]; this.start[f] = e * 2;
      this.to[e * 2 + 1] = f; this.next[e * 2 + 1] = this.start[g]; this.start[g] = e * 2 + 1;
    }
  }

  /** Whether the UVs of face f's edge from corner k differ from face g's at the same corners. */
  private seam(f: number, k: number, g: number): boolean {
    const W = this.topo.faces, U = this.m.uvs!;
    for (const c of [k, (k + 1) % 3]) {
      const v = W[f * 3 + c];
      const d = W[g * 3] === v ? 0 : W[g * 3 + 1] === v ? 1 : W[g * 3 + 2] === v ? 2 : -1;
      if (d < 0) return true;
      if (Math.abs(U[f * 6 + c * 2] - U[g * 6 + d * 2]) > UV_SAME || Math.abs(U[f * 6 + c * 2 + 1] - U[g * 6 + d * 2 + 1]) > UV_SAME) return true;
    }
    return false;
  }

  /** The faces reached from `seed` as `o` says, in order. */
  surface(seed: number, o: SurfaceOptions): Int32Array {
    if (!(seed >= 0 && seed < this.n)) return new Int32Array(0);
    const limit = Math.cos((Math.min(Math.max(o.angle, 0), 180) * Math.PI) / 180) - 1e-9;
    const N = this.normals, A = this.areas;
    // a face clicked with no area has no direction to keep to: each neighbour's is compared instead
    const clicked = (o.compare ?? 'clicked') === 'clicked' && A[seed] > 0;
    const sx = N[seed * 3], sy = N[seed * 3 + 1], sz = N[seed * 3 + 2];
    const seen = new Uint8Array(this.n);
    const stack = [seed];
    seen[seed] = 1;
    while (stack.length) {
      const f = stack.pop()!;
      for (let e = this.start[f]; e >= 0; e = this.next[e]) {
        const g = this.to[e];
        if (seen[g]) continue;
        const flag = this.flags[e >> 1];
        if (o.stopMaterial && flag & MATERIAL_EDGE) continue;
        if (o.stopSeams && flag & SEAM_EDGE) continue;
        if (clicked) { if (A[g] > 0 && N[g * 3] * sx + N[g * 3 + 1] * sy + N[g * 3 + 2] * sz < limit) continue; }
        else if (this.cos[e >> 1] < limit) continue;
        seen[g] = 1;
        stack.push(g);
      }
    }
    return indices(seen);
  }

  /** Each face's piece: faces joined by a vertex, vertices within `join` of each other counted as one. */
  pieceLabels(join: number): Int32Array {
    if (this.pieces && this.pieces.join === join) return this.pieces.label;
    const W = this.topo.faces, V = this.topo.vertices, nv = V.length / 3;
    const uf = new UnionFind(nv);
    for (let f = 0; f < this.n; f++) { uf.union(W[f * 3], W[f * 3 + 1]); uf.union(W[f * 3], W[f * 3 + 2]); }
    if (join > 0 && nv > 1) {
      const tree = new KdTree(V, nv);
      for (let i = 0; i < nv; i++) tree.within(V[i * 3], V[i * 3 + 1], V[i * 3 + 2], join, (j) => { if (j > i) uf.union(i, j); });
    }
    const lab = uf.labels(nv);
    const label = new Int32Array(this.n);
    for (let f = 0; f < this.n; f++) label[f] = lab[W[f * 3]];
    this.pieces = { join, label };
    return label;
  }

  /** Every face in the piece `seed` is in (see `pieceLabels`). */
  piece(seed: number, join: number): Int32Array {
    if (!(seed >= 0 && seed < this.n)) return new Int32Array(0);
    const label = this.pieceLabels(join);
    return same(label, label[seed]);
  }

  /** Every face of the material of `seed`. */
  material(seed: number): Int32Array {
    if (!(seed >= 0 && seed < this.n)) return new Int32Array(0);
    const M = this.m.faceMaterial;
    return M ? same(M, M[seed]) : this.all();
  }

  /** Every face of the part `seed` is in. */
  part(seed: number): Int32Array {
    if (!(seed >= 0 && seed < this.n)) return new Int32Array(0);
    const G = this.m.faceGroup;
    return G ? same(G, G[seed]) : this.all();
  }

  private all(): Int32Array { return Int32Array.from({ length: this.n }, (_, f) => f); }

  /** What a click on `seed` selects in `mode`. */
  select(mode: SelectMode, seed: number, o: { surface?: SurfaceOptions; join?: number } = {}): Int32Array {
    if (!(seed >= 0 && seed < this.n)) return new Int32Array(0);
    switch (mode) {
      case 'surface': return this.surface(seed, o.surface ?? SURFACE_DEFAULTS);
      case 'piece': return this.piece(seed, o.join ?? PIECE_JOIN_MM);
      case 'material': return this.material(seed);
      case 'part': return this.part(seed);
      default: return Int32Array.of(seed);
    }
  }

  private faces(): { start: Int32Array; faces: Int32Array } {
    if (this.vertexFaces) return this.vertexFaces;
    const W = this.topo.faces, nv = this.topo.vertices.length / 3;
    const start = new Int32Array(nv + 1);
    for (const v of W) start[v + 1]++;
    for (let v = 0; v < nv; v++) start[v + 1] += start[v];
    const at = start.slice(0, nv);
    const faces = new Int32Array(W.length);
    for (let h = 0; h < W.length; h++) faces[at[W[h]]++] = (h / 3) | 0;
    return (this.vertexFaces = { start, faces });
  }

  /** The selection (one byte a face) with every face touching it by a vertex added: one ring of neighbours. */
  grow(sel: Uint8Array): Uint8Array {
    const { start, faces } = this.faces(), W = this.topo.faces;
    const out = sel.slice();
    for (let f = 0; f < this.n; f++) {
      if (!sel[f]) continue;
      for (let k = 0; k < 3; k++) { const v = W[f * 3 + k]; for (let i = start[v]; i < start[v + 1]; i++) out[faces[i]] = 1; }
    }
    return out;
  }

  /** The selection with every face of it that touches a face not in it taken off: one ring fewer. */
  shrink(sel: Uint8Array): Uint8Array {
    const { start, faces } = this.faces(), W = this.topo.faces;
    const out = sel.slice();
    for (let f = 0; f < this.n; f++) {
      if (!sel[f]) continue;
      edge: for (let k = 0; k < 3; k++) {
        const v = W[f * 3 + k];
        for (let i = start[v]; i < start[v + 1]; i++) if (!sel[faces[i]]) { out[f] = 0; break edge; }
      }
    }
    return out;
  }

  /** The area of some faces (square units of the mesh: mm² for the model as shown). */
  area(faces: Iterable<number>): number {
    let s = 0;
    for (const f of faces) s += this.areas[f] ?? 0;
    return s;
  }
}

function indices(mask: Uint8Array): Int32Array {
  let count = 0;
  for (const x of mask) count += x;
  const out = new Int32Array(count);
  let i = 0;
  for (let f = 0; f < mask.length; f++) if (mask[f]) out[i++] = f;
  return out;
}

function same(values: ArrayLike<number>, value: number): Int32Array {
  const out: number[] = [];
  for (let f = 0; f < values.length; f++) if (values[f] === value) out.push(f);
  return Int32Array.from(out);
}
