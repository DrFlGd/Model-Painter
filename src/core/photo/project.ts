// Painting a model from photos of it: each photo, with the camera it was
// taken with (camera.ts), becomes a layer of colour over the model that
// texpaint.ts paints from as it paints from a texture (the same palette
// suggestion, reduction and splitting of triangles where colours change).
//
// For each photo:
// 1. A depth pass: every triangle drawn into a depth map in the photo's
//    frame (a small software rasteriser, perspective-correct depth, at most
//    DEPTH_SIZE across), so a point of the model is seen in the photo only
//    when nothing nearer the camera is in front of it.
// 2. How much the photo counts on each triangle: how squarely the triangle
//    faces the camera (the cosine between its normal and the way to the
//    camera, squared; nothing under FACING_MIN), times the share of it the
//    photo sees (four points of it tested against the depth map, inside the
//    picture and not on a see-through pixel).
// Painting then samples a triangle's points in every photo that counts on it
// (each point projected through the camera, so perspective is exact, and
// tested against the depth map), and the photos vote for the colour of each
// piece by those weights: where photos from two sides meet, the one that
// faces the surface more squarely wins it.
//
// Pure: runs in the texture worker, and in the tests.

import type { IndexedMesh } from '../mesh.ts';
import { cameraCentre, cameraMatrix, type Pinhole } from './camera.ts';

/** An RGBA picture, rows from the top (texpaint's Picture). */
export interface PhotoPicture { width: number; height: number; data: Uint8Array | Uint8ClampedArray }

/** A photo and the camera that took it (in the picture's pixels). */
export interface PhotoView { picture: PhotoPicture; camera: Pinhole }

/** A photo made ready to paint from. Plain data, so it can go to a worker. */
export interface PhotoLayer {
  picture: PhotoPicture;
  /** world (mm) → picture pixel, 3 × 4 row-major, w the depth in front of the camera (mm) */
  matrix: number[];
  /** per triangle: how much this photo counts there (0: it does not see it) */
  weights: Float32Array;
  /** nearest depth (mm) at each depth pixel, Infinity where nothing is */
  depth: Float32Array;
  depthWidth: number;
  depthHeight: number;
  /** depth pixels per picture pixel */
  depthScale: number;
  /** a point is seen when it is at most `tolerance` + depth × `slack` behind the nearest depth there (mm) */
  tolerance: number;
  slack: number;
}

/** The depth map is at most this many pixels across. */
export const DEPTH_SIZE = 1024;
/** a triangle turned further from the camera than this cosine (about 84°) takes nothing from the photo */
export const FACING_MIN = 0.1;
/** how squarely the triangle faces counts as this power of the cosine */
const FACING_POWER = 2;
/** a pixel this see-through or more is not part of the photo */
const ALPHA_MIN = 128;
/** see-through pixels this close to the photo's solid ones take their colour */
const BLEED = 2;

/**
 * Draws every triangle into a depth map of `width` × `height` pixels, the
 * picture's pixels times `scale`: the nearest depth (mm) at each pixel's
 * middle, Infinity where no triangle is.
 */
