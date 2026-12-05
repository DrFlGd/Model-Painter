// Texture relief (C1): a repeating pattern (patterns.ts, or a picture) laid
// over the whole model or part of it and made real: the mesh is evened out
// fine enough for the pattern, every vertex reads the pattern where the
// projection puts it, and moves along its normal by that height times the
// depth. Projections: from three sides blended by the surface's facing
// (triplanar), along one axis (planar), round an axis (cylinder, the pattern
// fitted a whole number of times round so there is no seam), round a point
// (sphere), or by the model's UVs (the UV islands' seams made to agree as for
// Displace). At the border of the area chosen the relief fades in over
// `blend` mm, so the surface never tears there. Thin parts are kept from
// being pushed through themselves, the result may be simplified, and the
// paint, UVs and materials carry over. Pure.

import type { FinishSource } from '../finish-map.ts';
import type { FinishedModel } from '../finish-map.ts';
import { vertexNormals, type RMesh, type Progress } from './rmesh.ts';
import { engineMesh, evenOut, carry } from './displace.ts';
import { sampleBilinear, gaussian, texelWorldSize, median, type Grid } from './maps.ts';
import { seamConsistentHeights } from './seams.ts';
import { keepThinParts, type ThinInfo } from './room.ts';

import { regionWeights } from './region-weights.ts';
import { refineSelected } from './selected-mesh.ts';

export type Projection = 'triplanar' | 'planar' | 'cylinder' | 'sphere' | 'uv';

export interface TextureSettings {
  /** mm one tile of the pattern covers */
  selection?: Uint8Array;
  scale: number;
  /** mm from the pattern's lowest to its highest */
  depth: number;
  /** degrees the pattern is turned */
  angle: number;
  projection: Projection;
  /** the axis of a planar or cylinder projection (and the poles of a sphere) */
  axis: 'x' | 'y' | 'z';
  /** raised out of the surface, or cut into it */
  direction: 'out' | 'in';
  /** mm over which the relief fades in from the border of the area */
  blend: number;
  /** vertices of the evened-out mesh */
  targetVertices: number;
  /** keep thin parts from being pushed through themselves */
  thinParts: boolean;
  /** triangles to simplify the result to, 0 to keep it as it is */
  simplifyTo: number;
}

export const TEXTURE_DEFAULTS: TextureSettings = {
  scale: 5, depth: 0.4, angle: 0, projection: 'triplanar', axis: 'z', direction: 'out', blend: 1,
  targetVertices: 400_000, thinParts: true, simplifyTo: 0,
};

const AXES = { x: 0, y: 1, z: 2 } as const;

export interface TextureRelief { model: FinishedModel; vertices: number; most: number; thin: ThinInfo | null; notes: string[] }

export { regionWeights } from './region-weights.ts';

/** The pattern's height (0..1) at every vertex of `m` by the projection. */
export function projectPattern(m: RMesh, normals: Float64Array, pattern: Grid, s: TextureSettings, area?: (face: number) => boolean): Float64Array {
  const P = m.positions, n = P.length / 3;
  const out = new Float64Array(n);
  const ax = AXES[s.axis], a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
  const c = Math.cos((s.angle * Math.PI) / 180), sn = Math.sin((s.angle * Math.PI) / 180);
  const read = (u: number, v: number) => sampleBilinear(pattern, c * u - sn * v, sn * u + c * v);
  // the middle of the area (or the model)
  const mid = [0, 0, 0], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const used = new Uint8Array(n);
  for (let f = 0; f < m.triangles.length / 3; f++) if (!area || area(f)) for (let k = 0; k < 3; k++) used[m.triangles[f * 3 + k]] = 1;
  for (let v = 0; v < n; v++) if (used[v]) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[v * 3 + d]); hi[d] = Math.max(hi[d], P[v * 3 + d]); }
  for (let d = 0; d < 3; d++) mid[d] = Number.isFinite(lo[d]) ? (lo[d] + hi[d]) / 2 : 0;
  const planar = (v: number, axis: number) => { const b1 = (axis + 1) % 3, b2 = (axis + 2) % 3; return read(P[v * 3 + b1] / s.scale, -P[v * 3 + b2] / s.scale); };
  const triplanar = (v: number) => {
    let sum = 0, wsum = 0;
    for (let d = 0; d < 3; d++) { const w = normals[v * 3 + d] ** 4; if (w > 1e-6) { sum += w * planar(v, d); wsum += w; } }
    return wsum > 0 ? sum / wsum : planar(v, 2);
  };
  if (s.projection === 'triplanar') for (let v = 0; v < n; v++) out[v] = triplanar(v);
  else if (s.projection === 'planar') for (let v = 0; v < n; v++) out[v] = planar(v, ax);
  else if (s.projection === 'cylinder') {
    const radii: number[] = [];
    for (let v = 0; v < n; v++) if (used[v]) radii.push(Math.hypot(P[v * 3 + a1] - mid[a1], P[v * 3 + a2] - mid[a2]));
    const R = median(radii) || 1, round = Math.max(1, Math.round((2 * Math.PI * R) / s.scale));
    for (let v = 0; v < n; v++) {
      const th = Math.atan2(P[v * 3 + a2] - mid[a2], P[v * 3 + a1] - mid[a1]) / (2 * Math.PI);
      const side = sampleBilinear(pattern, th * round, -P[v * 3 + ax] / s.scale);
      // the ends, facing along the axis, take the pattern from the axis
      const e = Math.min(1, Math.max(0, (Math.abs(normals[v * 3 + ax]) - 0.6) / 0.3));
      out[v] = e > 0 ? (1 - e) * side + e * planar(v, ax) : side;
    }
  } else if (s.projection === 'sphere') {
    const radii: number[] = [];
    for (let v = 0; v < n; v++) if (used[v]) radii.push(Math.hypot(P[v * 3] - mid[0], P[v * 3 + 1] - mid[1], P[v * 3 + 2] - mid[2]));
    const R = median(radii) || 1, round = Math.max(1, Math.round((2 * Math.PI * R) / s.scale)), down = Math.max(1, Math.round((Math.PI * R) / s.scale));
    for (let v = 0; v < n; v++) {
      const x = P[v * 3 + a1] - mid[a1], y = P[v * 3 + a2] - mid[a2], z = P[v * 3 + ax] - mid[ax];
      const th = Math.atan2(y, x) / (2 * Math.PI), ph = Math.acos(Math.max(-1, Math.min(1, z / (Math.hypot(x, y, z) || 1)))) / Math.PI;
      // near the poles the rings pinch: the pattern from the axis takes over
      const pole = Math.min(1, Math.max(0, (Math.abs(ph - 0.5) * 2 - 0.8) / 0.15));
      const band = sampleBilinear(pattern, th * round, ph * down);
      out[v] = pole > 0 ? (1 - pole) * band + pole * planar(v, ax) : band;
    }
  } else {
    // by the model's UVs, the pattern repeated so a tile is about `scale` on the model
    const UV = m.uvs;
    if (!UV) { for (let v = 0; v < n; v++) out[v] = triplanar(v); return out; }
    const faces: number[] = [];
    for (let f = 0; f < m.triangles.length / 3; f++) if (!area || area(f)) faces.push(f);
    const unit = texelWorldSize(P, m.triangles, faces, UV, 1, 1);
    const rep = Math.max(1, Math.round(unit / s.scale));
    const corner = new Float64Array(m.triangles.length);
    for (let i = 0; i < corner.length; i++) corner[i] = read(UV[i * 2] * rep, UV[i * 2 + 1] * rep);
    out.set(seamConsistentHeights(m, corner));
  }
  return out;
}

