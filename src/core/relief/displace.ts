// Mesh and Displace, as Dark STL's pipeline.py does them for a model's own
// maps (docs/INTERCHANGE.md §4.2–4.4): (1) the mesh is evened out to a vertex
// count by adaptive subdivision, new vertices bent onto the curved surface
// the shading normals describe, or remeshed isotropically to it (above or
// below the count it has; isotropic.ts); (2) heights are worked out per
// material (each its own strength on top): a height map read about its
// middle grey, or a normal map's slopes (its green channel read as the file
// says, as forced, or as the picture shows) integrated on the mesh itself
// (no seams to tear), a detail normal map added on top; a map finer than
// the vertex spacing is blurred first. Where materials or UV
// islands meet the heights are made to agree. (3) Thin parts are kept from
// being pushed through themselves, and every vertex moves along its smoothed
// normal. Optionally (4) the result is simplified back to a sensible size,
// keeping paint borders, UV seams and sharp edges. Everything the model had
// (UVs, colours, materials, parts, paint) is carried onto the result. A
// model as opened (not made watertight) works too: its vertices at the same
// place are joined first, and with no maps (or a strength of 0, or source
// 'none') only the mesh is evened out, as Dark STL's Mesh. Pure.

import { weld, pickFaces, type IndexedMesh } from '../mesh.ts';
import type { Picture } from '../texpaint.ts';
import type { FinishedModel, FinishSource } from '../finish-map.ts';
import { cornerNormals, fromIndexed, vertexNormals, surfaceArea, edgeForVertexCount, type RMesh, type Progress } from './rmesh.ts';
import { subdivideToVertexCount } from './subdivide.ts';
import { regionWeights } from './region-weights.ts';
import { refineSelected } from './selected-mesh.ts';
import { isotropicRemesh } from './isotropic.ts';
import { detectConvention, readableNormal, greyHeights, normalSlopes, slopeBias, gaussian, heightFromNormalMap, sampleBicubic, texelWorldSize, type Grid } from './maps.ts';
import { integrateOnMesh, type SlopeLayer } from './integrate.ts';
import { seamConsistentHeights } from './seams.ts';
import { keepThinParts, type ThinInfo } from './room.ts';
import { decimate, decimatedUvs } from './decimate.ts';
import { decodePaint, type Bary, type PaintNode } from '../paint-tree.ts';

/** The colour of a paint tree's leaf holding the point `p` (corner weights of its triangle). */
export function leafAt(n: PaintNode, p: Bary): number {
  for (;;) {
    if (!n.children?.length) return n.material;
    let best = n.children[0], bestIn = -Infinity;
    for (const c of n.children) {
      // p's weights in the child's corners (in the parent's weight plane: the first two weights are coordinates)
      const [a, b, d] = c.v;
      const x1 = b[0] - a[0], y1 = b[1] - a[1], x2 = d[0] - a[0], y2 = d[1] - a[1], px = p[0] - a[0], py = p[1] - a[1];
      const det = x1 * y2 - x2 * y1;
      if (!det) continue;
      const u = (px * y2 - x2 * py) / det, v = (x1 * py - px * y1) / det;
      const inside = Math.min(u, v, 1 - u - v);
      if (inside > bestIn) { bestIn = inside; best = c; }
    }
    n = best;
  }
}

/**
 * The model with its vertices at the same place joined (a model as opened
 * often has its triangles apart at UV seams, or as a triangle soup), and
 * triangles left with no area dropped; its UVs, colours, materials, parts and
 * paint follow. A model made watertight comes back as it is.
 */
export function weldSource(src: FinishSource, welded = weld(src.mesh)): FinishSource {
  const n = src.mesh.triangles.length / 3;
  const { mesh, kept } = welded;
  if (kept.length === n && mesh.positions.length === src.mesh.positions.length) return src;
  const pick = <T extends Float32Array | Uint8Array | Uint16Array | Uint32Array>(d: T, w: number) => pickFaces(d, w, kept);
  let paint: FinishSource['paint'] = null;
  if (src.paint) {
    const codes = new Map<number, string>();
    for (let i = 0; i < kept.length; i++) { const c = src.paint.codes.get(kept[i]); if (c) codes.set(i, c); }
    paint = { colour: pick(src.paint.colour, 1), codes };
  }
  return {
    ...src, mesh, uvs: src.uvs ? pick(src.uvs, 6) : null, vertexColours: src.vertexColours ? pick(src.vertexColours, 9) : null,
    faceMaterial: pick(Uint16Array.from(src.faceMaterial), 1), faceGroup: pick(Uint32Array.from(src.faceGroup), 1), paint,
  };
}