export function depthMap(mesh: IndexedMesh, matrix: ArrayLike<number>, width: number, height: number, scale: number): Float32Array {
  const depth = new Float32Array(width * height).fill(Infinity);
  const P = mesh.positions, T = mesh.triangles, M = matrix;
  const n = T.length / 3;
  const xs = [0, 0, 0], ys = [0, 0, 0], ws = [0, 0, 0];
  for (let f = 0; f < n; f++) {
    let behind = false;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
      const w = M[8] * x + M[9] * y + M[10] * z + M[11];
      if (!(w > 1e-6)) { behind = true; break; }
      xs[k] = ((M[0] * x + M[1] * y + M[2] * z + M[3]) / w) * scale;
      ys[k] = ((M[4] * x + M[5] * y + M[6] * z + M[7]) / w) * scale;
      ws[k] = w;
    }
    if (behind) continue; // a triangle reaching behind the camera is left out
    const area = (xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0]);
    if (!(Math.abs(area) > 1e-12)) continue;
    const x0 = Math.max(0, Math.floor(Math.min(xs[0], xs[1], xs[2]))), x1 = Math.min(width - 1, Math.ceil(Math.max(xs[0], xs[1], xs[2])));
    const y0 = Math.max(0, Math.floor(Math.min(ys[0], ys[1], ys[2]))), y1 = Math.min(height - 1, Math.ceil(Math.max(ys[0], ys[1], ys[2])));
    if (x0 > x1 || y0 > y1) continue;
    const i0 = 1 / ws[0], i1 = 1 / ws[1], i2 = 1 / ws[2];
    const inv = 1 / area;
    for (let py = y0; py <= y1; py++) {
      const cy = py + 0.5;
      for (let px = x0; px <= x1; px++) {
        const cx = px + 0.5;
        // barycentric weights of the pixel's middle
        const b0 = ((xs[1] - cx) * (ys[2] - cy) - (xs[2] - cx) * (ys[1] - cy)) * inv;
        const b1 = ((xs[2] - cx) * (ys[0] - cy) - (xs[0] - cx) * (ys[2] - cy)) * inv;
        const b2 = 1 - b0 - b1;
        if (b0 < -1e-7 || b1 < -1e-7 || b2 < -1e-7) continue;
        // 1 / depth is linear across the picture
        const d = 1 / (b0 * i0 + b1 * i1 + b2 * i2);
        const at = py * width + px;
        if (d < depth[at]) depth[at] = d;
      }
    }
  }
  return depth;
}

/**
 * Where the photo sees a world point: the index of its picture pixel, or −1
 * when it is behind the camera, outside the picture, on a see-through pixel,
 * or hidden behind something nearer.
 */
export function seenAt(layer: PhotoLayer, x: number, y: number, z: number): number {
  const M = layer.matrix;
  const w = M[8] * x + M[9] * y + M[10] * z + M[11];
  if (!(w > 1e-6)) return -1;
  const u = (M[0] * x + M[1] * y + M[2] * z + M[3]) / w, v = (M[4] * x + M[5] * y + M[6] * z + M[7]) / w;
  const pic = layer.picture;
  if (!(u >= 0 && v >= 0 && u < pic.width && v < pic.height)) return -1;
  const at = (v | 0) * pic.width + (u | 0);
  if (pic.data[at * 4 + 3] < ALPHA_MIN) return -1;
  const dx = Math.min(layer.depthWidth - 1, (u * layer.depthScale) | 0), dy = Math.min(layer.depthHeight - 1, (v * layer.depthScale) | 0);
  const nearest = layer.depth[dy * layer.depthWidth + dx];
  return w <= nearest + layer.tolerance + w * layer.slack ? at : -1;
}

/** Where the photo has a world point, seen or not (clamped into the picture), or −1 behind the camera. */
export function pixelAt(layer: PhotoLayer, x: number, y: number, z: number): number {
  const M = layer.matrix;
  const w = M[8] * x + M[9] * y + M[10] * z + M[11];
  if (!(w > 1e-6)) return -1;
  const pic = layer.picture;
  const u = Math.min(pic.width - 1, Math.max(0, ((M[0] * x + M[1] * y + M[2] * z + M[3]) / w) | 0));
  const v = Math.min(pic.height - 1, Math.max(0, ((M[4] * x + M[5] * y + M[6] * z + M[7]) / w) | 0));
  return v * pic.width + u;
}

/** The pixel area (picture pixels) a triangle given by its corners covers in the photo, 0 when behind it. */
export function pixelArea(layer: PhotoLayer, a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>): number {
  const M = layer.matrix;
  const q = (p: ArrayLike<number>) => {
    const w = M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11];
    return w > 1e-6 ? [(M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3]) / w, (M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7]) / w] : null;
  };
  const A = q(a), B = q(b), C = q(c);
  if (!A || !B || !C) return 0;
  return Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2;
}

