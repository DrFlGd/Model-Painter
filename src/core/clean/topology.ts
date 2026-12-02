// The topology the clean-up is built on (a port of the helpers at the top of
// Dark STL's clean.py): faces on vertices merged by position, half-edges and
// how often each occurs, boundary loops and filling them, the same triangle
// twice, surfaces joined through shared edges, and turning every face of a
// surface the same way. Faces are flat (3 numbers each); positions xyz. Pure.

/** Disjoint sets, joined by union, with the label of each set numbered as scipy numbers connected components: in the order of their smallest member. */
export class UnionFind {
  readonly parent: Int32Array;
  constructor(n: number) { this.parent = new Int32Array(n); for (let i = 0; i < n; i++) this.parent[i] = i; }
  find(x: number): number {
    const p = this.parent;
    let r = x;
    while (p[r] !== r) r = p[r];
    while (p[x] !== r) { const nx = p[x]; p[x] = r; x = nx; }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent[rb] = ra; else this.parent[ra] = rb;
  }
  /** Each member's component, numbered in the order of the components' smallest members. */
  labels(n = this.parent.length): Int32Array {
    const out = new Int32Array(n);
    const named = new Int32Array(this.parent.length).fill(-1);
    let next = 0;
    for (let i = 0; i < n; i++) {
      const r = this.find(i);
      if (named[r] < 0) named[r] = next++;
      out[i] = named[r];
    }
    return out;
  }
}

/** Indices 0..n-1 sorted by `key` (then by index, so equal keys keep their order). */
export function argsort(key: ArrayLike<number>): Uint32Array {
  const n = key.length;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => (key[a] - key[b]) || (a - b));
  return order;
}

/** The number of faces in a flat face list. */
export const faceCountOf = (f: ArrayLike<number>) => (f.length / 3) | 0;

/** The box round the points (xyz). */
export function boxOf(V: ArrayLike<number>): { lo: [number, number, number]; hi: [number, number, number] } {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < V.length; i += 3) for (let d = 0; d < 3; d++) { const x = V[i + d]; if (x < lo[d]) lo[d] = x; if (x > hi[d]) hi[d] = x; }
  return { lo, hi };
}

export function diagonalOf(V: ArrayLike<number>): number {
  if (V.length < 3) return 0;
  const { lo, hi } = boxOf(V);
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}

/** A mesh's faces on its vertices merged by position, so seams in the UVs don't split surfaces. */
export interface Topology {
  /** welded vertex ids, 3 per face */
  faces: Int32Array;
  /** the welded vertices' positions */
  vertices: Float64Array;
  /** a vertex of the mesh at each welded id (the first of them) */
  first: Int32Array;
  /** the welded id of each vertex of the mesh */
  inverse: Int32Array;
}

/** Vertices merged where they round to the same multiple of `tolerance` (welded ids in the order of their rounded positions, as numpy's unique gives them). */
export function topologyOf(positions: ArrayLike<number>, triangles: ArrayLike<number>, tolerance?: number): Topology {
  const nv = (positions.length / 3) | 0;
  const tol = tolerance ?? Math.max(diagonalOf(positions) * 1e-7, 1e-9);
  const inv = 1 / Math.max(tol, 1e-12);
  const kx = new Float64Array(nv), ky = new Float64Array(nv), kz = new Float64Array(nv);
  for (let v = 0; v < nv; v++) { kx[v] = Math.round(positions[v * 3] * inv); ky[v] = Math.round(positions[v * 3 + 1] * inv); kz[v] = Math.round(positions[v * 3 + 2] * inv); }
  const order = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) order[i] = i;
  order.sort((a, b) => (kx[a] - kx[b]) || (ky[a] - ky[b]) || (kz[a] - kz[b]) || (a - b));
  const inverse = new Int32Array(nv);
  const firstList: number[] = [];
  let w = -1;
  for (let i = 0; i < nv; i++) {
    const v = order[i];
    if (i === 0 || kx[v] !== kx[order[i - 1]] || ky[v] !== ky[order[i - 1]] || kz[v] !== kz[order[i - 1]]) { w++; firstList.push(v); }
    inverse[v] = w;
  }
  const first = Int32Array.from(firstList);
  const vertices = new Float64Array(first.length * 3);
  for (let i = 0; i < first.length; i++) for (let d = 0; d < 3; d++) vertices[i * 3 + d] = positions[first[i] * 3 + d];
  const faces = new Int32Array(triangles.length);
  for (let i = 0; i < triangles.length; i++) faces[i] = inverse[triangles[i]];
  return { faces, vertices, first, inverse };
}