/** Which way a normal map's green channel points: OpenGL (green up, as glTF and docs/INTERCHANGE.md §4.2 have it) or DirectX (green down). */
export type GreenConvention = 'opengl' | 'directx';

/**
 * The maps a material is displaced by, with some chosen in their place
 * (Dark STL's texture_overrides): each override replaces that material's
 * map of that kind with another picture, or with `map: null` takes it away.
 */
export function overrideMaps<M extends { material: number; kind: string }>(maps: M[], overrides: { material: number; kind: M['kind']; map: Omit<M, 'material' | 'kind'> | null }[] = []): M[] {
  if (!overrides.length) return maps;
  const key = (m: { material: number; kind: string }) => `${m.material}:${m.kind}`;
  const over = new Map(overrides.map((o) => [key(o), o]));
  const out = maps.filter((m) => !over.has(key(m)));
  for (const o of over.values()) if (o.map) out.push({ ...o.map, material: o.material, kind: o.kind } as M);
  return out;
}

/** A material's maps, decoded. `green`: the convention the file states (a file with the interchange marker: OpenGL), if it does. */
export interface DecodedMaps {
  normal?: { pic: Picture; repeat?: [number, number]; offset?: [number, number]; scale?: number; green?: GreenConvention };
  height?: { pic: Picture; repeat?: [number, number]; offset?: [number, number]; midLevel?: number; depth?: number };
  detailNormal?: { pic: Picture; repeat?: [number, number]; offset?: [number, number]; strength?: number; green?: GreenConvention };
}

/**
 * The map a material's heights come from, by Heights from (`source`): its
 * height map where it has one, else its normal map ('auto'); only one kind;
 * or none. Displace and the view of it on Remesh (relief-view.ts) both ask here.
 */
export function chosenMaps(mm: DecodedMaps, source: DisplaceSettings['source']): { height?: DecodedMaps['height']; normal?: DecodedMaps['normal'] } {
  if (source === 'none') return {};
  const height = source !== 'normal' ? mm.height : undefined;
  const normal = source !== 'height' && !height ? mm.normal : undefined;
  return { height, normal };
}

/**
 * A normal map as an ordinary tangent-space one (X moved out of alpha when
 * kept there), or none when it can't be read as one, with a note saying so:
 * `what` names the map, `left` says what happens instead.
 */
export function readableMap<M extends { pic: Picture }>(map: M | undefined, what: string, left: string, notes: string[]): M | undefined {
  if (!map) return undefined;
  const r = readableNormal(map.pic);
  if (r.unreadable) {
    notes.push(`${what} doesn't read as a normal map: most of it leans steeply one way, where a normal map is mostly flat. Its red channel likely holds something else (models exported by Dark STL before 0.63.1 can have this). ${left} Choose another map for it, or export the model again from a newer Dark STL.`);
    return undefined;
  }
  return r.swizzled ? { ...map, pic: r.pic } : map;
}