/**
 * The pattern made real on the model's surface where `area` says (by the
 * model's triangle; all of it when null).
 */
export function textureRelief(src: FinishSource, pattern: Grid, area: ((face: number) => boolean) | null, settings: Partial<TextureSettings> = {}, progress?: Progress): TextureRelief {
  const s = { ...TEXTURE_DEFAULTS, ...settings };
  const sub = (lo: number, hi: number): Progress | undefined => progress && ((f, t) => progress(lo + (hi - lo) * f, t));
  const notes: string[] = [];
  progress?.(0, 'Evening out the mesh');
  const base = engineMesh(src);
  const even = s.selection ? refineSelected(base, s.selection, s.targetVertices, 0, sub(0, 0.4)) : evenOut(base, s.targetVertices, 0, sub(0, 0.4));
  const m = even.mesh;
  notes.push(...even.notes);
  if (even.spacing > s.scale / 4) notes.push(`The pattern's tiles (${s.scale} mm) are only ${(s.scale / even.spacing).toFixed(1)} vertex spacings across: more vertices would show it better.`);
  const inArea = (f: number) => {
    const parent = m.parent![f];
    return (!area || area(parent)) && (!s.selection || !!s.selection[parent]);
  };
  progress?.(0.4, 'Laying the pattern on');
  // a pattern finer than the vertices is blurred first, so it doesn't alias
  const texel = s.scale / pattern.width, sigma = (0.5 * even.spacing) / texel;
  const pat = sigma > 0.6 ? gaussian(pattern, sigma, 'wrap') : pattern;
  const normals0 = vertexNormals(m.positions, m.triangles);
  const t = projectPattern(m, normals0, pat, s, inArea);
  const w = area || s.selection ? regionWeights(m, inArea, s.selection ? Math.max(s.blend, 2 * even.spacing) : s.blend) : new Float64Array(t.length).fill(1);
  let heights: Float64Array = Float64Array.from(t, (x, v) => w[v] * s.depth * (s.direction === 'out' ? x : x - 1));
  let normals = normals0;
  let thin: ThinInfo | null = null;
  if (s.thinParts && heights.some((h) => h !== 0)) {
    progress?.(0.6, 'Keeping thin parts from passing through themselves');
    const k = keepThinParts(m, heights, normals, 0.8, sub(0.6, 0.8));
    heights = k.heights; normals = k.normals; thin = k.info;
    if (thin.capped) notes.push(`Thin parts: the relief of ${thin.capped.toLocaleString('en')} vertices was lowered (by up to ${thin.maxReduction.toFixed(2)} mm) to keep it from passing through the surface behind.`);
  }
  const P = m.positions.slice();
  let most = 0;
  for (let v = 0; v < heights.length; v++) { for (let d = 0; d < 3; d++) P[v * 3 + d] += normals[v * 3 + d] * heights[v]; most = Math.max(most, Math.abs(heights[v])); }
  progress?.(0.8, s.simplifyTo > 0 ? 'Simplifying' : 'Carrying the paint');
  const model = carry(src, { ...m, positions: P }, s.simplifyTo, sub(0.8, 1), 0, s.selection);
  return { model, vertices: m.positions.length / 3, most, thin, notes };
}
