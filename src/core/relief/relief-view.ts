// What Displace will do, to draw on the model before it is run (Remesh,
// Displace, Show on the model): for each material the map it is displaced
// by (its height map or normal map, chosen as reliefHeights chooses it from
// Heights from) and the heights that map works out to over the picture, in
// model units, with the overall strength, the material's own strength, a
// height map's depth and the detail normal map as displace.ts applies them.
// Worked out over the picture itself at a small size (a power of two, so the
// slopes integrate quickly), not on a refined mesh: a view, not the result.
// Pure.

import type { Picture } from '../texpaint.ts';
import { DISPLACE_DEFAULTS, chosenMaps, readableMap, type DecodedMaps, type DisplaceSettings, type GreenConvention } from './displace.ts';
import { detectConvention, greyHeights, heightFromNormalMap, highpass, integrateSlopes, normalSlopes, sampleBilinear, slopeBias, texelWorldSize, type Grid } from './maps.ts';

/** The settings the view follows: those of Displace that change the heights. */
export type ViewSettings = Pick<DisplaceSettings, 'source' | 'strength' | 'materialStrength' | 'green' | 'depth' | 'detail' | 'detailStrength' | 'detailFraction' | 'maxDisplacement' | 'materialNames'>;

/** The model as the view needs it: its triangles, UVs per corner and each triangle's material (to measure the texels). */
export interface ViewMesh { positions: ArrayLike<number>; triangles: ArrayLike<number>; uvs: ArrayLike<number> | null; faceMaterial: ArrayLike<number> }

export interface MaterialView {
  material: number;
  /** the map that moves it, or null: no map (or Heights from Nothing), so it stays as it is */
  kind: 'height' | 'normal' | null;
  /** that map as the file looks, made small; null with no map */
  picture: Picture | null;
  /** where the picture lies on the UVs: u × repeat + offset */
  repeat: [number, number];
  offset: [number, number];
  /** heights over the picture (row 0 at the top), model units: + out, − in; null with no map, or a strength of 0 (it stays flat) */
  heights: Grid | null;
}

export interface ReliefView {
  materials: MaterialView[];
  /** about the most any part moves, model units (a high percentile, so a stray texel doesn't set the scale) */
  most: number;
  notes: string[];
}

/** The largest power of two at or below `n`, and at most `most`. */
const pow2 = (n: number, most: number) => { let p = 1; while (p * 2 <= Math.min(n, most)) p *= 2; return p; };

/** A picture resampled (area-averaged where it shrinks) to `w` × `h`. */
export function resizePicture(pic: Picture, w: number, h: number): Picture {
  if (w === pic.width && h === pic.height) return pic;
  const out = new Uint8Array(w * h * 4), sx = pic.width / w, sy = pic.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let j = y0; j < y1 && j < pic.height; j++) for (let i = x0; i < x1 && i < pic.width; i++) {
        const k = (j * pic.width + i) * 4;
        r += pic.data[k]; g += pic.data[k + 1]; b += pic.data[k + 2]; a += pic.data[k + 3]; n++;
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}

/** A picture at a power-of-two size of at most `most` across, for the view. */
export function viewPicture(pic: Picture, most = 512): Picture {
  return resizePicture(pic, pow2(pic.width, most), pow2(pic.height, most));
}

/** A normal map's heights in texels, as Displace reads its slopes: the flat slope taken out, integrated, broad shapes left to the mesh. */
function normalHeights(pic: Picture, convention: GreenConvention, detailFraction: number): Grid {
  const { p, q } = normalSlopes(pic, convention);
  const [bp, bq] = slopeBias(p, q);
  if (bp || bq) for (let i = 0; i < p.data.length; i++) { p.data[i] -= bp; q.data[i] -= bq; }
  const h = integrateSlopes(p, q);
  return detailFraction > 0 ? highpass(h, detailFraction * Math.max(h.width, h.height)) : h;
}

/** Worked out once per picture and way of reading it (the view is drawn again as strengths change). */
const memo = new WeakMap<Picture, Map<string, Grid>>();
function once(pic: Picture, key: string, make: () => Grid): Grid {
  let m = memo.get(pic);
  if (!m) { m = new Map(); memo.set(pic, m); }
  let g = m.get(key);
  if (!g) { g = make(); m.set(key, g); }
  return g;
}
const texels = new WeakMap<object, Map<string, number>>();
function texelSize(mesh: ViewMesh, faces: () => number[], key: string, w: number, h: number, rep: [number, number]): number {
  let m = texels.get(mesh.triangles as object);
  if (!m) { m = new Map(); texels.set(mesh.triangles as object, m); }
  const k = `${key}:${w}x${h}:${rep[0]},${rep[1]}`;
  let t = m.get(k);
  if (t === undefined) { t = texelWorldSize(mesh.positions, mesh.triangles, faces(), mesh.uvs!, w, h, rep); m.set(k, t); }
  return t;
}

/**
 * The view of what Displace will do on `mesh` with each material's `maps`
 * (their pictures made small already, see viewPicture), for `count`
 * materials.
 */