export interface DisplaceSettings {
  selection?: Uint8Array;
  /** Refine counts vertices in the selection; Displace uses its whole-model spacing. */
  countSelected?: boolean;
  /** vertices of the evened-out mesh */
  targetVertices: number;
  /**
   * how the mesh is evened out (Dark STL's Mesh methods): adaptive
   * subdivision (only adds vertices; at or below the model's count the
   * mesh is kept) or isotropic remeshing (evenly spaced, above or below it)
   */
  method: 'subdivide' | 'isotropic';
  /** 0..1: how far new vertices bend onto the curved surface */
  smooth: number;
  /** which map: a height map where there is one, else the normal map ('auto'); or only one kind; 'none': the mesh evened out only */
  source: 'auto' | 'normal' | 'height' | 'none';
  /** times the relief */
  strength: number;
  /** per material: times the relief on top of `strength` (Dark STL's material_strength); 0 leaves it flat (not displaced at all) */
  materialStrength: Record<number, number>;
  /**
   * how normal maps' green channel is read: 'auto' takes what the file
   * states (`green` on the map) and otherwise tells it from the picture
   * (Dark STL's detect_convention); or forced either way
   */
  green: 'auto' | GreenConvention;
  /** mm from black to white (Dark STL's height_range_mm) for a height map that doesn't say: a grey moves by this × (grey − its mid level) */
  depth: number;
  /** a normal map's relief larger than this share of the picture is left to the mesh */
  detailFraction: number;
  /** 0..1: inconsistent slopes kept from smearing across edges */
  edgeKeeping: number;
  /** blur maps finer than the vertex spacing */
  prefilter: boolean;
  /** add detail normal maps */
  detail: boolean;
  detailStrength: number;
  /** keep thin parts from being pushed through themselves */
  thinParts: boolean;
  /** 0.05..1: how much of the room it may use */
  thinRoom: number;
  /** mm, 0 for no limit */
  maxDisplacement: number;
  /** triangles to simplify the result to, 0 to keep it as it is */
  simplifyTo: number;
  /** the materials' names, for the notes (material 1, 2… when not given) */
  materialNames?: string[];
}

export const DISPLACE_DEFAULTS: DisplaceSettings = {
  targetVertices: 300_000, method: 'subdivide', smooth: 0.5, source: 'auto', strength: 1, materialStrength: {}, green: 'opengl', depth: 0.5, detailFraction: 1 / 16, edgeKeeping: 0,
  prefilter: true, detail: true, detailStrength: 1, thinParts: true, thinRoom: 0.8, maxDisplacement: 0, simplifyTo: 0,
};

/** The model's mesh as the engine takes it, shading normals worked out from the shape (creases over 40° kept hard). */
export function engineMesh(src: { mesh: IndexedMesh; uvs: Float32Array | null; faceMaterial: ArrayLike<number>; faceGroup: ArrayLike<number> }): RMesh {
  const P = src.mesh.positions, T = src.mesh.triangles;
  return fromIndexed(src.mesh, { uvs: src.uvs, material: src.faceMaterial, group: src.faceGroup, normals: cornerNormals(P, T, 40) });
}

/** Step 1: the mesh evened out to `target` vertices (by `method`), and the spacing of its vertices. */
export function evenOut(m: RMesh, target: number, smooth: number, progress?: Progress, method: DisplaceSettings['method'] = 'subdivide'): { mesh: RMesh; spacing: number; notes: string[] } {
  const notes: string[] = [];
  const t = Math.max(Math.trunc(target), 4);
  const spacing = edgeForVertexCount(surfaceArea(m.positions, m.triangles), t);
  if (method === 'isotropic') return { mesh: m.triangles.length ? isotropicRemesh(m, t, { smooth, progress, notes }) : m, spacing, notes };
  if (t <= m.positions.length / 3) notes.push(`The model already has ${(m.positions.length / 3).toLocaleString('en')} vertices, more than the ${t.toLocaleString('en')} asked for, so its mesh is kept as it is.`);
  return { mesh: subdivideToVertexCount(m, t, { smooth, progress }), spacing, notes };
}

interface Field { world: Grid; repeat: [number, number]; offset: [number, number] }

const facesOf = (m: RMesh, mat: number) => { const out: number[] = []; for (let f = 0; f < m.material.length; f++) if (m.material[f] === mat) out.push(f); return out; };

function sampleCorners(m: RMesh, fields: Map<number, Field>, out = new Float64Array(m.triangles.length)): Float64Array {
  const UV = m.uvs;
  if (!UV) return out;
  for (let f = 0; f < m.material.length; f++) {
    const fd = fields.get(m.material[f]);
    if (!fd) continue;
    for (let k = 0; k < 3; k++) out[f * 3 + k] = sampleBicubic(fd.world, UV[f * 6 + k * 2] * fd.repeat[0] + fd.offset[0], UV[f * 6 + k * 2 + 1] * fd.repeat[1] + fd.offset[1]);
  }
  return out;
}

