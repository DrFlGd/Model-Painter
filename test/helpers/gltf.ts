// A GLB built in a test: a glTF description and the arrays its accessors
// hold, packed into one binary chunk.

import type { FileSource } from '../../src/core/model.ts';

type Typed = Float32Array | Uint16Array | Uint32Array | Uint8Array;
const COMPONENT = (a: Typed) => a instanceof Float32Array ? 5126 : a instanceof Uint32Array ? 5125 : a instanceof Uint16Array ? 5123 : 5121;

/** An accessor to add: its numbers and glTF type ('VEC3', 'MAT4'...). */
export interface Data { data: Typed; type: string; count?: number }

/**
 * A GLB of `json` with `data` added as accessors (in order, after any the
 * description has); write `{ "$": k }` where an accessor index is wanted.
 */
export function glb(json: Record<string, unknown>, data: Data[]): Uint8Array {
  const width: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const parts: Uint8Array[] = [];
  const views: unknown[] = [], accessors: unknown[] = [];
  let length = 0;
  for (const d of data) {
    const bytes = new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    const acc: Record<string, unknown> = { bufferView: views.length - 1, componentType: COMPONENT(d.data), count: d.count ?? d.data.length / width[d.type], type: d.type };
    if (d.type === 'VEC3' && d.data instanceof Float32Array) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < d.data.length; i++) { min[i % 3] = Math.min(min[i % 3], d.data[i]); max[i % 3] = Math.max(max[i % 3], d.data[i]); }
      acc.min = min; acc.max = max;
    }
    accessors.push(acc);
    parts.push(bytes, new Uint8Array(pad));
    length += bytes.length + pad;
  }
  const fill = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(fill);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      if (Object.keys(o).length === 1 && typeof o.$ === 'number') return o.$;
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fill(v)]));
    }
    return x;
  };
  const desc = { asset: { version: '2.0' }, ...(fill(json) as object), buffers: [{ byteLength: length }], bufferViews: views, accessors };
  let text = new TextEncoder().encode(JSON.stringify(desc));
  const tpad = (4 - (text.length % 4)) % 4;
  text = Uint8Array.from([...text, ...new Array(tpad).fill(0x20)]);
  const total = 12 + 8 + text.length + 8 + length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, text.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
  let at = 20 + text.length;
  dv.setUint32(at, length, true); dv.setUint32(at + 4, 0x004e4942, true); at += 8;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** A file source of one file, with nothing beside it. */
export const fileOf = (name: string, bytes: Uint8Array): FileSource => ({ name, bytes, read: async () => null, list: async () => [] });