/** Directed half-edges of the faces (face i's corner k is half-edge 3i + k), and for each how often it and its reverse occur. */
export function edgeCounts(f: ArrayLike<number>): { he: Int32Array; same: Int32Array; reverse: Int32Array } {
  const m = f.length;
  const he = new Int32Array(m * 2);
  let top = 0;
  for (let i = 0; i < m; i++) if (f[i] > top) top = f[i];
  const n = top + 1;
  const count = new Map<number, number>();
  for (let i = 0; i < m; i += 3) for (let k = 0; k < 3; k++) {
    const a = f[i + k], b = f[i + ((k + 1) % 3)], h = i + k;
    he[h * 2] = a; he[h * 2 + 1] = b;
    const key = a * n + b;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const same = new Int32Array(m), reverse = new Int32Array(m);
  for (let h = 0; h < m; h++) {
    const a = he[h * 2], b = he[h * 2 + 1];
    same[h] = count.get(a * n + b) ?? 0;
    reverse[h] = count.get(b * n + a) ?? 0;
  }
  return { he, same, reverse };
}

/** The open half-edges (no reverse, not repeated). */
export function boundaryOf(same: Int32Array, reverse: Int32Array): Uint8Array {
  const out = new Uint8Array(same.length);
  for (let h = 0; h < same.length; h++) out[h] = reverse[h] === 0 && same[h] === 1 ? 1 : 0;
  return out;
}

/**
 * Walks the boundary half-edges into loops, each as the half-edges it runs
 * along. `strict`: null when a vertex starts two of them; otherwise such a
 * vertex is passed through once per loop. Null when a walk doesn't come back.
 */
export function boundaryWalks(he: Int32Array, boundary: Uint8Array, strict = true): number[][] | null {
  const nxt = new Map<number, number[]>();
  for (let h = 0; h < boundary.length; h++) {
    if (!boundary[h]) continue;
    const a = he[h * 2];
    let list = nxt.get(a);
    if (list && strict) return null;
    if (!list) nxt.set(a, (list = []));
    list.push(h);
  }
  const loops: number[][] = [];
  const total = boundary.length;
  for (const start of [...nxt.keys()]) {
    while (nxt.get(start)?.length) {
      const loop: number[] = [];
      let v = start;
      for (;;) {
        const out = nxt.get(v);
        if (!out || !out.length) return null;
        const h = out.pop()!;
        loop.push(h);
        v = he[h * 2 + 1];
        if (v === start) break;
        if (loop.length > total) return null;
      }
      loops.push(loop);
    }
  }
  return loops;
}

/** As `boundaryWalks`, each loop as its vertices. */
export function boundaryLoops(he: Int32Array, boundary: Uint8Array, strict = true): number[][] | null {
  const walks = boundaryWalks(he, boundary, strict);
  return walks && walks.map((loop) => loop.map((h) => he[h * 2]));
}

/** Each loop closed with a fan of triangles to a new vertex at its centre: (vertices, faces, the fans' area). */
export function fillLoops(V: Float64Array, F: Int32Array, loops: number[][]): { vertices: Float64Array; faces: Int32Array; area: number } {
  let nv = V.length / 3;
  const extraFaces = loops.reduce((s, l) => s + l.length, 0);
  const vertices = new Float64Array(V.length + loops.length * 3);
  vertices.set(V);
  const faces = new Int32Array(F.length + extraFaces * 3);
  faces.set(F);
  let at = F.length;
  let area = 0;
  for (const loop of loops) {
    let cx = 0, cy = 0, cz = 0;
    for (const v of loop) { cx += V[v * 3]; cy += V[v * 3 + 1]; cz += V[v * 3 + 2]; }
    cx /= loop.length; cy /= loop.length; cz /= loop.length;
    vertices[nv * 3] = cx; vertices[nv * 3 + 1] = cy; vertices[nv * 3 + 2] = cz;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      // the boundary half-edge a->b belongs to an existing face, so the new one runs b->a
      faces[at++] = b; faces[at++] = a; faces[at++] = nv;
      const ux = V[a * 3] - V[b * 3], uy = V[a * 3 + 1] - V[b * 3 + 1], uz = V[a * 3 + 2] - V[b * 3 + 2];
      const wx = cx - V[b * 3], wy = cy - V[b * 3 + 1], wz = cz - V[b * 3 + 2];
      area += 0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
    }
    nv++;
  }
  return { vertices, faces, area };
}

