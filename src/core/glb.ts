// The painted model as a coloured GLB (binary glTF 2.0), for sharing and for
// Blender and other 3D tools that know nothing of slicer paint. Two ways:
//
// * Vertex colours: the paint baked into triangles of their own (the leaves
//   made real, as `PaintModel.baked()` gives them), each corner carrying its
//   colour (COLOR_0), grouped into one primitive per colour with a material
//   of that colour and the filament's name, so the colours show with or
//   without vertex colours.
// * A baked texture: the model's own triangles (no more of them), each given
//   a place in an atlas (two triangles to a square cell) into which the paint
//   is drawn, leaf by leaf, as a PNG inside the GLB.
//
// Positions turn from millimetres, Z up, to glTF's metres, Y up. Pure: the
// PNG is deflated with CompressionStream, which the browser and Node both have.

import type { IndexedMesh } from './mesh.ts';
import type { RGB } from './colour.ts';
import { filamentName } from './colour-name.ts';
import { walkCode } from './paint-tree.ts';

export interface GlbInput {
  name: string;
  /** the triangles to write, each one colour (`faceMaterial`) */
  mesh: IndexedMesh;
  faceMaterial: ArrayLike<number>;
  palette: RGB[];
  names?: string[];
}

export interface TextureInput {
  name: string;
  /** the model's own triangles */
  mesh: IndexedMesh;
  faceMaterial: ArrayLike<number>;
  /** a triangle's slicer code, if it is painted in more than one colour (state = colour + 1) */
  code: (f: number) => string | undefined;
  palette: RGB[];
  names?: string[];
  /** the atlas's size in pixels (default: what gives each cell about 16 pixels, between 512 and 4096) */
  size?: number;
}

const srgbToLinear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** A GLB from a description and its binary chunk. */
function pack(json: object, bin: Uint8Array): Uint8Array {
  const pad = (b: Uint8Array, fill: number) => { const n = (b.length + 3) & ~3; if (n === b.length) return b; const o = new Uint8Array(n).fill(fill); o.set(b); return o; };
  const j = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20), b = pad(bin, 0);
  const out = new Uint8Array(12 + 8 + j.length + 8 + b.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  dv.setUint32(20 + j.length, b.length, true); dv.setUint32(24 + j.length, 0x004e4942, true); out.set(b, 28 + j.length);
  return out;
}

/** Collects buffer views into one binary chunk, each 4-byte aligned. */
class Bin {
  parts: Uint8Array[] = [];
  views: { buffer: 0; byteOffset: number; byteLength: number; target?: number }[] = [];
  length = 0;
  add(data: ArrayBufferView, target?: number): number {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) { this.parts.push(new Uint8Array(pad)); this.length += pad; }
    this.views.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length, ...(target ? { target } : {}) });
    this.parts.push(bytes);
    this.length += bytes.length;
    return this.views.length - 1;
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    return out;
  }
}

/** Corner positions of the triangles in `faces`, mm Z up → m Y up, and flat normals. */
function corners(mesh: IndexedMesh, faces: ArrayLike<number>) {
  const P = mesh.positions, T = mesh.triangles, n = faces.length;
  const pos = new Float32Array(n * 9), nor = new Float32Array(n * 9);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const f = faces[i];
    const v: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const s = T[f * 3 + k] * 3;
      const x = P[s] / 1000, y = P[s + 2] / 1000, z = -P[s + 1] / 1000;
      v.push([x, y, z]);
      pos.set([x, y, z], i * 9 + k * 3);
      if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
    }
    const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2], wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    if (!Number.isFinite(nx)) { nx = 0; ny = 1; nz = 0; }
    for (let k = 0; k < 3; k++) nor.set([nx, ny, nz], i * 9 + k * 3);
  }
  return { pos, nor, min, max };
}

const material = (c: RGB, name: string, extra: object = {}) => ({
  name, pbrMetallicRoughness: { baseColorFactor: [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2]), 1], metallicFactor: 0, roughnessFactor: 0.8, ...extra },
  doubleSided: true,
});

/**
 * A GLB of triangles in flat colours: one primitive (and material) per
 * colour used, every corner with its colour as COLOR_0 too.
 */
