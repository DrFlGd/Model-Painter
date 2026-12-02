// A slab under or over part of a surface: the part's triangles at a lower
// and an upper place per vertex (along the surface's normal, or to a flat
// plane), and walls along the part's edge between the two, as a closed mesh.
// Raised paint is a slab from just under the surface up to its height, joined
// onto the model; sunk paint a slab from its depth up to just over the
// surface, taken out of it. Each triangle says which of the part's triangles
// it was made from and whether it is the top, the bottom or a wall. A vertex
// where the part only touches itself (two fans of triangles meeting at a
// point) is made once per fan, so the slab is always a proper 2-manifold (as
// split-colours.ts's skinMesh). Pure.

import type { IndexedMesh } from '../mesh.ts';

export const TOP = 0;
export const BOTTOM = 1;
export const WALL = 2;

export interface Slab {
  positions: Float64Array;
  triangles: Uint32Array;
  /** the surface triangle each slab triangle was made from */
  face: Int32Array;
  /** TOP, BOTTOM or WALL */
  kind: Uint8Array;
}

/**
 * The slab over `faces` of `mesh`, each of their vertices at `lower(v)` and
 * `upper(v)` (upper further out along the surface's normal than lower).
 */
export function slabMesh(mesh: IndexedMesh | { positions: ArrayLike<number>; triangles: ArrayLike<number> }, faces: ArrayLike<number>, lower: (v: number, out: number[]) => void, upper: (v: number, out: number[]) => void): Slab {
  const T = mesh.triangles;
  // faces round each vertex of the part
  const around = new Map<number, number[]>();
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      let list = around.get(v);
      if (!list) around.set(v, (list = []));
      list.push(f);
    }
  }
  const up: number[] = [];
  const source: number[] = [];
  const cornerVertex = new Map<number, number>(); // face * 3 + corner → upper vertex
  for (const [v, fs] of around) {
    const parent = fs.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    if (fs.length > 1) {
      const others = fs.map((f) => [0, 1, 2].map((k) => T[f * 3 + k]).filter((w) => w !== v));
      for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) {
        if (others[i].some((w) => others[j].includes(w))) parent[find(i)] = find(j);
      }
    }
    const fanVertex = new Map<number, number>();
    fs.forEach((f, i) => {
      const root = find(i);
      let idx = fanVertex.get(root);
      if (idx === undefined) { idx = source.length; fanVertex.set(root, idx); source.push(v); }
      for (let k = 0; k < 3; k++) if (T[f * 3 + k] === v) cornerVertex.set(f * 3 + k, idx);
    });
  }
  const count = source.length;
  const positions = new Float64Array(count * 6);
  const p = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    upper(source[i], p);
    positions[i * 3] = p[0]; positions[i * 3 + 1] = p[1]; positions[i * 3 + 2] = p[2];
    lower(source[i], p);
    positions[(i + count) * 3] = p[0]; positions[(i + count) * 3 + 1] = p[1]; positions[(i + count) * 3 + 2] = p[2];
  }
  const tris: number[] = [], face: number[] = [], kind: number[] = [];
  const directed = new Set<number>();
  const key = (a: number, b: number) => a * count + b;
  const corner = (f: number, k: number) => cornerVertex.get(f * 3 + k)!;
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const a = corner(f, 0), b = corner(f, 1), c = corner(f, 2);
    tris.push(a, b, c); face.push(f); kind.push(TOP);
    tris.push(a + count, c + count, b + count); face.push(f); kind.push(BOTTOM);
    directed.add(key(a, b)).add(key(b, c)).add(key(c, a));
  }
  // walls on the edges with no neighbour in the part
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const vs = [corner(f, 0), corner(f, 1), corner(f, 2)];
    for (let k = 0; k < 3; k++) {
      const u = vs[k], v = vs[(k + 1) % 3];
      if (directed.has(key(v, u))) continue;
      tris.push(v, u, u + count, v, u + count, v + count);
      face.push(f, f); kind.push(WALL, WALL);
    }
  }
  return { positions, triangles: Uint32Array.from(tris), face: Int32Array.from(face), kind: Uint8Array.from(kind) };
}