/** Per-vertex mean of per-corner values, over the corners that have one (non-zero), as Dark STL's _corner_mean. */
function cornerMean(m: RMesh, corner: Float64Array): Float64Array {
  const n = m.positions.length / 3, sum = new Float64Array(n), cnt = new Float64Array(n);
  for (let c = 0; c < corner.length; c++) { sum[m.triangles[c]] += corner[c]; if (corner[c] !== 0) cnt[m.triangles[c]]++; }
  return sum.map((s, v) => s / Math.max(cnt[v], 1));
}

const blurred = (g: Grid, texel: number, spacing: number, on: boolean) => {
  const sigma = texel > 0 ? (0.5 * spacing) / texel : 0;
  return on && sigma > 0.6 ? gaussian(g, sigma, 'wrap') : g;
};

/**
 * Step 2: a height (model units) for every vertex of `carrier` from the
 * materials' maps (Dark STL's build_fields and vertex_heights). `source` is
 * the model's own mesh, where the texels are measured.
 */
export function reliefHeights(source: RMesh, carrier: RMesh, maps: Map<number, DecodedMaps>, s: DisplaceSettings, spacing: number, progress?: Progress): { heights: Float64Array; notes: string[]; used: number[] } {
  const n = carrier.positions.length / 3;
  const notes: string[] = [];
  const used: number[] = [];
  if (!source.uvs || !carrier.uvs) return { heights: new Float64Array(n), notes: ['The model has no UVs, so its maps cannot be read.'], used };
  const P = source.positions, T = source.triangles, UV = source.uvs;
  const slopes = new Map<number, SlopeLayer>(), fields = new Map<number, Field>(), extras = new Map<number, Field>();
  let screen = 0, zeroed = 0;
  const readable = <M extends { pic: Picture }>(map: M | undefined, what: string, left: string) => readableMap(map, what, left, notes);
  const nameOf = (mat: number) => s.materialNames?.[mat] || `material ${mat + 1}`;
  const materials = new Set<number>(source.material);
  if (s.source === 'none') return { heights: new Float64Array(n), notes, used };
  // a normal map's convention: forced, as the file states it, or read from the picture
  const greenOf = (pic: Picture, stated: GreenConvention | undefined, what: string): GreenConvention => {
    if (s.green !== 'auto') return s.green;
    if (stated) return stated;
    const d = detectConvention(pic);
    if (d.ratio < 1.3) notes.push(`${what}: it isn't clear which way its green channel points (read as ${d.convention === 'opengl' ? 'OpenGL' : 'DirectX'}); if the relief looks inside out, choose the other.`);
    return d.convention;
  };
  for (const mat of materials) {
    const mm = maps.get(mat);
    if (!mm) continue;
    // this material's own strength on top: 0 leaves it out
    const k0 = s.materialStrength?.[mat] ?? 1;
    if (k0 === 0) { if (mm.normal || mm.height) zeroed++; continue; }
    const strength = s.strength * k0;
    const faces = facesOf(source, mat);
    const chosen = chosenMaps(mm, s.source);
    const height = chosen.height;
    const normal = readable(chosen.normal, `The normal map of ${nameOf(mat)}`, 'That material is left flat.');
    if (height) {
      const rep = height.repeat ?? [1, 1], off = height.offset ?? [0, 0];
      const texel = texelWorldSize(P, T, faces, UV, height.pic.width, height.pic.height, rep);
      const g = greyHeights(height.pic, height.midLevel ?? 0.5);
      const k = (height.depth ?? s.depth) * strength;
      for (let i = 0; i < g.data.length; i++) g.data[i] *= k;
      fields.set(mat, { world: blurred(g, texel, spacing, s.prefilter), repeat: rep, offset: off });
      used.push(mat);
    } else if (normal) {
      const rep = normal.repeat ?? [1, 1], off = normal.offset ?? [0, 0];
      const texel = texelWorldSize(P, T, faces, UV, normal.pic.width, normal.pic.height, rep);
      let { p, q } = normalSlopes(normal.pic, greenOf(normal.pic, normal.green, `The normal map of ${nameOf(mat)}`));
      const [bp, bq] = slopeBias(p, q);
      if (bp || bq) for (let i = 0; i < p.data.length; i++) { p.data[i] -= bp; q.data[i] -= bq; }
      if (s.prefilter && texel > 0 && (0.5 * spacing) / texel > 0.6) { p = gaussian(p, (0.5 * spacing) / texel, 'wrap'); q = gaussian(q, (0.5 * spacing) / texel, 'wrap'); }
      slopes.set(mat, { p, q, texel: texel * strength * (normal.scale ?? 1), uvScale: rep, uvOffset: off });
      screen = Math.max(screen, s.detailFraction * Math.max(p.width, p.height) * texel);
      used.push(mat);
    }
    const detail = s.detail && (height || normal) ? readable(mm.detailNormal, `The detail normal map of ${nameOf(mat)}`, 'Its detail is left out.') : undefined;
    if (detail) {
      const d = detail, rep = d.repeat ?? [1, 1], off = d.offset ?? [0, 0];
      const texel = texelWorldSize(P, T, faces, UV, d.pic.width, d.pic.height, rep);
      const g = heightFromNormalMap(d.pic, greenOf(d.pic, d.green ?? normal?.green, `The detail normal map of ${nameOf(mat)}`), 0.125);
      const k = texel * strength * s.detailStrength * (d.strength ?? 1);
      for (let i = 0; i < g.data.length; i++) g.data[i] *= k;
      extras.set(mat, { world: blurred(g, texel, spacing, s.prefilter), repeat: rep, offset: off });
    }
  }
  let heights: Float64Array;
  if (slopes.size) {
    heights = integrateOnMesh(carrier, slopes, screen, { edgeKeeping: s.edgeKeeping, progress });
    if (fields.size) { const add = cornerMean(carrier, sampleCorners(carrier, fields)); heights = heights.map((h, v) => h + add[v]); }
  } else if (fields.size) {
    progress?.(0, 'Matching heights across UV seams');
    const undisplaced = new Set([...materials].filter((m) => !fields.has(m)));
    heights = seamConsistentHeights(carrier, sampleCorners(carrier, fields), undisplaced);
  } else heights = new Float64Array(n);
  if (extras.size) { const add = cornerMean(carrier, sampleCorners(carrier, extras)); heights = heights.map((h, v) => h + add[v]); }
  if (!used.length) notes.push(zeroed ? 'Every material with a map has a strength of 0, so nothing is displaced.' : 'No material has a normal or height map to displace by.');
  return { heights, notes, used };
}