export function colouredGlb(m: GlbInput): Uint8Array {
  const n = m.mesh.triangles.length / 3;
  const byColour = new Map<number, number[]>();
  for (let f = 0; f < n; f++) { const c = m.faceMaterial[f] ?? 0; (byColour.get(c) ?? byColour.set(c, []).get(c)!).push(f); }
  const bin = new Bin();
  const accessors: object[] = [];
  const materials: object[] = [];
  const primitives: object[] = [];
  for (const [c, faces] of [...byColour].sort((a, b) => a[0] - b[0])) {
    const rgb = m.palette[c] ?? m.palette[0] ?? [200, 200, 200];
    const { pos, nor, min, max } = corners(m.mesh, faces);
    // linear colours as 16-bit numbers: 8 bits lose the dark colours
    const col = new Uint16Array(faces.length * 12);
    const lin = [0, 1, 2].map((k) => Math.round(srgbToLinear(rgb[k]) * 65535));
    for (let i = 0; i < faces.length * 3; i++) col.set([lin[0], lin[1], lin[2], 65535], i * 4);
    const a = accessors.length;
    accessors.push(
      { bufferView: bin.add(pos, 34962), componentType: 5126, count: faces.length * 3, type: 'VEC3', min, max },
      { bufferView: bin.add(nor, 34962), componentType: 5126, count: faces.length * 3, type: 'VEC3' },
      { bufferView: bin.add(col, 34962), componentType: 5123, normalized: true, count: faces.length * 3, type: 'VEC4' },
    );
    // the colour is in COLOR_0; glTF multiplies it by the material's, which stays white
    materials.push({ ...material([255, 255, 255], `Filament ${c + 1} ${filamentName(rgb, m.names?.[c])}`), extras: { colour: rgb } });
    primitives.push({ attributes: { POSITION: a, NORMAL: a + 1, COLOR_0: a + 2 }, material: materials.length - 1, mode: 4 });
  }
  const json = {
    asset: { version: '2.0', generator: 'Model Workshop' },
    scene: 0, scenes: [{ name: m.name, nodes: [0] }], nodes: [{ name: m.name, mesh: 0 }],
    meshes: [{ name: m.name, primitives }],
    materials, accessors,
    buffers: [{ byteLength: bin.length }], bufferViews: bin.views,
  };
  return pack(json, bin.bytes());
}

/** Where each triangle goes in the atlas: its size, the cell's size in pixels and the cells in a row. */
export function atlasLayout(triangles: number, size?: number): { size: number; cell: number; perRow: number } {
  const perRow = Math.max(1, Math.ceil(Math.sqrt(Math.ceil(triangles / 2))));
  const pow2 = (v: number) => 2 ** Math.ceil(Math.log2(Math.max(1, v)));
  let s = size ?? Math.min(4096, Math.max(512, pow2(perRow * 16)));
  if (Math.floor(s / perRow) < 4) s = Math.min(16384, pow2(perRow * 4));
  const cell = Math.floor(s / perRow);
  if (cell < 3) throw new Error(`${triangles.toLocaleString()} triangles are too many for a texture: save it with vertex colours`);
  return { size: s, cell, perRow };
}

/** The UV (0..1, V down) of the corners of triangle f in its atlas cell: three (u, v) pairs. */
function cellCorners(f: number, layout: { size: number; cell: number; perRow: number }): number[] {
  const c = f >> 1, col = c % layout.perRow, row = Math.floor(c / layout.perRow);
  // a pixel of margin all round the cell, so the cells don't bleed into each other
  const x0 = col * layout.cell + 1, y0 = row * layout.cell + 1, k = layout.cell - 2;
  const s = layout.size;
  // the lower half: corners at (0,0), (1,0), (0,1) of the cell; the upper: (1,1), (0,1), (1,0)
  const q = f & 1 ? [[1, 1], [0, 1], [1, 0]] : [[0, 0], [1, 0], [0, 1]];
  return q.flatMap(([u, v]) => [(x0 + u * k) / s, (y0 + v * k) / s]);
}

