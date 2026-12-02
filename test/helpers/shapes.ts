// Shapes built as Dark STL's tests/test_clean.py builds them (a UV sphere, a
// box of grids, a square of cloth), vertex for vertex and face for face, so
// the clean-up's results can be compared with Dark STL's on the same models.
// In metres, Z up, as there.

import { cleanMeshOf, type CleanMesh } from '../../src/core/clean/steps.ts';

export interface Shape {
  v: number[];
  f: number[];
  group: number[];
  material: number[];
}

export const faces = (s: Shape) => s.f.length / 3;
export const verts = (s: Shape) => s.v.length / 3;

function withParts(v: number[], f: number[], group: number, material: number): Shape {
  const n = f.length / 3;
  return { v, f, group: new Array(n).fill(group), material: new Array(n).fill(material) };
}

/** A closed UV sphere facing outwards. */
export function sphere(centre: number[] = [0, 0, 0], r = 0.1, nu = 32, nv = 16, group = 0, material = 0): Shape {
  const [cx, cy, cz] = centre;
  const v: number[] = [cx, cy, cz + r, cx, cy, cz - r];
  for (let j = 1; j < nv; j++) {
    const th = (Math.PI * j) / nv;
    for (let i = 0; i < nu; i++) {
      const ph = (2 * Math.PI * i) / nu;
      v.push(cx + r * Math.sin(th) * Math.cos(ph), cy + r * Math.sin(th) * Math.sin(ph), cz + r * Math.cos(th));
    }
  }
  const ring = (j: number, i: number) => 2 + (j - 1) * nu + (i % nu);
  const f: number[] = [];
  for (let i = 0; i < nu; i++) {
    f.push(0, ring(1, i), ring(1, i + 1));
    f.push(1, ring(nv - 1, i + 1), ring(nv - 1, i));
  }
  for (let j = 1; j < nv - 1; j++) for (let i = 0; i < nu; i++) {
    const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
    f.push(a, d, c, a, c, b);
  }
  return withParts(v, f, group, material);
}

function grid(n: number, at: (u: number, w: number) => number[]): { v: number[]; f: number[] } {
  const v: number[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) v.push(...at(i / n, j / n));
  const idx = (i: number, j: number) => i * (n + 1) + j;
  const abc: number[] = [], acd: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = idx(i, j), b = idx(i + 1, j), c = idx(i + 1, j + 1), d = idx(i, j + 1);
    abc.push(a, b, c);
    acd.push(a, c, d);
  }
  return { v, f: abc.concat(acd) };
}

/** Joins shapes (vertices and faces after each other, as Dark STL's concatenate). */
export function concat(...shapes: Shape[]): Shape {
  const out: Shape = { v: [], f: [], group: [], material: [] };
  for (const s of shapes) {
    if (!s.f.length) continue;
    const base = out.v.length / 3;
    out.v.push(...s.v);
    for (const x of s.f) out.f.push(x + base);
    out.group.push(...s.group);
    out.material.push(...s.material);
  }
  return out;
}

/** Vertices merged where they round to the same multiple of `tol`, in the order of their rounded positions (Dark STL's weld). */
export function weldShape(s: Shape, tol: number): Shape {
  const n = s.v.length / 3;
  const key = (i: number) => [Math.round(s.v[i * 3] / tol), Math.round(s.v[i * 3 + 1] / tol), Math.round(s.v[i * 3 + 2] / tol)];
  const keys = Array.from({ length: n }, (_, i) => key(i));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => keys[a][0] - keys[b][0] || keys[a][1] - keys[b][1] || keys[a][2] - keys[b][2] || a - b);
  const inverse = new Array(n);
  const first: number[] = [];
  order.forEach((v, i) => {
    const p = order[i - 1];
    if (i === 0 || keys[v].some((x, d) => x !== keys[p][d])) first.push(v);
    inverse[v] = first.length - 1;
  });
  const v = first.flatMap((i) => s.v.slice(i * 3, i * 3 + 3));
  const f = s.f.map((x) => inverse[x]);
  const keep: number[] = [];
  for (let t = 0; t < f.length / 3; t++) if (f[t * 3] !== f[t * 3 + 1] && f[t * 3 + 1] !== f[t * 3 + 2] && f[t * 3] !== f[t * 3 + 2]) keep.push(t);
  if (keep.length === f.length / 3) return { v, f, group: s.group, material: s.material };
  return subset({ v, f, group: s.group, material: s.material }, keep);
}

