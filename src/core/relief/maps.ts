// Height from a model's own maps, as Dark STL's textures/heightmap.py reads
// them: a normal map's slopes (tangent space; the green channel read by its
// convention: OpenGL, green up, as docs/INTERCHANGE.md §4.2 has it), the
// small slope every normal map reads where it is flat taken out, slopes
// integrated into heights over the texture (a least-squares Poisson solve by
// the discrete cosine transform, Neumann borders) with a high-pass for a
// detail map, a grey height map read about its middle grey; pictures read
// bilinearly or bicubically (Catmull–Rom) at UVs with wrap-around (V down
// the picture), Gaussian blurs as scipy.ndimage's, and the size of a texel on
// the model. Pure.

import type { Picture } from '../texpaint.ts';

/** A grid of numbers (one channel), row 0 at the top. */
export interface Grid { width: number; height: number; data: Float32Array }

const grid = (width: number, height: number): Grid => ({ width, height, data: new Float32Array(width * height) });

/**
 * The height gradient of a normal map per texel: p = dh/dx (x right) and
 * q = dh/dy (y down the picture), heights in texels (Dark STL's
 * normal_map_slopes). OpenGL convention: green up.
 */
export function normalSlopes(pic: Picture, convention: 'opengl' | 'directx' = 'opengl', maxSlope = 4): { p: Grid; q: Grid } {
  const { width: w, height: h, data } = pic;
  const p = grid(w, h), q = grid(w, h);
  const floor = 1 / (maxSlope + 1e-6);
  for (let i = 0; i < w * h; i++) {
    // float32, as numpy reads the picture
    const nx = Math.fround(Math.fround(data[i * 4] / 255) * 2 - 1), ny = Math.fround(Math.fround(data[i * 4 + 1] / 255) * 2 - 1);
    let nz = Math.fround(Math.sqrt(Math.min(1, Math.max(0, Math.fround(1 - Math.fround(nx * nx) - Math.fround(ny * ny))))));
    nz = Math.max(nz, Math.fround(floor));
    const a = -nx / nz, b = convention === 'directx' ? -ny / nz : ny / nz;
    p.data[i] = Math.max(-maxSlope, Math.min(maxSlope, a));
    q.data[i] = Math.max(-maxSlope, Math.min(maxSlope, b));
  }
  return { p, q };
}

/**
 * A normal map made ready to read as an ordinary tangent-space one:
 * - kept "DXT5nm" style (X in alpha, Y in green, red holding nothing or a
 *   mask, blue not Z): turned into an ordinary one, as Dark STL's
 *   unswizzled_normal does (`swizzled`);
 * - one that can't be a tangent-space normal map at all (`unreadable`): most
 *   of it leaning more than 45°, or its X or Y leaning one way on average,
 *   where a real one is mostly flat. Its X was lost (a mask in red, as
 *   Dark STL before 0.63.1 exported StarCraft II maps) or it is an
 *   object-space map; integrated, it gives relief tens of millimetres high.
 */
export function readableNormal(pic: Picture): { pic: Picture; swizzled: boolean; unreadable: boolean } {
  let r = readCache.get(pic);
  if (!r) { r = readNormal(pic); readCache.set(pic, r); }
  return r;
}
const readCache = new WeakMap<Picture, { pic: Picture; swizzled: boolean; unreadable: boolean }>();
function readNormal(pic: Picture): { pic: Picture; swizzled: boolean; unreadable: boolean } {
  const { width: w, height: h, data } = pic, n = w * h;
  if (!n) return { pic, swizzled: false, unreadable: false };
  // X in alpha: the alpha isn't all opaque, and red is flat or blue can't be Z
  let aMin = 255, rSum = 0, rSq = 0;
  const blue = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const a = data[i * 4 + 3]; if (a < aMin) aMin = a; const r = data[i * 4] / 255; rSum += r; rSq += r * r; blue[i] = data[i * 4 + 2]; }
  const rStd = Math.sqrt(Math.max(0, rSq / n - (rSum / n) ** 2));
  let source = pic, swizzled = false;
  if (aMin < 0.98 * 255 && (rStd < 0.05 || median(blue) < 0.4 * 255)) {
    const out = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const x = data[i * 4 + 3] / 127.5 - 1, y = data[i * 4 + 1] / 127.5 - 1;
      const z = Math.sqrt(Math.min(1, Math.max(0, 1 - x * x - y * y)));
      out[i * 4] = data[i * 4 + 3]; out[i * 4 + 1] = data[i * 4 + 1]; out[i * 4 + 2] = Math.round((z * 0.5 + 0.5) * 255); out[i * 4 + 3] = 255;
    }
    source = { width: w, height: h, data: out };
    swizzled = true;
  }
  // mostly flat, about no lean on average, as every tangent-space map is
  const D = source.data;
  let steep = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    const x = D[i * 4] / 127.5 - 1, y = D[i * 4 + 1] / 127.5 - 1;
    sx += x; sy += y;
    if (x * x + y * y > 0.5) steep++;
  }
  const unreadable = steep > 0.5 * n || Math.abs(sx / n) > 0.5 || Math.abs(sy / n) > 0.5;
  return { pic: source, swizzled, unreadable };
}