export function reliefView(mesh: ViewMesh, maps: Map<number, DecodedMaps>, settings: Partial<ViewSettings>, count: number): ReliefView {
  const s = { ...DISPLACE_DEFAULTS, ...settings };
  const notes: string[] = [];
  const materials: MaterialView[] = [];
  const facesByMaterial = new Map<number, number[]>();
  const faces = (mat: number) => () => {
    let f = facesByMaterial.get(mat);
    if (!f) {
      f = [];
      for (let i = 0; i < mesh.faceMaterial.length; i++) if (mesh.faceMaterial[i] === mat) f.push(i);
      facesByMaterial.set(mat, f);
    }
    return f;
  };
  const greenOf = (pic: Picture, stated: GreenConvention | undefined, what: string): GreenConvention => {
    if (s.green !== 'auto') return s.green;
    if (stated) return stated;
    const d = detectConvention(pic);
    if (d.ratio < 1.3) notes.push(`${what}: it isn't clear which way its green channel points (read as ${d.convention === 'opengl' ? 'OpenGL' : 'DirectX'}).`);
    return d.convention;
  };
  const nameOf = (mat: number) => s.materialNames?.[mat] || `material ${mat + 1}`;
  for (let mat = 0; mat < count; mat++) {
    const mm = maps.get(mat);
    const chosen = mm && mesh.uvs ? chosenMaps(mm, s.source) : {};
    const height = chosen.height;
    const normal = readableMap(chosen.normal, `The normal map of ${nameOf(mat)}`, 'That material is left flat.', notes);
    const used = height ?? normal;
    if (!used) { materials.push({ material: mat, kind: null, picture: null, repeat: [1, 1], offset: [0, 0], heights: null }); continue; }
    const rep = used.repeat ?? [1, 1], off = used.offset ?? [0, 0];
    const strength = s.strength * (s.materialStrength?.[mat] ?? 1);
    const view: MaterialView = { material: mat, kind: height ? 'height' : 'normal', picture: used.pic, repeat: rep, offset: off, heights: null };
    materials.push(view);
    if (strength === 0) continue;
    const pic = used.pic;
    const texel = texelSize(mesh, faces(mat), `m${mat}`, pic.width, pic.height, rep);
    let g: Grid;
    if (height) {
      const unit = once(pic, `grey:${height.midLevel ?? 0.5}`, () => greyHeights(pic, height.midLevel ?? 0.5));
      const k = (height.depth ?? s.depth) * strength;
      g = { width: unit.width, height: unit.height, data: unit.data.map((x) => x * k) };
    } else {
      const conv = greenOf(pic, normal!.green, `The normal map of ${nameOf(mat)}`);
      const unit = once(pic, `normal:${conv}:${s.detailFraction}`, () => normalHeights(pic, conv, s.detailFraction));
      const k = texel * strength * (normal!.scale ?? 1);
      g = { width: unit.width, height: unit.height, data: unit.data.map((x) => x * k) };
    }
    // the detail normal map on top, read where each texel of this map lies on the UVs
    const d = s.detail ? readableMap(mm!.detailNormal, `The detail normal map of ${nameOf(mat)}`, 'Its detail is left out.', notes) : undefined;
    if (d) {
      const drep = d.repeat ?? [1, 1], doff = d.offset ?? [0, 0];
      const conv = greenOf(d.pic, d.green ?? normal?.green, `The detail normal map of ${nameOf(mat)}`);
      const unit = once(d.pic, `detail:${conv}`, () => heightFromNormalMap(d.pic, conv, 0.125));
      const k = texelSize(mesh, faces(mat), `m${mat}`, d.pic.width, d.pic.height, drep) * strength * s.detailStrength * (d.strength ?? 1);
      if (k) for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
        const u = ((x + 0.5) / g.width - off[0]) / rep[0], v = ((y + 0.5) / g.height - off[1]) / rep[1];
        g.data[y * g.width + x] += k * sampleBilinear(unit, u * drep[0] + doff[0], v * drep[1] + doff[1]);
      }
    }
    if (s.maxDisplacement > 0) for (let i = 0; i < g.data.length; i++) g.data[i] = Math.max(-s.maxDisplacement, Math.min(s.maxDisplacement, g.data[i]));
    view.heights = g;
  }
  // the scale: the 99.5th percentile of how far the texels move, over every material
  const sample: number[] = [];
  for (const m of materials) {
    if (!m.heights) continue;
    const step = Math.max(1, Math.floor(m.heights.data.length / 20000));
    for (let i = 0; i < m.heights.data.length; i += step) sample.push(Math.abs(m.heights.data[i]));
  }
  sample.sort((a, b) => a - b);
  const most = sample.length ? sample[Math.min(sample.length - 1, Math.floor(sample.length * 0.995))] : 0;
  return { materials, most, notes };
}

/**
 * Heights as greys (RGBA), as the view draws them: mid grey does not move,
 * lighter is pushed out and darker pushed in, white and black at `most`.
 */
export function reliefGreys(g: Grid, most: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(g.width * g.height * 4);
  const k = most > 0 ? 127.5 / most : 0;
  for (let i = 0; i < g.data.length; i++) {
    const v = Math.round(Math.max(0, Math.min(255, 127.5 + g.data[i] * k)));
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}