/** How big the openings the loops go round are: the length of each loop's vector area, summed. */
export function openingArea(V: ArrayLike<number>, loops: number[][]): number {
  let total = 0;
  for (const loop of loops) {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i] * 3, q = loop[(i + 1) % loop.length] * 3;
      x += V[p + 1] * V[q + 2] - V[p + 2] * V[q + 1];
      y += V[p + 2] * V[q] - V[p] * V[q + 2];
      z += V[p] * V[q + 1] - V[p + 1] * V[q];
    }
    total += Math.hypot(0.5 * x, 0.5 * y, 0.5 * z);
  }
  return total;
}

/** The area of the faces. */
export function areaOf(V: ArrayLike<number>, F: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < F.length; i += 3) s += triangleArea(V, F[i], F[i + 1], F[i + 2]);
  return s;
}

export function triangleArea(V: ArrayLike<number>, a: number, b: number, c: number): number {
  const ux = V[b * 3] - V[a * 3], uy = V[b * 3 + 1] - V[a * 3 + 1], uz = V[b * 3 + 2] - V[a * 3 + 2];
  const vx = V[c * 3] - V[a * 3], vy = V[c * 3 + 1] - V[a * 3 + 1], vz = V[c * 3 + 2] - V[a * 3 + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

/** True for each face made of the same three vertices as a face before it (either way round). */
export function duplicateFaces(f: ArrayLike<number>): Uint8Array {
  const n = faceCountOf(f);
  const dup = new Uint8Array(n);
  if (!n) return dup;
  const s = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    let a = f[i * 3], b = f[i * 3 + 1], c = f[i * 3 + 2], t: number;
    if (a > b) { t = a; a = b; b = t; }
    if (b > c) { t = b; b = c; c = t; }
    if (a > b) { t = a; a = b; b = t; }
    s[i * 3] = a; s[i * 3 + 1] = b; s[i * 3 + 2] = c;
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((x, y) => (s[x * 3] - s[y * 3]) || (s[x * 3 + 1] - s[y * 3 + 1]) || (s[x * 3 + 2] - s[y * 3 + 2]) || (x - y));
  for (let i = 1; i < n; i++) {
    const x = order[i], y = order[i - 1];
    if (s[x * 3] === s[y * 3] && s[x * 3 + 1] === s[y * 3 + 1] && s[x * 3 + 2] === s[y * 3 + 2]) dup[x] = 1;
  }
  return dup;
}

/**
 * The connected part each face belongs to, faces joined only through a shared
 * edge. With `mask`, only the faces it selects are joined (the others are each
 * a part of their own); `extra`: more pairs of faces to join (flat pairs).
 */
export function edgeComponents(faces: ArrayLike<number>, mask?: ArrayLike<number> | null, extra?: ArrayLike<number> | null): Int32Array {
  const n = faceCountOf(faces);
  if (!n) return new Int32Array(0);
  let top = 0;
  for (let i = 0; i < faces.length; i++) if (faces[i] > top) top = faces[i];
  const w = top + 1;
  const uf = new UnionFind(n);
  const owner = new Map<number, number>();
  for (let f = 0; f < n; f++) {
    if (mask && !mask[f]) continue;
    for (let k = 0; k < 3; k++) {
      const a = faces[f * 3 + k], b = faces[f * 3 + ((k + 1) % 3)];
      const key = a < b ? a * w + b : b * w + a;
      const o = owner.get(key);
      if (o === undefined) owner.set(key, f); else uf.union(o, f);
    }
  }
  if (extra) for (let i = 0; i + 1 < extra.length; i += 2) uf.union(extra[i], extra[i + 1]);
  return uf.labels(n);
}

/** Groups of indices with the same label, in label order, each in increasing index (numpy's argsort and split). */
export function groupsOf(labels: ArrayLike<number>, select?: ArrayLike<number>): Int32Array[] {
  const idx = select ? Array.from(select) : Array.from({ length: labels.length }, (_, i) => i);
  idx.sort((a, b) => (labels[a] - labels[b]) || (a - b));
  const out: Int32Array[] = [];
  let start = 0;
  for (let i = 1; i <= idx.length; i++) {
    if (i === idx.length || labels[idx[i]] !== labels[idx[start]]) { out.push(Int32Array.from(idx.slice(start, i))); start = i; }
  }
  return out;
}

export function signedVolume(V: ArrayLike<number>, F: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < F.length; i += 3) {
    const a = F[i] * 3, b = F[i + 1] * 3, c = F[i + 2] * 3;
    const bx = V[b], by = V[b + 1], bz = V[b + 2], cx = V[c], cy = V[c + 1], cz = V[c + 2];
    s += V[a] * (by * cz - bz * cy) + V[a + 1] * (bz * cx - bx * cz) + V[a + 2] * (bx * cy - by * cx);
  }
  return s / 6;
}

/**
 * Which faces to turn over so every connected surface faces one way:
 * outwards on a closed surface, the way the shading normals point on an open
 * one (or the way most of it faces already). `faces` on welded vertices.
 */
export function orientationFlips(faces: ArrayLike<number>, V: ArrayLike<number>, cornerNormals?: ArrayLike<number> | null): Uint8Array {
  const n = faceCountOf(faces);
  const flip = new Uint8Array(n);
  if (!n) return flip;
  let top = 0;
  for (let i = 0; i < faces.length; i++) if (faces[i] > top) top = faces[i];
  const w = top + 1;
  const m = n * 3;
  const key = new Float64Array(m);
  for (let h = 0; h < m; h++) {
    const f = (h / 3) | 0, k = h % 3;
    const a = faces[f * 3 + k], b = faces[f * 3 + ((k + 1) % 3)];
    key[h] = a < b ? a * w + b : b * w + a;
  }
  const order = argsort(key);
  const uf = new UnionFind(2 * n);
  const boundaryEdge = new Uint8Array(m);
  for (let s = 0; s < m;) {
    let e = s + 1;
    while (e < m && key[order[e]] === key[order[s]]) e++;
    const count = e - s;
    if (count === 1) boundaryEdge[order[s]] = 1;
    else if (count === 2) {
      const h1 = order[s], h2 = order[s + 1];
      const f1 = (h1 / 3) | 0, f2 = (h2 / 3) | 0;
      if (f1 !== f2) {
        // a->b in one face, b->a in the other
        const a1 = faces[h1], a2 = faces[f2 * 3 + (((h2 % 3) + 1) % 3)];
        const consistent = a1 === a2;
        uf.union(f1, consistent ? f2 : f2 + n);
        uf.union(f1 + n, consistent ? f2 + n : f2);
      }
    }
    s = e;
  }
  const lab = uf.labels();
  // how well each face agrees as it is
  const nv = V.length / 3;
  let cx = 0, cy = 0, cz = 0;
  for (let v = 0; v < nv; v++) { cx += V[v * 3]; cy += V[v * 3 + 1]; cz += V[v * 3 + 2]; }
  cx /= nv || 1; cy /= nv || 1; cz /= nv || 1;
  const openShell = new Uint8Array(2 * n);
  for (let f = 0; f < n; f++) {
    if (boundaryEdge[f * 3] || boundaryEdge[f * 3 + 1] || boundaryEdge[f * 3 + 2]) openShell[Math.min(lab[f], lab[f + n])] = 1;
  }
  const total = new Float64Array(2 * n);
  for (let f = 0; f < n; f++) {
    const a = faces[f * 3] * 3, b = faces[f * 3 + 1] * 3, c = faces[f * 3 + 2] * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
    const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    const xx = uy * vz - uz * vy, xy = uz * vx - ux * vz, xz = ux * vy - uy * vx;
    let score: number;
    if (openShell[Math.min(lab[f], lab[f + n])]) {
      if (cornerNormals) {
        let sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < 3; k++) { sx += cornerNormals[f * 9 + k * 3]; sy += cornerNormals[f * 9 + k * 3 + 1]; sz += cornerNormals[f * 9 + k * 3 + 2]; }
        score = xx * sx + xy * sy + xz * sz;
      } else score = Math.hypot(xx, xy, xz);
    } else {
      const ax = V[a] - cx, ay = V[a + 1] - cy, az = V[a + 2] - cz;
      const bx = V[b] - cx, by = V[b + 1] - cy, bz = V[b + 2] - cz;
      const qx = V[c] - cx, qy = V[c + 1] - cy, qz = V[c + 2] - cz;
      score = ax * (by * qz - bz * qy) + ay * (bz * qx - bx * qz) + az * (bx * qy - by * qx);
    }
    total[lab[f]] += score;
    total[lab[f + n]] -= score;
  }
  for (let f = 0; f < n; f++) {
    const keep = lab[f], turned = lab[f + n];
    if (keep === turned) continue;
    const asIs = total[keep] > total[turned] || (total[keep] === total[turned] && keep < turned);
    if (!asIs) flip[f] = 1;
  }
  return flip;
}