/**
 * The picture with its see-through pixels next to solid ones (within
 * `reach` pixels) taken solid in the colour of the nearest, so a point on
 * the very edge of the model, a pixel off in the photo, still has a colour.
 * The picture itself when it has no see-through pixels.
 */
export function bleed(pic: PhotoPicture, reach = BLEED): PhotoPicture {
  const { width: w, height: h } = pic;
  let any = false;
  for (let i = 3; i < pic.data.length; i += 4) if (pic.data[i] < ALPHA_MIN) { any = true; break; }
  if (!any) return pic;
  let cur = new Uint8Array(pic.data);
  for (let pass = 0; pass < reach; pass++) {
    const next = new Uint8Array(cur);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (cur[i + 3] >= ALPHA_MIN) continue;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = (ny * w + nx) * 4;
        if (cur[j + 3] < ALPHA_MIN) continue;
        next[i] = cur[j]; next[i + 1] = cur[j + 1]; next[i + 2] = cur[j + 2]; next[i + 3] = 255;
        break;
      }
    }
    cur = next;
  }
  return { width: w, height: h, data: cur };
}

/** A photo made ready to paint from: its depth map and how much it counts on each triangle of the mesh. */
export function photoLayer(mesh: IndexedMesh, view: PhotoView): PhotoLayer {
  const pic = bleed(view.picture), cam = view.camera;
  const matrix = cameraMatrix(cam);
  const depthScale = Math.min(1, DEPTH_SIZE / Math.max(pic.width, pic.height));
  const depthWidth = Math.max(1, Math.round(pic.width * depthScale)), depthHeight = Math.max(1, Math.round(pic.height * depthScale));
  const depth = depthMap(mesh, matrix, depthWidth, depthHeight, depthScale);
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  // the model's size sets how far behind the nearest surface still counts as on it; a depth pixel's
  // footprint (depth / focal length in depth pixels) another part, for surfaces seen at a slant
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
  if (!P.length) { lo = [0, 0, 0]; hi = [0, 0, 0]; }
  const diagonal = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const layer: PhotoLayer = {
    picture: pic, matrix, weights: new Float32Array(n), depth, depthWidth, depthHeight, depthScale,
    tolerance: Math.max(diagonal * 0.004, 0.05), slack: 2 / (cam.f * depthScale),
  };
  const C = cameraCentre(cam);
  const pt = [0, 0, 0];
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (!(nl > 0)) continue;
    const mx = (P[a] + P[b] + P[c]) / 3, my = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, mz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const tx = C[0] - mx, ty = C[1] - my, tz = C[2] - mz;
    const facing = (nx * tx + ny * ty + nz * tz) / (nl * Math.hypot(tx, ty, tz));
    if (!(facing > FACING_MIN)) continue;
    // the middle and three points between it and the corners
    let seen = 0;
    for (let k = 0; k < 4; k++) {
      if (k === 0) { pt[0] = mx; pt[1] = my; pt[2] = mz; } else {
        const v = T[f * 3 + k - 1] * 3;
        for (let d = 0; d < 3; d++) pt[d] = 0.4 * [mx, my, mz][d] + 0.6 * P[v + d];
      }
      if (seenAt(layer, pt[0], pt[1], pt[2]) >= 0) seen++;
    }
    if (seen) layer.weights[f] = (seen / 4) * facing ** FACING_POWER;
  }
  return layer;
}

/** How many triangles each photo, and any of them, sees. */
export function seenCounts(layers: PhotoLayer[], faces: number): { each: number[]; any: number } {
  let any = 0;
  for (let f = 0; f < faces; f++) if (layers.some((l) => l.weights[f] > 0)) any++;
  return { each: layers.map((l) => l.weights.reduce((s, w) => s + (w > 0 ? 1 : 0), 0)), any };
}
