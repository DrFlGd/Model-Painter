// A lithophane (C2): a picture made into a plate whose thickness follows its
// darkness, so it shows the picture when lit from behind. Flat, or curved
// round part of a cylinder (the relief outside). A frame of full thickness
// may go round it. The plate is one closed solid: the relief side a grid of
// samples, the back the same grid flat, the edges walled. The relief side
// carries the picture as UVs (material 0), so the Textures and Paint tabs can
// turn it into colour layers for a multi-colour print; the back and edges
// are material 1. Pure.

import type { IndexedMesh } from '../mesh.ts';
import type { Picture } from '../texpaint.ts';

export interface LithophaneSettings {
  /** mm across the picture (the plate is the frame wider) */
  width: number;
  /** mm where the picture is lightest */
  thinnest: number;
  /** mm where it is darkest */
  thickest: number;
  /** mm of frame round the picture, at full thickness (0 for none) */
  border: number;
  /** mm between samples */
  step: number;
  shape: 'flat' | 'curved';
  /** degrees of the cylinder a curved one wraps round */
  arc: number;
  /** light is thick instead (a negative) */
  invert: boolean;
}

export const LITHOPHANE_DEFAULTS: LithophaneSettings = { width: 100, thinnest: 0.8, thickest: 3, border: 3, step: 0.25, shape: 'flat', arc: 120, invert: false };

export interface Lithophane {
  mesh: IndexedMesh;
  /** 6 per triangle: the picture on the relief side */
  uvs: Float32Array;
  /** 0 the picture side, 1 the back and edges */
  faceMaterial: Uint16Array;
  /** mm: the plate's size */
  size: [number, number, number];
}

/** The picture's brightness (0 dark … 1 light) read bilinearly at (u, v) ∈ [0, 1]², V down; transparent is light. */
function brightness(pic: Picture, u: number, v: number): number {
  const w = pic.width, h = pic.height, d = pic.data;
  const x = Math.min(Math.max(u * w - 0.5, 0), w - 1), y = Math.min(Math.max(v * h - 0.5, 0), h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = x - x0, fy = y - y0;
  const at = (i: number, j: number) => {
    const k = (j * w + i) * 4, a = d[k + 3] / 255;
    return a * (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255 + (1 - a);
  };
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

export function lithophane(pic: Picture, settings: Partial<LithophaneSettings> = {}): Lithophane {
  const s = { ...LITHOPHANE_DEFAULTS, ...settings };
  const pw = Math.max(s.width, 1), ph = (pw * pic.height) / Math.max(pic.width, 1);
  const b = Math.max(s.border, 0), W = pw + 2 * b, H = ph + 2 * b;
  const step = Math.max(s.step, Math.max(W, H) / 2000);
  const nx = Math.max(2, Math.round(W / step)), ny = Math.max(2, Math.round(H / step));
  const lo = Math.max(0.2, Math.min(s.thinnest, s.thickest)), hi = Math.max(lo + 0.01, s.thickest);
  // the plate's thickness at each sample, and where the picture is
  const cols = nx + 1, rows = ny + 1, nv = cols * rows;
  const thick = new Float64Array(nv), U = new Float64Array(nv), V = new Float64Array(nv);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = (W * i) / nx, y = (H * j) / ny, k = j * cols + i;
    const u = (x - b) / pw, v = (H - y - b) / ph;
    U[k] = Math.min(Math.max(u, 0), 1); V[k] = Math.min(Math.max(v, 0), 1);
    const inPicture = u >= 0 && u <= 1 && v >= 0 && v <= 1;
    if (!inPicture) { thick[k] = hi; continue; }
    const l = brightness(pic, U[k], V[k]);
    thick[k] = lo + (hi - lo) * (s.invert ? l : 1 - l);
  }
  // positions: the relief side (z = thickness) then the back (z = 0), bent round a cylinder when curved
  const P = new Float32Array(nv * 2 * 3);
  const curved = s.shape === 'curved' && s.arc > 0;
  const arc = (Math.min(Math.max(s.arc, 1), 359) * Math.PI) / 180, R = W / arc;
  const put = (k: number, x: number, y: number, z: number) => {
    if (!curved) { P[k * 3] = x; P[k * 3 + 1] = y; P[k * 3 + 2] = z; return; }
    const a = (x / W - 0.5) * arc, r = R + z;
    // round the z axis... the plate stands: its width round, its height up
    P[k * 3] = r * Math.sin(a); P[k * 3 + 1] = -r * Math.cos(a) + R; P[k * 3 + 2] = y;
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i, x = (W * i) / nx, y = (H * j) / ny;
    put(k, x, y, thick[k]);
    put(nv + k, x, y, 0);
  }
  const T: number[] = [], M: number[] = [], UV: number[] = [];
  const tri = (a: number, c: number, d: number, m: number) => {
    T.push(a, c, d); M.push(m);
    for (const v of [a, c, d]) { const q = v % nv; UV.push(m === 0 ? U[q] : 0, m === 0 ? V[q] : 0); }
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * cols + i, c = a + 1, d = a + cols + 1, e = a + cols;
    // the relief side faces +z (out of the cylinder), the back −z
    tri(a, c, d, 0); tri(a, d, e, 0);
    tri(nv + a, nv + d, nv + c, 1); tri(nv + a, nv + e, nv + d, 1);
  }
  // the four edges: a wall between each pair of border samples
  const ring: number[] = [];
  for (let i = 0; i < nx; i++) ring.push(i);
  for (let j = 0; j < ny; j++) ring.push(j * cols + nx);
  for (let i = nx; i > 0; i--) ring.push(ny * cols + i);
  for (let j = ny; j > 0; j--) ring.push(j * cols);
  for (let r = 0; r < ring.length; r++) {
    const a = ring[r], c = ring[(r + 1) % ring.length];
    tri(a, nv + a, nv + c, 1); tri(a, nv + c, c, 1);
  }
  // a curved plate's relief side faces out of the cylinder, which the bending keeps; the walls follow the ring's turn (anticlockwise from above)
  const mesh: IndexedMesh = { positions: P, triangles: Uint32Array.from(T) };
  let mx = [Infinity, Infinity, Infinity], Mx = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < P.length; k++) { mx[k % 3] = Math.min(mx[k % 3], P[k]); Mx[k % 3] = Math.max(Mx[k % 3], P[k]); }
  const size: [number, number, number] = [Mx[0] - mx[0], Mx[1] - mx[1], Mx[2] - mx[2]];
  mx = Mx = [];
  return { mesh, uvs: Float32Array.from(UV), faceMaterial: Uint16Array.from(M), size };
}