export interface Displaced {
  /** the displaced (and maybe simplified) model, its UVs, colours, materials, parts and paint carried */
  model: FinishedModel;
  /** vertices of the evened-out mesh */
  vertices: number;
  /** largest height, model units */
  most: number;
  thin: ThinInfo | null;
  notes: string[];
}

/**
 * Mesh and Displace on a model (watertight or as opened): evened out,
 * displaced by the materials' maps, maybe simplified. `maps` by material
 * index; with none, or a strength of 0, the mesh is only evened out.
 */
export function displaceModel(input: FinishSource, maps: Map<number, DecodedMaps>, settings: Partial<DisplaceSettings> = {}, progress?: Progress): Displaced {
  const s = { ...DISPLACE_DEFAULTS, ...settings };
  const welded = weld(input.mesh);
  const src = weldSource(input, welded);
  const area = s.selection && pickFaces(s.selection, 1, welded.kept);
  // no maps, or none of their relief: Mesh alone
  const meshOnly = !maps.size || s.strength === 0 || s.source === 'none';
  const sub = (lo: number, hi: number): Progress | undefined => progress && ((f, t) => progress(lo + (hi - lo) * f, t));
  progress?.(0, 'Evening out the mesh');
  const base = engineMesh(src);
  const even = area ? refineSelected(base, area, s.targetVertices, s.smooth, sub(0, 0.4), !meshOnly, s.method, s.countSelected) : evenOut(base, s.targetVertices, s.smooth, sub(0, 0.4), s.method);
  const carrier = even.mesh;
  const notes = [...even.notes];
  progress?.(0.4, meshOnly ? 'Evened out' : 'Working out the heights');
  const r = meshOnly ? { heights: new Float64Array(carrier.positions.length / 3), notes: [] } : reliefHeights(base, carrier, maps, s, even.spacing, sub(0.4, 0.75));
  notes.push(...r.notes);
  let heights = r.heights;
  if (s.maxDisplacement > 0) heights = heights.map((h) => Math.min(Math.max(h, -s.maxDisplacement), s.maxDisplacement));
  if (area) {
    const weights = regionWeights(carrier, (f) => !!area[carrier.parent![f]], Math.max(1, 2 * even.spacing));
    heights = heights.map((h, v) => h * weights[v]);
  }
  let normals = vertexNormals(carrier.positions, carrier.triangles);
  let thin: ThinInfo | null = null;
  if (s.thinParts && heights.some((h) => h !== 0)) {
    progress?.(0.75, 'Keeping thin parts from passing through themselves');
    const k = keepThinParts(carrier, heights, normals, s.thinRoom, sub(0.75, 0.85));
    heights = k.heights; normals = k.normals; thin = k.info;
    if (thin.capped) notes.push(`Thin parts: the relief of ${thin.capped.toLocaleString('en')} vertices was lowered (by up to ${thin.maxReduction.toFixed(2)} mm) to keep it from passing through the surface behind or beside it.`);
  }
  const P = carrier.positions.slice();
  let most = 0;
  for (let v = 0; v < heights.length; v++) {
    for (let d = 0; d < 3; d++) P[v * 3 + d] += normals[v * 3 + d] * heights[v];
    most = Math.max(most, Math.abs(heights[v]));
  }
  const moved: RMesh = { ...carrier, positions: P };
  progress?.(0.85, s.simplifyTo > 0 ? 'Simplifying' : 'Carrying the paint');
  const model = carry(src, moved, s.simplifyTo, sub(0.85, 1), 0, area);
  return { model, vertices: carrier.positions.length / 3, most, thin, notes };
}