/** The faces listed, the vertices they use (in order). */
export function subset(s: Shape, keep: number[]): Shape {
  const used = [...new Set(keep.flatMap((t) => s.f.slice(t * 3, t * 3 + 3)))].sort((a, b) => a - b);
  const map = new Map(used.map((v, i) => [v, i]));
  return {
    v: used.flatMap((i) => s.v.slice(i * 3, i * 3 + 3)),
    f: keep.flatMap((t) => s.f.slice(t * 3, t * 3 + 3).map((x) => map.get(x)!)),
    group: keep.map((t) => s.group[t]), material: keep.map((t) => s.material[t]),
  };
}

function normalOf(v: number[], f: number[], t: number): number[] {
  const a = f[t * 3] * 3, b = f[t * 3 + 1] * 3, c = f[t * 3 + 2] * 3;
  const u = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], w = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
  const x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const l = Math.hypot(x[0], x[1], x[2]) || 1;
  return x.map((q) => q / l);
}

/** A closed box facing outwards, each side a grid of n × n squares; `openEnds`: no top or bottom (a tube). */
export function box(lo: number[], hi: number[], n = 4, group = 0, material = 0, openEnds = false): Shape {
  const sides: Shape[] = [];
  for (let axis = 0; axis < 3; axis++) {
    if (openEnds && axis === 2) continue;
    for (const side of [0, 1]) {
      const [u, w] = [0, 1, 2].filter((a) => a !== axis);
      const g = grid(n, (uu, ww) => { const p = [0, 0, 0]; p[axis] = side ? hi[axis] : lo[axis]; p[u] = lo[u] + uu * (hi[u] - lo[u]); p[w] = lo[w] + ww * (hi[w] - lo[w]); return p; });
      let mean = 0;
      for (let t = 0; t < g.f.length / 3; t++) mean += normalOf(g.v, g.f, t)[axis] * (side ? 1 : -1);
      let f = g.f;
      if (mean < 0) { f = []; for (let t = 0; t < g.f.length / 3; t++) f.push(g.f[t * 3 + 2], g.f[t * 3 + 1], g.f[t * 3]); }
      sides.push(withParts(g.v, f, 0, 0));
    }
  }
  const m = weldShape(concat(...sides), 1e-9);
  return { ...m, group: m.group.map(() => group), material: m.material.map(() => material) };
}

/** An open square of cloth, n × n squares, facing du × dv. */
export function sheet(origin: number[], du: number[], dv: number[], n = 8, group = 0, material = 0): Shape {
  const g = grid(n, (uu, vv) => [0, 1, 2].map((d) => origin[d] + uu * du[d] + vv * dv[d]));
  return withParts(g.v, g.f, group, material);
}

/** Every face turned round (c, b, a). */
export function reversed(s: Shape): Shape {
  const f: number[] = [];
  for (let t = 0; t < s.f.length / 3; t++) f.push(s.f[t * 3 + 2], s.f[t * 3 + 1], s.f[t * 3]);
  return { ...s, f };
}

/** The shape as the clean-up takes it, with corner UVs as the Python tests give them (x, y × 3). */
export function cleanOf(s: Shape): CleanMesh {
  const n = s.f.length / 3;
  const uvs = new Float32Array(n * 6);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) { uvs[t * 6 + k * 2] = s.v[s.f[t * 3 + k] * 3] * 3; uvs[t * 6 + k * 2 + 1] = s.v[s.f[t * 3 + k] * 3 + 1] * 3; }
  return cleanMeshOf({
    positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f), faceMaterial: Uint16Array.from(s.material), faceGroup: Uint32Array.from(s.group),
    uvs, vertexColours: null,
  });
}

/** The shape's faces as a plain mesh (for the finders). */
export const meshOf = (s: Shape) => ({ positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f) });

/** A body (a tall closed box, 1.8 m) and a cuirass round its chest (a tube open top and bottom). */
export function bodyAndCuirass() {
  const body = box([-0.15, -0.1, 0], [0.15, 0.1, 1.8], 36, 0, 0);
  const cuirass = box([-0.2, -0.15, 0.9], [0.2, 0.15, 1.4], 6, 1, 1, true);
  return { body, cuirass, m: concat(body, cuirass) };
}