/**
 * The slope a normal map reads where it is flat (the median of the
 * near-flat texels), which would integrate into a tilt; zero when too few
 * texels are flat to tell (Dark STL's slope_bias).
 */
export function slopeBias(p: Grid, q: Grid, mask?: Uint8Array | null): [number, number] {
  const n = p.data.length;
  let used = 0;
  const fp: number[] = [], fq: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mask && !mask[i]) continue;
    used++;
    if (Math.abs(p.data[i]) < 0.06 && Math.abs(q.data[i]) < 0.06) { fp.push(p.data[i]); fq.push(q.data[i]); }
  }
  if (fp.length < 0.05 * used) return [0, 0];
  return [median(fp), median(fq)];
}

export function median(xs: ArrayLike<number>): number {
  const s = Float64Array.from(xs).sort();
  if (!s.length) return 0;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** A grey picture read about `midLevel` (0..1 of white): lighter is up, darker down (Dark STL's height_from_grayscale; red only when the channels agree). */
export function greyHeights(pic: Picture, midLevel = 0.5): Grid {
  const { width: w, height: h, data } = pic;
  const out = grid(w, h);
  let grey = true;
  for (let i = 0; i < w * h && grey; i++) if (Math.abs(data[i * 4] - data[i * 4 + 1]) > 0) grey = false;
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4] / 255, g = data[i * 4 + 1] / 255, b = data[i * 4 + 2] / 255;
    out.data[i] = (grey ? r : 0.2126 * r + 0.7152 * g + 0.0722 * b) - midLevel;
  }
  return out;
}

// ---------- sampling ----------

/** A grid read bilinearly at (u, v), V down the picture, wrapping round (Dark STL's sample_bilinear). */
export function sampleBilinear(g: Grid, u: number, v: number): number {
  const { width: w, height: h, data } = g;
  const x = u * w - 0.5, y = v * h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const X0 = ((x0 % w) + w) % w, Y0 = ((y0 % h) + h) % h, X1 = (X0 + 1) % w, Y1 = (Y0 + 1) % h;
  const top = data[Y0 * w + X0] * (1 - fx) + data[Y0 * w + X1] * fx;
  const bot = data[Y1 * w + X0] * (1 - fx) + data[Y1 * w + X1] * fx;
  return top * (1 - fy) + bot * fy;
}

/** A grid read with Catmull–Rom weights at (u, v), wrapping round (Dark STL's sample_bicubic): smooth between texels. */
export function sampleBicubic(g: Grid, u: number, v: number): number {
  const { width: w, height: h, data } = g;
  const x = u * w - 0.5, y = v * h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const tx = Math.fround(x - x0), ty = Math.fround(y - y0);
  const wx = cubicWeights(tx), wy = cubicWeights(ty);
  let out = 0;
  for (let a = 0; a < 4; a++) {
    const row = ((((y0 + a - 1) % h) + h) % h) * w;
    let acc = 0;
    for (let b = 0; b < 4; b++) acc += data[row + ((((x0 + b - 1) % w) + w) % w)] * wx[b];
    out += acc * wy[a];
  }
  return out;
}

function cubicWeights(t: number): [number, number, number, number] {
  const t2 = Math.fround(t * t), t3 = Math.fround(t2 * t);
  return [
    Math.fround(Math.fround(-0.5 * t3 + t2) - 0.5 * t), Math.fround(Math.fround(1.5 * t3 - 2.5 * t2) + 1),
    Math.fround(Math.fround(-1.5 * t3 + 2 * t2) + 0.5 * t), Math.fround(0.5 * t3 - 0.5 * t2),
  ];
}

// ---------- blurs ----------