/** Fills the pixels whose middles are in the triangle (pixel coordinates), widened by `grow` pixels. */
function fillTriangle(img: Uint8Array, size: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number, rgb: RGB, grow: number) {
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) - grow)), maxX = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx) + grow));
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy) - grow)), maxY = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy) + grow));
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-12) return;
  const sign = area > 0 ? 1 : -1;
  // edge functions, each scaled to pixels so `grow` widens by that many pixels
  const edge = (px: number, py: number, x0: number, y0: number, x1: number, y1: number) => {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    return (sign * ((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0))) / l;
  };
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const px = x + 0.5, py = y + 0.5;
    if (edge(px, py, ax, ay, bx, by) >= -grow && edge(px, py, bx, by, cx, cy) >= -grow && edge(px, py, cx, cy, ax, ay) >= -grow) {
      const i = (y * size + x) * 4;
      img[i] = rgb[0]; img[i + 1] = rgb[1]; img[i + 2] = rgb[2]; img[i + 3] = 255;
    }
  }
}

/** The paint drawn into an atlas: RGBA pixels and every triangle's UVs (6 numbers each). */
export function bakeAtlas(m: TextureInput): { pixels: Uint8Array; size: number; uvs: Float32Array } {
  const n = m.mesh.triangles.length / 3;
  const layout = atlasLayout(n, m.size);
  const s = layout.size;
  const pixels = new Uint8Array(s * s * 4);
  const uvs = new Float32Array(n * 6);
  const colour = (c: number): RGB => m.palette[c] ?? m.palette[0] ?? [200, 200, 200];
  for (let f = 0; f < n; f++) {
    const uv = cellCorners(f, layout);
    uvs.set(uv, f * 6);
    const px = uv.map((v) => v * s);
    // the whole triangle in its main colour, a pixel wider so its edges don't sample the gap
    fillTriangle(pixels, s, px[0], px[1], px[2], px[3], px[4], px[5], colour(m.faceMaterial[f] ?? 0), 1);
    const code = m.code(f);
    if (!code) continue;
    walkCode(code, (w, state) => {
      const p: number[] = [];
      for (let k = 0; k < 3; k++) {
        const a = w[k * 3], b = w[k * 3 + 1], c = w[k * 3 + 2];
        p.push(a * px[0] + b * px[2] + c * px[4], a * px[1] + b * px[3] + c * px[5]);
      }
      fillTriangle(pixels, s, p[0], p[1], p[2], p[3], p[4], p[5], colour(Math.max(0, state - 1)), 0.35);
    });
  }
  return { pixels, size: s, uvs };
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (b: Uint8Array, crc = 0) => { let c = crc ^ 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  void writer.write(data as BufferSource);
  void writer.close();
  const chunks: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** RGBA pixels as a PNG (8-bit RGBA, no filtering). */
export async function encodePng(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** A GLB of the model's own triangles with the paint baked into a texture atlas. */
export async function texturedGlb(m: TextureInput): Promise<{ glb: Uint8Array; size: number }> {
  const n = m.mesh.triangles.length / 3;
  const atlas = bakeAtlas(m);
  const png = await encodePng(atlas.pixels, atlas.size, atlas.size);
  const all = Uint32Array.from({ length: n }, (_, i) => i);
  const { pos, nor, min, max } = corners(m.mesh, all);
  const bin = new Bin();
  const accessors = [
    { bufferView: bin.add(pos, 34962), componentType: 5126, count: n * 3, type: 'VEC3', min, max },
    { bufferView: bin.add(nor, 34962), componentType: 5126, count: n * 3, type: 'VEC3' },
    { bufferView: bin.add(atlas.uvs, 34962), componentType: 5126, count: n * 3, type: 'VEC2' },
  ];
  const image = bin.add(png);
  const json = {
    asset: { version: '2.0', generator: 'Model Workshop' },
    scene: 0, scenes: [{ name: m.name, nodes: [0] }], nodes: [{ name: m.name, mesh: 0 }],
    meshes: [{ name: m.name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, material: 0, mode: 4 }] }],
    // nearest-pixel sampling: each cell's colours stay crisp and never blend into the next cell
    materials: [material([255, 255, 255], `${m.name} paint`, { baseColorTexture: { index: 0 } })],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: image, mimeType: 'image/png', name: `${m.name} paint` }],
    accessors,
    buffers: [{ byteLength: bin.length }], bufferViews: bin.views,
  };
  return { glb: pack(json, bin.bytes()), size: atlas.size };
}