/** The model's UVs, colours, materials, parts and paint on a mesh made from it (`m.parent`, `m.bary`), simplified to `simplifyTo` triangles if above it (creases sharper than `sharp` degrees kept). */
export function carry(src: FinishSource, m: RMesh, simplifyTo = 0, progress?: Progress, sharp = 0, selection?: Uint8Array): FinishedModel {
  const nf = m.triangles.length / 3;
  const parent = m.parent!, bary = m.bary!;
  // a triangle's colour: its parent's, or where the parent is painted in part, the colour at its middle
  const trees = new Map<number, PaintNode | null>();
  const codes = src.paint?.codes;
  const paintOf = (f: number) => {
    if (!src.paint) return 0;
    const g = parent[f];
    const code = codes?.get(g);
    if (!code) return src.paint.colour[g] ?? 0;
    let tree = trees.get(g);
    if (tree === undefined) { tree = decodePaint(code, (st) => Math.max(0, st - 1)); trees.set(g, tree); }
    if (!tree) return src.paint.colour[g] ?? 0;
    const b: Bary = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) b[j] += bary[f * 9 + k * 3 + j] / 3;
    return leafAt(tree, b);
  };
  let mesh: IndexedMesh = { positions: Float32Array.from(m.positions), triangles: Uint32Array.from(m.triangles) };
  // per corner of `m`: its colour from the parent's corners
  let colours: Uint8Array | null = null;
  const VC = src.vertexColours;
  if (VC) {
    colours = new Uint8Array(nf * 9);
    for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) for (let ch = 0; ch < 3; ch++) {
      let x = 0;
      for (let j = 0; j < 3; j++) x += bary[f * 9 + k * 3 + j] * VC[parent[f] * 9 + j * 3 + ch];
      colours[f * 9 + k * 3 + ch] = Math.round(Math.min(255, Math.max(0, x)));
    }
  }
  let uvs = m.uvs;
  let from: ArrayLike<number> = Int32Array.from({ length: nf }, (_, f) => f);
  if (simplifyTo > 0 && nf > simplifyTo) {
    const labels = new Map<string, number>();
    const label = Int32Array.from({ length: nf }, (_, f) => {
      if (!selection) return m.material[f] * 256 + paintOf(f);
      const key = [m.group[f], m.material[f], paintOf(f)].join('/');
      if (!labels.has(key)) labels.set(key, labels.size);
      return labels.get(key)!;
    });
    const fixed = selection && new Uint8Array(m.positions.length / 3);
    if (selection && fixed) {
      for (let f = 0; f < nf; f++) if (!selection[parent[f]]) {
        for (let k = 0; k < 3; k++) fixed[m.triangles[3 * f + k]] = 1;
      }
    }
    const d = decimate({ positions: m.positions, triangles: m.triangles, label, uvs: m.uvs ?? undefined }, { target: simplifyTo, sharp, progress, fixed });
    if (m.uvs) uvs = decimatedUvs({ positions: m.positions, triangles: m.triangles, uvs: m.uvs }, d);
    if (colours) colours = nearestCornerColours(m.positions, m.triangles, colours, d.positions, d.triangles, d.source);
    mesh = { positions: Float32Array.from(d.positions), triangles: Uint32Array.from(d.triangles) };
    from = d.source;
  }
  const n = mesh.triangles.length / 3;
  const faceMaterial = new Uint16Array(n), faceGroup = new Uint32Array(n);
  const colour = src.paint ? new Uint8Array(n) : null;
  const preserved = new Map<number, string>();
  for (let f = 0; f < n; f++) {
    const g = from[f];
    faceMaterial[f] = m.material[g]; faceGroup[f] = m.group[g];
    if (selection && !selection[parent[g]]) {
      if (uvs && src.uvs) uvs.set(src.uvs.subarray(parent[g] * 6, parent[g] * 6 + 6), f * 6);
      if (colours && VC) colours.set(VC.subarray(parent[g] * 9, parent[g] * 9 + 9), f * 9);
    }
    // An original face that survived with all three corners still has the
    // same paint coordinate system, including any split-triangle paint.
    const unchangedFace = selection && codes?.has(parent[g]) && [0, 1, 2].every((k) => {
      const v = mesh.triangles[3 * f + k] * 3, u = src.mesh.triangles[3 * parent[g] + k] * 3;
      return [0, 1, 2].every((d) => mesh.positions[v + d] === src.mesh.positions[u + d]);
    });
    if (colour && selection && (!selection[parent[g]] || unchangedFace)) {
      colour[f] = src.paint!.colour[parent[g]];
      const code = codes?.get(parent[g]);
      if (code) preserved.set(f, code);
    } else if (colour) colour[f] = paintOf(g);
  }
  return {
    mesh, uvs: uvs ? Float32Array.from(uvs) : null, vertexColours: colours, faceMaterial, faceGroup,
    // codes of triangles painted in part don't carry onto new triangles: each takes its colour
    paint: colour ? { colour, codes: preserved } : null, nearest: 0,
  };
}