/** A Gaussian blur as scipy.ndimage.gaussian_filter does it (separable, truncated at 4 sigma), 'reflect' or 'wrap' at the borders. */
export function gaussian(g: Grid, sigma: number, mode: 'reflect' | 'wrap' = 'reflect'): Grid {
  if (!(sigma > 0)) return { width: g.width, height: g.height, data: g.data.slice() };
  const r = Math.floor(4 * sigma + 0.5);
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp((-0.5 * i * i) / (sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const { width: w, height: h } = g;
  const at = (i: number, n: number) => {
    if (mode === 'wrap') return ((i % n) + n) % n;
    // half-sample symmetric: d c b a | a b c d | d c b a
    const period = 2 * n;
    let j = ((i % period) + period) % period;
    if (j >= n) j = period - 1 - j;
    return j;
  };
  const tmp = new Float64Array(w * h), out = grid(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += k[i + r] * g.data[y * w + at(x + i, w)];
    tmp[y * w + x] = acc;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += k[i + r] * tmp[at(y + i, h) * w + x];
    out.data[y * w + x] = acc;
  }
  return out;
}

// ---------- integrating over the texture ----------

/** Least-squares heights whose forward differences best match the slopes (Dark STL's integrate_slopes: a DCT Poisson solve, Neumann borders). */
export function integrateSlopes(p: Grid, q: Grid): Grid {
  const { width: w, height: h } = p;
  const fx = new Float64Array(w * h), fy = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) fx[y * w + x] = 0.5 * (p.data[y * w + x] + p.data[y * w + x + 1]);
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) fy[y * w + x] = 0.5 * (q.data[y * w + x] + q.data[(y + 1) * w + x]);
  const div = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let d = fx[y * w + x] + fy[y * w + x];
    if (x > 0) d -= fx[y * w + x - 1];
    if (y > 0) d -= fy[(y - 1) * w + x];
    div[y * w + x] = d;
  }
  const d = dct2(div, w, h, false);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const den = 2 * Math.cos((Math.PI * y) / h) - 2 + 2 * Math.cos((Math.PI * x) / w) - 2;
    d[y * w + x] = x === 0 && y === 0 ? 0 : d[y * w + x] / den;
  }
  const out = dct2(d, w, h, true);
  return { width: w, height: h, data: Float32Array.from(out) };
}

/** Takes out what a Gaussian blur of `sigma` keeps, so only detail is left (Dark STL's highpass, without a mask). */
export function highpass(g: Grid, sigma: number): Grid {
  if (!(sigma > 0)) return g;
  const low = gaussian(g, sigma, 'reflect');
  const out = grid(g.width, g.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = g.data[i] - low.data[i];
  return out;
}

/**
 * How far slopes are from being those of any real surface: the mean size of
 * their curl (the slopes around every square of four texels added up) over
 * the texels with some slope (and in `mask`, when given) (Dark STL's
 * curl_energy).
 */
export function curlEnergy(p: Grid, q: Grid, mask?: Uint8Array | null): number {
  const { width: w, height: h } = p, P = p.data, Q = q.data;
  const fx = (x: number, y: number) => (x < w - 1 ? 0.5 * (P[y * w + x] + P[y * w + x + 1]) : 0);
  const fy = (x: number, y: number) => (y < h - 1 ? 0.5 * (Q[y * w + x] + Q[(y + 1) * w + x]) : 0);
  let sum = 0, n = 0;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x;
    if (!(Math.abs(P[i]) + Math.abs(Q[i]) > 1e-3) || (mask && !mask[i])) continue;
    sum += Math.abs(fy(x + 1, y) - fy(x, y) - (fx(x, y + 1) - fx(x, y)));
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * Which way a normal map's green channel points, read from the picture
 * (Dark STL's detect_convention): slopes from a real height field have no
 * curl, and green read the wrong way round gives them a lot, so the reading
 * with less wins. Block compression adds texel-sized noise, so the slopes
 * are blurred by `sigma` texels first. `ratio` above 1 says how clear the
 * choice is (Dark STL calls it unclear under 1.3); with nothing to tell them
 * apart (a flat map) it is OpenGL, as glTF has it.
 */
export function detectConvention(pic: Picture, mask?: Uint8Array | null, sigma = 1.5): { convention: 'opengl' | 'directx'; ratio: number } {
  let { p, q } = normalSlopes(pic, 'directx');
  if (sigma > 0) { p = gaussian(p, sigma); q = gaussian(q, sigma); }
  const eDx = curlEnergy(p, q, mask);
  const flipped = { width: q.width, height: q.height, data: q.data.map((x) => -x) };
  const eGl = curlEnergy(p, flipped, mask);
  if (eDx === eGl) return { convention: 'opengl', ratio: 1 };
  return eDx < eGl ? { convention: 'directx', ratio: (eGl + 1e-9) / (eDx + 1e-9) } : { convention: 'opengl', ratio: (eDx + 1e-9) / (eGl + 1e-9) };
}

/** A normal map integrated into heights (texels) over the picture, with a high-pass of `detail` × its larger side (Dark STL's height_from_normal_map with no mask). */
export function heightFromNormalMap(pic: Picture, convention: 'opengl' | 'directx' = 'opengl', detail = 1 / 16): Grid {
  const { p, q } = normalSlopes(pic, convention);
  const h = integrateSlopes(p, q);
  return detail > 0 ? highpass(h, detail * Math.max(h.width, h.height)) : h;
}

// ---------- the discrete cosine transform ----------

/** The orthonormal 2D DCT-II (or its inverse, the DCT-III) of a w × h grid, row-major. */
export function dct2(data: Float64Array, w: number, h: number, inverse: boolean): Float64Array {
  const out = new Float64Array(data);
  const row = new Float64Array(Math.max(w, h));
  for (let y = 0; y < h; y++) {
    const r = dct1(out.subarray(y * w, y * w + w), inverse);
    out.set(r, y * w);
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) row[y] = out[y * w + x];
    const c = dct1(row.subarray(0, h), inverse);
    for (let y = 0; y < h; y++) out[y * w + x] = c[y];
  }
  return out;
}

const cosTables = new Map<number, Float64Array>();

/** A 1D orthonormal DCT-II (or III): by an FFT (Makhoul) for a power of two, else directly. */
function dct1(x: Float64Array, inverse: boolean): Float64Array {
  const n = x.length;
  if (n === 1) return Float64Array.from(x);
  if ((n & (n - 1)) === 0) return inverse ? idctFft(x) : dctFft(x);
  let table = cosTables.get(n);
  if (!table) {
    table = new Float64Array(n * n);
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) table[k * n + i] = Math.cos((Math.PI * k * (2 * i + 1)) / (2 * n)) * (k === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n));
    cosTables.set(n, table);
  }
  const out = new Float64Array(n);
  if (!inverse) for (let k = 0; k < n; k++) { let s = 0; for (let i = 0; i < n; i++) s += table[k * n + i] * x[i]; out[k] = s; }
  else for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < n; k++) s += table[k * n + i] * x[k]; out[i] = s; }
  return out;
}