function nearestCornerColours(P: ArrayLike<number>, T: ArrayLike<number>, C: Uint8Array, Q: ArrayLike<number>, U: ArrayLike<number>, source: ArrayLike<number>): Uint8Array {
  const n = U.length / 3, out = new Uint8Array(n * 9);
  for (let f = 0; f < n; f++) {
    const g = source[f];
    for (let k = 0; k < 3; k++) {
      const v = U[f * 3 + k];
      let best = 0, bd = Infinity;
      for (let j = 0; j < 3; j++) {
        const w = T[g * 3 + j];
        const d = (P[w * 3] - Q[v * 3]) ** 2 + (P[w * 3 + 1] - Q[v * 3 + 1]) ** 2 + (P[w * 3 + 2] - Q[v * 3 + 2]) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      for (let ch = 0; ch < 3; ch++) out[f * 9 + k * 3 + ch] = C[g * 9 + best * 3 + ch];
    }
  }
  return out;
}

/** Simplify the model or selected faces, fixing the surrounding vertices. */
export function simplifyFaces(input: FinishSource, target: number, selection?: Uint8Array, progress?: Progress): FinishedModel {
  const welded = weld(input.mesh);
  const src = weldSource(input, welded);
  const area = selection && pickFaces(selection, 1, welded.kept);
  const outside = area?.reduce((n, on) => n + (on ? 0 : 1), 0) ?? 0;
  const m = fromIndexed(src.mesh, { uvs: src.uvs, material: src.faceMaterial, group: src.faceGroup });
  return carry(src, m, target + outside, progress, 45, area);
}