function dctFft(x: Float64Array): Float64Array {
  const n = x.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n / 2; i++) { re[i] = x[2 * i]; re[n - 1 - i] = x[2 * i + 1]; }
  fft(re, im, false);
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const a = (-Math.PI * k) / (2 * n);
    out[k] = (re[k] * Math.cos(a) - im[k] * Math.sin(a)) * (k === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n));
  }
  return out;
}

function idctFft(X: Float64Array): Float64Array {
  const n = X.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  const c = (k: number) => (k >= n ? 0 : X[k] / (k === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n)));
  for (let k = 0; k < n; k++) {
    // V_k = (X_k − i X_{n−k}) e^{iπk/2n}, X unnormalised
    const a = (Math.PI * k) / (2 * n), xr = c(k), xi = k === 0 ? 0 : -c(n - k);
    re[k] = xr * Math.cos(a) - xi * Math.sin(a);
    im[k] = xr * Math.sin(a) + xi * Math.cos(a);
  }
  fft(re, im, true);
  const out = new Float64Array(n);
  for (let i = 0; i < n / 2; i++) { out[2 * i] = re[i]; out[2 * i + 1] = re[n - 1 - i]; }
  return out;
}

/** In-place radix-2 FFT (the inverse divided by n). */
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j], ai = im[i + j];
        const br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ar + br; im[i + j] = ai + bi;
        re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// ---------- texels on the model ----------

/** The median size of a texel on the model over some triangles, area weighted (Dark STL's texel_world_size). */
export function texelWorldSize(P: ArrayLike<number>, T: ArrayLike<number>, faces: ArrayLike<number>, uvs: ArrayLike<number>, width: number, height: number, scale: [number, number] = [1, 1]): number {
  const ratio: number[] = [], weight: number[] = [];
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const a3 = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const e1x = (uvs[f * 6 + 2] - uvs[f * 6]) * width * scale[0], e1y = (uvs[f * 6 + 3] - uvs[f * 6 + 1]) * height * scale[1];
    const e2x = (uvs[f * 6 + 4] - uvs[f * 6]) * width * scale[0], e2y = (uvs[f * 6 + 5] - uvs[f * 6 + 1]) * height * scale[1];
    const a2 = 0.5 * Math.abs(e1x * e2y - e1y * e2x);
    if (a2 > 1e-6 && a3 > 0) { ratio.push(Math.sqrt(a3 / a2)); weight.push(a3); }
  }
  if (!ratio.length) return 0;
  const order = ratio.map((_, i) => i).sort((x, y) => ratio[x] - ratio[y]);
  let total = 0;
  for (const w of weight) total += w;
  let acc = 0;
  for (const i of order) { acc += weight[i]; if (acc >= total / 2) return ratio[i]; }
  return ratio[order[order.length - 1]];
}
