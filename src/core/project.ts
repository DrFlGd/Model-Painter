// A Model Workshop project (.mpaint): everything about the work open in the
// app, so it can be closed and opened again as it was. It is a zip of plain
// parts:
//
//   project.json        what the page keeps (see `ProjectFile`), with a version
//   thumbnail.png       the view when it was saved
//   original/…          the model as it was imported, and its paint (posed,
//                       attached to and cleaned, when it was: then also
//   original/source/…   the model as imported, with its skeleton, and the
//                       models attached to it, so the pose, the attachments
//                       and the clean-up can be changed again, and
//   original/faces/…    its faces' stable ids, for paint to follow them)
//   finished/…          the watertight model made from it, and its paint (when made)
//   pieces/<n>/…        the pieces it was cut into (when cut)
//   textures/<n>-name   each texture file as it came, once however many models use it
//   images/<name>.rgba  pictures the page keeps (the picture stamp as chosen)
//   <model>/stamps-*    the paint under the stamps not yet baked (version 2)
//   <model>/relief-before/…  the model before its first relief step, so Back
//                       to it still works (when relief was made on it)
//   <model>/inlays/<n>/… the inlays its raised and sunk colours made
//   variants/<n>-name   the variants kept (variants.ts): each a set of the
//                       files above as they were, listed in project.json
//                       under `variants`; a file the same as one of the
//                       project's own is not written again, the list points
//                       at that one, and a file two variants share is
//                       written once. An app from before variants reads the
//                       project as ever and leaves these alone.
//
// A model is its arrays as they are in memory, little-endian, one file each
// (positions.f32, triangles.u32, uvs.f32, colours.u8, materials.u16,
// groups.u32), so reading one back is a copy, not a parse. Its paint is a
// byte per triangle (paint.u8) and the slicer codes of the triangles painted
// in part (codes.bin, below): a model painted from its textures has millions
// of those, so they are packed four bits a digit and written a piece at a
// time, never as one string. Stamps not yet baked (stamps.ts) are listed with
// their model in project.json, and the paint under them kept beside its paint
// (stamps-faces.u32, stamps-paint.u8, stamps-codes.bin). Version 1 files, from
// before stamps were kept, open as they did. Pure.

import { TEXTURE_ROLES, type ImportedModel, type ListedTexture, type ModelMaterial, type MapRef, type MaterialMaps, type TextureRef } from './model.ts';
import type { FinishedModel } from './finish-map.ts';
import type { CutFace, Joint, JointReport, PieceInfo } from './cut.ts';
import type { RGB } from './colour.ts';
import { localsOf, type Animation, type Rig } from './pose/rig.ts';
import { checkPlace, type Attachment } from './pose/attach.ts';
import type { SourceState } from './working.ts';
import { checkOp, emptyClean } from './clean/steps.ts';
import type { PaintFaces, PaintStash } from './clean/paint.ts';
import { checkSavedList, type SavedPose } from './pose/saved.ts';
import { ZipWriter } from './zip-write.ts';
import { unzip } from './zip-read.ts';
import type { FaceState } from './paint-model.ts';
import type { StampRecord } from './stamps.ts';
import { checkNumbers, samePieces, type ProjectVariant, type ProjectVariants, type VariantNumbers } from './variants.ts';

export const PROJECT_FORMAT = 'model-painter-project';
/** this format's version: a file of a later one is refused rather than half read */
export const PROJECT_VERSION = 2;
export const PROJECT_EXTENSION = '.mpaint';

export type Use = 'texture' | 'colour' | 'vertex' | 'none';

/** Paint on a model: each triangle's colour, and the slicer code (state = colour + 1) of those painted in part. */
export interface ProjectPaint { faceMaterial: Uint8Array; codes: Map<number, string> }

/** The original model or the watertight one, with everything the app keeps of it. */
export interface ProjectModel {
  /** the model; its mesh's positions are its vertices before `turn` and `scale` (as they came, for the original) */
  model: ImportedModel;
  /** 3 × 3, row-major: the quarter turns made */
  turn: number[];
  /** millimetres per unit of the file */
  scale: number;
  /** what each material is painted from */
  use: Use[];
  paint: ProjectPaint | null;
  palette: RGB[];
  /** the filaments' names, as typed under Filaments ('' for the colour in words); absent in older files */
  names?: string[];
  /** shown in its textures or its paint */
  look: 'original' | 'painted';
  /** stamps placed and not yet baked, bottom first, and the paint under them (version 2) */
  stamps?: ProjectStamps;
  /** what it was made from, when it was posed, attached to or cleaned (absent in older files) */
  source?: ProjectSource;
  /** relief made on it (the Detail step), when it was (absent in older files) */
  relief?: ProjectRelief;
}

/** The relief steps made on a model: their names, oldest first, the model before the first, and the inlays the last made. */
export interface ProjectRelief {
  steps: string[];
  /** which of the steps (by place in `steps`) are repairs made on the Repair tab, not remesh steps (absent in older files: none) */
  repairs?: number[];
  /** which of the steps are cuts made on Cut (absent in older files: none); a cut is listed among the repairs too */
  cuts?: number[];
  before?: ProjectModel;
  inlays?: ProjectInlay[];
}
export interface ProjectInlay { colour: number; volume: number; mesh: { positions: Float32Array; triangles: Uint32Array } }

/** The model as imported and what the Pose and Clean tabs did to it, so they can be changed again. */
export interface ProjectSource {
  /** the model as imported (its vertices as they came), with its skeleton */
  base: ImportedModel;
  state: SourceState;
  /** the model's faces: their stable ids, corner orders and neighbours (for faces a step added) */
  faces: PaintFaces;
  /** each vertex's vertex in the model as imported and attached to */
  vsrc: Int32Array;
  /** paint of faces taken out, kept for when they come back */
  stash: PaintStash;
  /** poses saved for its skeleton */
  poses?: SavedPose[];
}

/** Stamps kept as records over a model's paint: the records as JSON, and each covered triangle's paint under them. */
export interface ProjectStamps { records: StampRecord[]; under: Map<number, FaceState> }

/** One piece of the model as cut. */
export interface ProjectPiece {
  name: string;
  kind: 'piece' | 'dowel';
  model: FinishedModel;
  faces: CutFace[];
  axis?: [number, number, number];
  volume: number;
}

export interface ProjectCutPlane {
  normal: [number, number, number];
  point: [number, number, number];
  joint: Joint;
  /** across X, Y or Z, or a free cut (absent in older files: told from its normal) */
  dir?: 'x' | 'y' | 'z' | 'free';
  /** a free cut's angles round X, Y and Z, degrees (cut-parts.ts) */
  turn?: [number, number, number];
  /** its plane hidden in the view */
  hidden?: boolean;
}

/** The Cut tab: its planes, and the pieces when it was cut. */
export interface ProjectCut {
  cuts: ProjectCutPlane[];
  selected: number;
  showing: 'model' | 'pieces' | 'painted';
  result: {
    pieces: ProjectPiece[];
    notes: string[];
    joints: JointReport[];
    volume: number;
    /** the planes and joints it was cut with, as the tab compares them */
    request: string;
    painted: boolean;
    watertight: boolean;
    /** cut from the model before a change to its shape, or to its paint */
    stale: { shape: boolean; paint: boolean };
  } | null;
}

/** An RGBA picture. */
export interface ProjectImage { width: number; height: number; data: Uint8Array | Uint8ClampedArray }

export interface Project {
  version: number;
  name: string;
  /** when it was saved, ms since 1970 */
  saved: number;
  /** the app that saved it */
  app: string;
  original: ProjectModel;
  finished: ProjectModel | null;
  shown: 'original' | 'finished';
  cut: ProjectCut | null;
  /** the rest of what the page keeps, as JSON: the tool settings, the texture plan, what finishing did, the stamp… */
  page: Record<string, unknown>;
  images: Record<string, ProjectImage>;
  /** a PNG */
  thumbnail: Uint8Array | null;
  /** named states of the work kept with it (variants.ts); absent in older files */
  variants?: ProjectVariants;
}

// ---------- project.json ----------

interface ArrayNames { uvs: boolean; colours: boolean }
interface TextureEntry { name: string; path: string; file: string | null }
type MapEntry = Omit<MapRef, 'texture'> & { texture: TextureEntry; scale?: number; midLevel?: number; depth?: number; strength?: number };
interface MaterialEntry { name: string; colour?: RGB; tint?: RGB; note?: string; texture?: TextureEntry; maps?: Partial<Record<keyof MaterialMaps, MapEntry>> }
/** a model's parts' names and its listed textures (absent in older files, and for a model without them) */
interface ExtrasEntry { groupNames?: string[]; textures?: { role: ListedTexture['role']; texture: TextureEntry }[]; pieces?: PieceInfo[] }
interface ModelEntry extends ExtrasEntry {
  name: string; format: string; units: ImportedModel['units']; notes: string[];
  materials: MaterialEntry[];
  triangles: number; vertices: number; arrays: ArrayNames;
  turn: number[]; scale: number; use: Use[]; palette: RGB[]; names?: string[]; look: ProjectModel['look'];
  paint: boolean;
  /** the stamps' records; the paint under them is in stamps-*.  */
  stamps?: { records: StampRecord[]; under: number };
  source?: SourceEntry;
  relief?: { steps: string[]; repairs?: number[]; cuts?: number[]; before?: ModelEntry; inlays?: { colour: number; volume: number; triangles: number; vertices: number }[] };
}
interface ImportedEntry extends ExtrasEntry {
  name: string; format: string; units: ImportedModel['units']; notes: string[];
  materials: MaterialEntry[];
  triangles: number; vertices: number; arrays: ArrayNames;
  rig?: RigEntry;
}
type ChannelOf = Animation['channels'][number];
interface RigEntry {
  names: string[]; parents: number[]; weights: boolean;
  animations: { name: string; duration: number; fps: number; channels: { bone: number; path: ChannelOf['path']; interpolation: ChannelOf['interpolation']; keys: number; values: number }[] }[];
}
interface SourceEntry {
  base: ImportedEntry;
  pose: SourceState['pose'];
  clean: SourceState['clean'];
  attachments: { id: string; label: string; slot: number; place: Attachment['place']; fit: number; model: ImportedEntry }[];
  faces: number; vertices: number; donor: boolean; stash: number;
  poses?: SavedPose[];
}
interface PieceEntry { name: string; kind: ProjectPiece['kind']; faces: CutFace[]; axis?: [number, number, number]; volume: number; nearest: number; triangles: number; vertices: number; arrays: ArrayNames; paint: boolean }

/** What project.json holds. */
export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: number;
  app: string;
  name: string;
  saved: number;
  shown: Project['shown'];
  models: { original: ModelEntry; finished: ModelEntry | null };
  cut: (Omit<ProjectCut, 'result'> & { result: (Omit<NonNullable<ProjectCut['result']>, 'pieces'> & { pieces: PieceEntry[] }) | null }) | null;
  images: Record<string, { width: number; height: number }>;
  page: Record<string, unknown>;
  /** the variants kept, each file by where it is in the zip (absent in older files, and with none kept) */
  variants?: VariantsEntry;
}
interface VariantsEntry {
  current: string | null;
  changed?: boolean;
  list: { id: string; name: string; kept: number; numbers: VariantNumbers; files: Record<string, string> }[];
}

// ---------- typed arrays ----------

const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const CHUNK = 1 << 20;

/** A typed array's bytes, a megabyte at a time. */
function* bytesOf(a: ArrayBufferView): Generator<Uint8Array> {
  if (!LITTLE) throw new Error('projects are written little-endian, and this machine is not');
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (let i = 0; i < b.length; i += CHUNK) yield b.subarray(i, Math.min(b.length, i + CHUNK));
}

type ArrayKind = Float64Array | Float32Array | Int32Array | Uint32Array | Uint16Array | Uint8Array;
function arrayFrom<T extends ArrayKind>(bytes: Uint8Array | undefined, Ctor: { new (b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number }, length: number, what: string): T {
  if (!bytes) throw new Error(`the project has no ${what}`);
  const size = Ctor.BYTES_PER_ELEMENT;
  if (bytes.length !== length * size) throw new Error(`the project's ${what} is ${bytes.length} bytes, not ${length * size}`);
  // a copy of its own, aligned, so it does not keep the whole file alive
  const own = bytes.slice();
  return new Ctor(own.buffer, 0, length);
}

// ---------- paint codes ----------

const MAGIC = 0x3143504d; // 'MPC1'
const HEX = '0123456789ABCDEF';
/** a byte of text → the digit it is (0–15), or −1 when it is not an upper-case hex digit */
const NIBBLE = (() => { const t = new Int8Array(256).fill(-1); for (let i = 0; i < 16; i++) t[HEX.charCodeAt(i)] = i; return t; })();
const HEXC = Uint8Array.from(HEX, (c) => c.charCodeAt(0));

/** A growing buffer handed out in pieces. */
class Sink {
  buf = new Uint8Array(1 << 16);
  n = 0;
  /** Makes room for `k` more bytes: the bytes so far when they must go out first. */
  room(k: number): Uint8Array | null {
    if (this.n + k <= this.buf.length) return null;
    const out = this.buf.slice(0, this.n);
    if (k > this.buf.length) this.buf = new Uint8Array(k);
    this.n = 0;
    return out;
  }
  varint(v: number) { while (v >= 0x80) { this.buf[this.n++] = (v & 0x7f) | 0x80; v = Math.floor(v / 128); } this.buf[this.n++] = v; }
}

/**
 * The codes of the triangles painted in part, packed: 'MPC1', how many (u32),
 * then for each, by triangle: the triangle (varint, after the last one), the
 * code's length × 2 (varint) and its digits, two to a byte, the first in the
 * high half. A code that is not upper-case hex (no slicer writes one, but a
 * file could hold one) has its length × 2 + 1, then its UTF-8 length
 * (varint) and bytes. Made a piece at a time.
 */
export function* encodeCodes(codes: Map<number, string>): Generator<Uint8Array> {
  const faces = Int32Array.from(codes.keys()).sort();
  const head = new Uint8Array(8);
  const dv = new DataView(head.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, faces.length, true);
  yield head;
  const s = new Sink();
  const text = new TextEncoder();
  let scratch = new Uint8Array(1024);
  let last = -1;
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i], code = codes.get(f)!;
    if (scratch.length < code.length * 3) scratch = new Uint8Array(code.length * 6);
    const written = text.encodeInto(code, scratch).written;
    let hex = written === code.length;
    for (let k = 0; k < written && hex; k++) hex = NIBBLE[scratch[k]] >= 0;
    const full = s.room(20 + (hex ? (written + 1) >> 1 : written));
    if (full?.length) yield full;
    s.varint(f - last - 1);
    last = f;
    if (hex) {
      s.varint(code.length * 2);
      const buf = s.buf;
      let at = s.n;
      const even = written & ~1;
      for (let k = 0; k < even; k += 2) buf[at++] = (NIBBLE[scratch[k]] << 4) | NIBBLE[scratch[k + 1]];
      if (written & 1) buf[at++] = NIBBLE[scratch[written - 1]] << 4;
      s.n = at;
    } else {
      s.varint(code.length * 2 + 1);
      s.varint(written);
      s.buf.set(scratch.subarray(0, written), s.n);
      s.n += written;
    }
  }
  if (s.n) yield s.buf.slice(0, s.n);
}

/** The codes `encodeCodes` packed. */
export function decodeCodes(bytes: Uint8Array): Map<number, string> {
  const out = new Map<number, string>();
  if (bytes.length < 8) throw new Error('the paint codes are cut short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('the paint codes are not in a form this app reads');
  const count = dv.getUint32(4, true);
  let p = 8;
  const varint = () => {
    let v = 0, mul = 1, b: number;
    do {
      if (p >= bytes.length) throw new Error('the paint codes are cut short');
      b = bytes[p++];
      v += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return v;
  };
  const utf8 = new TextDecoder();
  // the digits of many codes are written out together and made text at once, each code a slice of that
  let chars = new Uint8Array(1 << 16);
  let used = 0;
  const batch: number[] = []; // face, start, end, …
  const flush = () => {
    if (!batch.length) return;
    const all = utf8.decode(chars.subarray(0, used));
    for (let k = 0; k < batch.length; k += 3) out.set(batch[k], all.slice(batch[k + 1], batch[k + 2]));
    batch.length = 0;
    used = 0;
  };
  let face = -1;
  for (let i = 0; i < count; i++) {
    face += varint() + 1;
    const len2 = varint();
    const len = Math.floor(len2 / 2);
    if (len2 % 2) {
      const n = varint();
      if (p + n > bytes.length) throw new Error('the paint codes are cut short');
      flush();
      out.set(face, utf8.decode(bytes.subarray(p, p + n)));
      p += n;
      continue;
    }
    const body = (len + 1) >> 1;
    if (p + body > bytes.length) throw new Error('the paint codes are cut short');
    if (used + len > chars.length) { flush(); if (len > chars.length) chars = new Uint8Array(len); }
    for (let k = 0; k < len; k++) {
      const b = bytes[p + (k >> 1)];
      chars[used + k] = HEXC[k & 1 ? b & 15 : b >> 4];
    }
    batch.push(face, used, used + len);
    used += len;
    p += body;
  }
  flush();
  return out;
}

// ---------- writing ----------

const enc = new TextEncoder();
const STORED = /\.(png|jpe?g|webp|gif)$/i;
const MAP_KINDS = ['normal', 'height', 'detailNormal'] as const;

/** A name safe as a file name in the zip. */
const plainName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 80) || 'file';

/** Where a project's files go: a zip, or a list of them (`projectFiles`). */
interface FileSink { add(name: string, pieces: Iterable<Uint8Array | string> | AsyncIterable<Uint8Array | string>, store?: boolean): Promise<void> }

/** The project as zip pieces, to save or join (with its variants, when it has any). */
export async function writeProject(p: Project): Promise<Uint8Array[]> {
  const zip = new ZipWriter();
  // with variants, each file's pieces are held (most are views of the arrays, not copies) to find the variants' files among them
  const own = p.variants?.list.length ? new Map<string, Uint8Array[]>() : null;
  const sink: FileSink = !own ? zip : {
    async add(name, pieces, store) {
      const list: Uint8Array[] = [];
      for await (const x of pieces) list.push(typeof x === 'string' ? enc.encode(x) : x);
      own.set(name, list);
      await zip.add(name, list, store);
    },
  };
  const head = await writeFiles(p, sink);
  if (own && p.variants) head.variants = await addVariants(p.variants, zip, own);
  await zip.add('project.json', [enc.encode(JSON.stringify(head))]);
  return zip.finish();
}

/**
 * The project as its files (path → bytes, copies of their own), as a variant
 * keeps it: what `writeProject` zips, without the variants.
 */
export async function projectFiles(p: Project): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  const sink: FileSink = {
    async add(name, pieces) {
      const list: Uint8Array[] = [];
      let n = 0;
      for await (const x of pieces) { const b = typeof x === 'string' ? enc.encode(x) : x; list.push(b); n += b.length; }
      const out = new Uint8Array(n);
      let at = 0;
      for (const b of list) { out.set(b, at); at += b.length; }
      files.set(name, out);
    },
  };
  const head = await writeFiles({ ...p, variants: undefined }, sink);
  files.set('project.json', enc.encode(JSON.stringify(head)));
  return files;
}

/**
 * The variants' files into the zip: each distinct buffer once, and not at
 * all when one of the project's own files (`own`, by name) has its bytes.
 */
async function addVariants(v: ProjectVariants, zip: ZipWriter, own: Map<string, Uint8Array[]>): Promise<VariantsEntry> {
  const byLength = new Map<number, string[]>();
  for (const [name, pieces] of own) {
    const n = pieces.reduce((s, b) => s + b.length, 0);
    const list = byLength.get(n);
    if (list) list.push(name); else byLength.set(n, [name]);
  }
  const placed = new Map<Uint8Array, string>();
  let count = 0;
  const list: VariantsEntry['list'] = [];
  for (const variant of v.list) {
    const files: Record<string, string> = {};
    for (const [path, bytes] of variant.files) {
      let at = placed.get(bytes);
      if (!at) {
        at = byLength.get(bytes.length)?.find((name) => samePieces(bytes, own.get(name)!));
        if (!at) {
          at = `variants/${count++}-${plainName(path.replace(/\//g, '-'))}`;
          await zip.add(at, [bytes], STORED.test(path));
        }
        placed.set(bytes, at);
      }
      files[path] = at;
    }
    list.push({ id: variant.id, name: variant.name, kept: variant.kept, numbers: variant.numbers, files });
  }
  return { current: v.current, ...(v.changed ? { changed: true } : {}), list };
}

/** Every file of the project but project.json into `zip`; what project.json says of them. */
async function writeFiles(p: Project, zip: FileSink): Promise<ProjectFile> {
  const textures = new Map<Uint8Array, string>();
  let textureCount = 0;

  async function addArrays(prefix: string, mesh: { positions: Float32Array; triangles: Uint32Array }, rest: { uvs: Float32Array | null; vertexColours: Uint8Array | null; faceMaterial: Uint16Array; faceGroup: Uint32Array }): Promise<ArrayNames> {
    await zip.add(`${prefix}/positions.f32`, bytesOf(mesh.positions));
    await zip.add(`${prefix}/triangles.u32`, bytesOf(mesh.triangles));
    await zip.add(`${prefix}/materials.u16`, bytesOf(rest.faceMaterial));
    await zip.add(`${prefix}/groups.u32`, bytesOf(rest.faceGroup));
    if (rest.uvs) await zip.add(`${prefix}/uvs.f32`, bytesOf(rest.uvs));
    if (rest.vertexColours) await zip.add(`${prefix}/colours.u8`, bytesOf(rest.vertexColours));
    return { uvs: !!rest.uvs, colours: !!rest.vertexColours };
  }
  async function addPaint(prefix: string, faceMaterial: Uint8Array, codes: Map<number, string>) {
    await zip.add(`${prefix}/paint.u8`, bytesOf(faceMaterial));
    await zip.add(`${prefix}/codes.bin`, encodeCodes(codes));
  }
  async function addMaterial(m: ModelMaterial): Promise<MaterialEntry> {
    const e: MaterialEntry = { name: m.name };
    if (m.colour) e.colour = [...m.colour] as RGB;
    if (m.tint) e.tint = [...m.tint] as RGB;
    if (m.note) e.note = m.note;
    if (m.texture) e.texture = await addTexture(m.texture);
    if (m.maps) {
      e.maps = {};
      for (const k of MAP_KINDS) { const r = m.maps[k]; if (r) e.maps[k] = { ...r, texture: await addTexture(r.texture) }; }
    }
    return e;
  }
  async function addTexture(t: TextureRef): Promise<TextureEntry> {
    let file: string | null = null;
    const b = t.bytes;
    if (b) {
      file = textures.get(b) ?? null;
      if (!file) {
        file = `textures/${textureCount++}-${plainName(t.name.split(/[\\/]/).pop() ?? 'texture')}`;
        textures.set(b, file);
        await zip.add(file, [b], STORED.test(file));
      }
    }
    return { name: t.name, path: t.path, file };
  }
  async function addExtras(m: ImportedModel): Promise<ExtrasEntry> {
    const e: ExtrasEntry = {};
    if (m.groupNames?.some((n) => n)) e.groupNames = m.groupNames.map(String);
    if (m.pieces?.length) e.pieces = m.pieces.map((p) => ({ name: p.name, kind: p.kind, faces: p.faces, ...(p.axis ? { axis: p.axis } : {}) }));
    if (m.textures?.length) {
      e.textures = [];
      for (const t of m.textures) e.textures.push({ role: t.role, texture: await addTexture(t.texture) });
    }
    return e;
  }
  async function addModel(prefix: string, pm: ProjectModel): Promise<ModelEntry> {
    const m = pm.model;
    const n = m.mesh.triangles.length / 3;
    if (pm.paint && pm.paint.faceMaterial.length !== n) throw new Error(`the paint has ${pm.paint.faceMaterial.length} triangles, the model ${n}`);
    const arrays = await addArrays(prefix, m.mesh, m);
    if (pm.paint) await addPaint(prefix, pm.paint.faceMaterial, pm.paint.codes);
    let stamps: ModelEntry['stamps'];
    if (pm.stamps && (pm.stamps.records.length || pm.stamps.under.size)) {
      const faces = Uint32Array.from([...pm.stamps.under.keys()].filter((f) => f >= 0 && f < n)).sort();
      const paint = Uint8Array.from(faces, (f) => pm.stamps!.under.get(f)!.m);
      const codes = new Map<number, string>();
      for (const f of faces) { const c = pm.stamps.under.get(f)!.code; if (c) codes.set(f, c); }
      await zip.add(`${prefix}/stamps-faces.u32`, bytesOf(faces));
      await zip.add(`${prefix}/stamps-paint.u8`, bytesOf(paint));
      await zip.add(`${prefix}/stamps-codes.bin`, encodeCodes(codes));
      stamps = { records: pm.stamps.records, under: faces.length };
    }
    const materials: MaterialEntry[] = [];
    for (const mat of m.materials) materials.push(await addMaterial(mat));
    return {
      name: m.name, format: m.format, units: m.units, notes: m.notes, materials, ...(await addExtras(m)),
      triangles: n, vertices: m.mesh.positions.length / 3, arrays,
      turn: pm.turn.slice(), scale: pm.scale, use: pm.use.slice(), palette: pm.palette.map((c) => [...c] as RGB), ...(pm.names?.some((n) => n) ? { names: pm.names.slice() } : {}), look: pm.look,
      paint: !!pm.paint,
      ...(stamps ? { stamps } : {}),
      ...(pm.source ? { source: await addSource(prefix, pm.source, n, m.mesh.positions.length / 3) } : {}),
      ...(pm.relief?.steps.length ? { relief: await addRelief(prefix, pm.relief) } : {}),
    };
  }
  async function addRelief(prefix: string, r: ProjectRelief): Promise<NonNullable<ModelEntry['relief']>> {
    const out: NonNullable<ModelEntry['relief']> = { steps: r.steps.map(String) };
    if (r.repairs?.length) out.repairs = r.repairs.slice();
    if (r.cuts?.length) out.cuts = r.cuts.slice();
    if (r.before) out.before = await addModel(`${prefix}/relief-before`, r.before);
    if (r.inlays?.length) {
      out.inlays = [];
      for (const [i, inlay] of r.inlays.entries()) {
        await zip.add(`${prefix}/inlays/${i}/positions.f32`, bytesOf(inlay.mesh.positions));
        await zip.add(`${prefix}/inlays/${i}/triangles.u32`, bytesOf(inlay.mesh.triangles));
        out.inlays.push({ colour: inlay.colour, volume: inlay.volume, triangles: inlay.mesh.triangles.length / 3, vertices: inlay.mesh.positions.length / 3 });
      }
    }
    return out;
  }
  /** A model as imported, with its skeleton. */
  async function addImported(prefix: string, m: ImportedModel): Promise<ImportedEntry> {
    const arrays = await addArrays(prefix, m.mesh, m);
    const materials: MaterialEntry[] = [];
    for (const mat of m.materials) materials.push(await addMaterial(mat));
    const e: ImportedEntry = { name: m.name, format: m.format, units: m.units, notes: m.notes, materials, ...(await addExtras(m)), triangles: m.mesh.triangles.length / 3, vertices: m.mesh.positions.length / 3, arrays };
    if (m.rig) e.rig = await addRig(`${prefix}/rig`, m.rig);
    return e;
  }
  async function addRig(prefix: string, r: Rig): Promise<RigEntry> {
    await zip.add(`${prefix}/bind.f64`, bytesOf(r.bindWorld));
    await zip.add(`${prefix}/rest.f64`, bytesOf(r.rest));
    await zip.add(`${prefix}/frame.f64`, bytesOf(r.frame));
    if (r.joints && r.weights) {
      await zip.add(`${prefix}/joints.i32`, bytesOf(r.joints));
      await zip.add(`${prefix}/weights.f32`, bytesOf(r.weights));
    }
    const animations: RigEntry['animations'] = [];
    for (const [i, a] of r.animations.entries()) {
      await zip.add(`${prefix}/animation-${i}.f32`, (function* () { for (const c of a.channels) { yield* bytesOf(c.times); yield* bytesOf(c.values); } })());
      animations.push({ name: a.name, duration: a.duration, fps: a.fps, channels: a.channels.map((c) => ({ bone: c.bone, path: c.path, interpolation: c.interpolation, keys: c.times.length, values: c.values.length })) });
    }
    return { names: r.names.slice(), parents: Array.from(r.parents), weights: !!(r.joints && r.weights), animations };
  }
  async function addSource(prefix: string, src: ProjectSource, triangles: number, vertices: number): Promise<SourceEntry> {
    if (src.faces.ids.length !== triangles || src.vsrc.length !== vertices) throw new Error('the model\'s face ids don\'t match it');
    const base = await addImported(`${prefix}/source`, src.base);
    const attachments: SourceEntry['attachments'] = [];
    for (const [i, a] of src.state.attachments.entries()) {
      attachments.push({ id: a.id, label: a.label, slot: a.slot, place: a.place, fit: a.fit, model: await addImported(`${prefix}/source/attached-${i}`, a.model) });
    }
    await zip.add(`${prefix}/faces/ids.f64`, bytesOf(src.faces.ids));
    await zip.add(`${prefix}/faces/perm.u8`, bytesOf(src.faces.perm));
    if (src.faces.donor) await zip.add(`${prefix}/faces/donor.f64`, bytesOf(src.faces.donor));
    await zip.add(`${prefix}/faces/vsrc.i32`, bytesOf(src.vsrc));
    const kept = [...src.stash.entries()];
    if (kept.length) {
      await zip.add(`${prefix}/faces/stash-ids.f64`, bytesOf(Float64Array.from(kept, ([id]) => id)));
      await zip.add(`${prefix}/faces/stash-paint.u8`, bytesOf(Uint8Array.from(kept, ([, k]) => k.colour)));
      await zip.add(`${prefix}/faces/stash-perm.u8`, bytesOf(Uint8Array.from(kept, ([, k]) => k.perm)));
      const codes = new Map<number, string>();
      kept.forEach(([, k], i) => { if (k.code) codes.set(i, k.code); });
      await zip.add(`${prefix}/faces/stash-codes.bin`, encodeCodes(codes));
    }
    return {
      base, pose: src.state.pose, clean: src.state.clean, attachments,
      faces: triangles, vertices, donor: !!src.faces.donor, stash: kept.length,
      ...(src.poses?.length ? { poses: src.poses } : {}),
    };
  }

  const original = await addModel('original', p.original);
  const finished = p.finished ? await addModel('finished', p.finished) : null;
  let cut: ProjectFile['cut'] = null;
  if (p.cut) {
    const { result, ...rest } = p.cut;
    cut = { ...rest, result: null };
    if (result) {
      const pieces: PieceEntry[] = [];
      for (const [i, piece] of result.pieces.entries()) {
        const m = piece.model;
        const arrays = await addArrays(`pieces/${i}`, m.mesh, m);
        if (m.paint) await addPaint(`pieces/${i}`, m.paint.colour, m.paint.codes);
        pieces.push({
          name: piece.name, kind: piece.kind, faces: piece.faces, axis: piece.axis, volume: piece.volume, nearest: m.nearest,
          triangles: m.mesh.triangles.length / 3, vertices: m.mesh.positions.length / 3, arrays, paint: !!m.paint,
        });
      }
      const { pieces: _pieces, ...info } = result;
      cut.result = { ...info, pieces };
    }
  }
  const images: ProjectFile['images'] = {};
  for (const [name, img] of Object.entries(p.images)) {
    const file = plainName(name);
    images[file] = { width: img.width, height: img.height };
    await zip.add(`images/${file}.rgba`, bytesOf(img.data));
  }
  if (p.thumbnail) await zip.add('thumbnail.png', [p.thumbnail], true);
  return {
    format: PROJECT_FORMAT, version: PROJECT_VERSION, app: p.app, name: p.name, saved: p.saved, shown: p.finished ? p.shown : 'original',
    models: { original, finished }, cut, images, page: p.page,
  };
}

// ---------- reading ----------

/** Whether a file is a project, by its name. */
export function isProjectName(name: string): boolean {
  return name.toLowerCase().endsWith(PROJECT_EXTENSION);
}

/** A project from its file, with the variants kept in it. */
export async function readProject(data: Uint8Array | ArrayBuffer): Promise<Project> {
  let files: Map<string, Uint8Array>;
  try { files = await unzip(data); } catch { throw new Error('it is not a Model Workshop project (not a zip)'); }
  const p = projectFromFiles(files);
  const variants = variantsOf(files);
  if (variants) p.variants = variants;
  return p;
}

/**
 * The variants a project's files list, each with its files (null when there
 * are none). One whose files are missing is left out; a list that can't be
 * read is no list: the project itself still opens.
 */
export function variantsOf(files: Map<string, Uint8Array>): ProjectVariants | null {
  try {
    const json = files.get('project.json');
    if (!json) return null;
    const head = JSON.parse(new TextDecoder().decode(json)) as ProjectFile;
    const v = head.variants;
    if (!v || typeof v !== 'object' || !Array.isArray(v.list)) return null;
    const list: ProjectVariant[] = [];
    for (const e of v.list) {
      if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.files || typeof e.files !== 'object') continue;
      const mine = new Map<string, Uint8Array>();
      let whole = true;
      for (const [path, at] of Object.entries(e.files)) {
        const bytes = typeof at === 'string' ? files.get(at) : undefined;
        if (!bytes) { whole = false; break; }
        mine.set(path, bytes);
      }
      if (!whole || !mine.has('project.json')) continue;
      list.push({ id: e.id, name: typeof e.name === 'string' && e.name ? e.name : 'Variant', kept: typeof e.kept === 'number' ? e.kept : 0, numbers: checkNumbers(e.numbers), files: mine });
    }
    if (!list.length) return null;
    const current = typeof v.current === 'string' && list.some((x) => x.id === v.current) ? v.current : null;
    return { current, ...(v.changed === true ? { changed: true } : {}), list };
  } catch { return null; }
}

/** A project from its files (path → bytes): a project file unzipped, or a variant's files. Its variants are not read. */
export function projectFromFiles(files: Map<string, Uint8Array>): Project {
  const json = files.get('project.json');
  if (!json) throw new Error('it is not a Model Workshop project (no project.json in it)');
  let head: ProjectFile;
  try { head = JSON.parse(new TextDecoder().decode(json)) as ProjectFile; } catch { throw new Error('its project.json can\'t be read'); }
  if (head.format !== PROJECT_FORMAT) throw new Error('it is not a Model Workshop project');
  if (!(head.version >= 1)) throw new Error('its version is missing');
  if (head.version > PROJECT_VERSION) throw new Error(`it was saved by a newer Model Workshop (project version ${head.version}; this one reads up to ${PROJECT_VERSION})`);

  const read = (path: string) => files.get(path);
  function arrays(prefix: string, e: { triangles: number; vertices: number; arrays: ArrayNames }) {
    const n = e.triangles;
    return {
      mesh: { positions: arrayFrom(read(`${prefix}/positions.f32`), Float32Array, e.vertices * 3, `${prefix} positions`), triangles: arrayFrom(read(`${prefix}/triangles.u32`), Uint32Array, n * 3, `${prefix} triangles`) },
      faceMaterial: arrayFrom(read(`${prefix}/materials.u16`), Uint16Array, n, `${prefix} materials`),
      faceGroup: arrayFrom(read(`${prefix}/groups.u32`), Uint32Array, n, `${prefix} parts`),
      uvs: e.arrays.uvs ? arrayFrom(read(`${prefix}/uvs.f32`), Float32Array, n * 6, `${prefix} UVs`) : null,
      vertexColours: e.arrays.colours ? arrayFrom(read(`${prefix}/colours.u8`), Uint8Array, n * 9, `${prefix} vertex colours`) : null,
    };
  }
  function paint(prefix: string, n: number): ProjectPaint {
    const codes = read(`${prefix}/codes.bin`);
    if (!codes) throw new Error(`the project has no ${prefix} paint codes`);
    return { faceMaterial: arrayFrom(read(`${prefix}/paint.u8`), Uint8Array, n, `${prefix} paint`), codes: decodeCodes(codes) };
  }
  const textures = new Map<string, Uint8Array>();
  function material(e: MaterialEntry): ModelMaterial {
    const m: ModelMaterial = { name: e.name };
    if (e.colour) m.colour = e.colour;
    if (e.tint) m.tint = e.tint;
    if (e.note) m.note = e.note;
    if (e.texture) m.texture = textureRef(e.texture);
    if (e.maps && typeof e.maps === 'object') {
      const maps: MaterialMaps = {};
      for (const k of MAP_KINDS) {
        const r = e.maps[k];
        if (!r?.texture) continue;
        const t = textureRef(r.texture);
        if (t.bytes) maps[k] = { ...r, texture: t };
      }
      if (Object.keys(maps).length) m.maps = maps;
    }
    return m;
  }
  function textureRef(t: TextureEntry): TextureRef {
    let bytes: Uint8Array | null = null;
    if (t.file) {
      bytes = textures.get(t.file) ?? read(t.file) ?? null;
      if (bytes) textures.set(t.file, bytes);
    }
    return { name: t.name, path: t.path, bytes };
  }
  function extras(e: ExtrasEntry): Pick<ImportedModel, 'groupNames' | 'textures' | 'pieces'> {
    const out: Pick<ImportedModel, 'groupNames' | 'textures' | 'pieces'> = {};
    if (Array.isArray(e.groupNames)) out.groupNames = e.groupNames.map((n) => (typeof n === 'string' ? n : ''));
    if (Array.isArray(e.pieces)) out.pieces = e.pieces.filter((p) => p && typeof p.name === 'string').map((p) => ({
      name: p.name, kind: p.kind === 'dowel' ? 'dowel' : 'piece', faces: Array.isArray(p.faces) ? p.faces : [], ...(Array.isArray(p.axis) && p.axis.length === 3 ? { axis: p.axis } : {}),
    }));
    if (Array.isArray(e.textures)) {
      const listed: ListedTexture[] = [];
      for (const t of e.textures) {
        if (!t?.texture || !TEXTURE_ROLES.includes(t.role)) continue;
        const texture = textureRef(t.texture);
        if (texture.bytes) listed.push({ texture, role: t.role });
      }
      if (listed.length) out.textures = listed;
    }
    return out;
  }
  function model(prefix: string, e: ModelEntry): ProjectModel {
    const a = arrays(prefix, e);
    const imported: ImportedModel = {
      name: e.name, format: e.format, units: e.units, notes: e.notes ?? [], materials: e.materials.map(material),
      mesh: a.mesh, uvs: a.uvs, vertexColours: a.vertexColours, faceMaterial: a.faceMaterial, faceGroup: a.faceGroup, ...extras(e),
    };
    const out: ProjectModel = { model: imported, turn: e.turn, scale: e.scale, use: e.use, palette: e.palette, ...(Array.isArray(e.names) ? { names: e.names.map(String) } : {}), look: e.look, paint: e.paint ? paint(prefix, e.triangles) : null, ...(e.stamps ? { stamps: stampsOf(prefix, e.stamps) } : {}) };
    if (e.source) out.source = source(prefix, e.source);
    if (e.relief && Array.isArray(e.relief.steps) && e.relief.steps.length) out.relief = relief(prefix, e.relief);
    return out;
  }
  function relief(prefix: string, e: NonNullable<ModelEntry['relief']>): ProjectRelief {
    const out: ProjectRelief = { steps: e.steps.map(String) };
    if (Array.isArray(e.cuts)) {
      const at = e.cuts.filter((i) => Number.isInteger(i) && i >= 0 && i < out.steps.length);
      if (at.length) out.cuts = at;
    }
    if (Array.isArray(e.repairs)) {
      const at = e.repairs.filter((i) => Number.isInteger(i) && i >= 0 && i < out.steps.length);
      if (at.length) out.repairs = at;
    }
    if (e.before) out.before = model(`${prefix}/relief-before`, e.before);
    if (Array.isArray(e.inlays)) {
      out.inlays = e.inlays.map((p, i) => ({
        colour: Number(p.colour) || 0, volume: Number(p.volume) || 0,
        mesh: {
          positions: arrayFrom(read(`${prefix}/inlays/${i}/positions.f32`), Float32Array, p.vertices * 3, `inlay ${i + 1}`),
          triangles: arrayFrom(read(`${prefix}/inlays/${i}/triangles.u32`), Uint32Array, p.triangles * 3, `inlay ${i + 1}`),
        },
      }));
    }
    return out;
  }
  function stampsOf(prefix: string, s: NonNullable<ModelEntry['stamps']>): ProjectStamps {
    const faces = arrayFrom(read(`${prefix}/stamps-faces.u32`), Uint32Array, s.under, `${prefix} stamps`);
    const paint = arrayFrom(read(`${prefix}/stamps-paint.u8`), Uint8Array, s.under, `${prefix} stamps paint`);
    const codesBytes = read(`${prefix}/stamps-codes.bin`);
    const codes = codesBytes ? decodeCodes(codesBytes) : new Map<number, string>();
    const under = new Map<number, FaceState>();
    faces.forEach((f, i) => under.set(f, { m: paint[i], code: codes.get(f) }));
    return { records: Array.isArray(s.records) ? s.records : [], under };
  }
  function importedModel(prefix: string, e: ImportedEntry): ImportedModel {
    const a = arrays(prefix, e);
    const m: ImportedModel = {
      name: e.name, format: e.format, units: e.units, notes: e.notes ?? [], materials: e.materials.map(material),
      mesh: a.mesh, uvs: a.uvs, vertexColours: a.vertexColours, faceMaterial: a.faceMaterial, faceGroup: a.faceGroup, ...extras(e),
    };
    if (e.rig) m.rig = rig(`${prefix}/rig`, e.rig, e.vertices);
    return m;
  }
  function rig(prefix: string, e: RigEntry, vertices: number): Rig {
    const n = e.names.length;
    const parents = Int32Array.from(e.parents);
    const bindWorld = arrayFrom(read(`${prefix}/bind.f64`), Float64Array, n * 16, 'bind pose');
    const animations: Animation[] = e.animations.map((a, i) => {
      const total = a.channels.reduce((s, c) => s + c.keys + c.values, 0);
      const all = arrayFrom(read(`${prefix}/animation-${i}.f32`), Float32Array, total, `animation ${a.name}`);
      let at = 0;
      const channels = a.channels.map((c) => {
        const times = all.slice(at, at + c.keys); at += c.keys;
        const values = all.slice(at, at + c.values); at += c.values;
        return { bone: c.bone, path: c.path, interpolation: c.interpolation, times, values };
      });
      return { name: a.name, duration: a.duration, fps: a.fps, channels };
    });
    return {
      names: e.names.map(String), parents, bindWorld, bindLocal: localsOf(bindWorld, parents),
      rest: arrayFrom(read(`${prefix}/rest.f64`), Float64Array, n * 10, 'rest pose'),
      frame: arrayFrom(read(`${prefix}/frame.f64`), Float64Array, n * 16, 'bone frames'),
      animations,
      joints: e.weights ? arrayFrom(read(`${prefix}/joints.i32`), Int32Array, vertices * 4, 'bone weights') : null,
      weights: e.weights ? arrayFrom(read(`${prefix}/weights.f32`), Float32Array, vertices * 4, 'bone weights') : null,
    };
  }
  function source(prefix: string, e: SourceEntry): ProjectSource {
    const base = importedModel(`${prefix}/source`, e.base);
    const attachments: Attachment[] = (e.attachments ?? []).map((a, i) => ({
      id: String(a.id), label: String(a.label), slot: Number(a.slot) || 0, place: checkPlace(a.place), fit: Number(a.fit) || 1,
      model: importedModel(`${prefix}/source/attached-${i}`, a.model),
    }));
    const clean = { partsOff: (e.clean?.partsOff ?? []).map(Number), steps: (e.clean?.steps ?? []).map(checkOp) };
    const pose = { animation: e.pose?.animation ?? null, bones: e.pose?.bones ?? {} };
    const stash: PaintStash = new Map();
    if (e.stash) {
      const ids = arrayFrom(read(`${prefix}/faces/stash-ids.f64`), Float64Array, e.stash, 'paint of faces taken out');
      const colour = arrayFrom(read(`${prefix}/faces/stash-paint.u8`), Uint8Array, e.stash, 'paint of faces taken out');
      const perm = arrayFrom(read(`${prefix}/faces/stash-perm.u8`), Uint8Array, e.stash, 'paint of faces taken out');
      const codesFile = read(`${prefix}/faces/stash-codes.bin`);
      const codes = codesFile ? decodeCodes(codesFile) : new Map<number, string>();
      ids.forEach((id, i) => stash.set(id, { colour: colour[i], perm: perm[i], ...(codes.has(i) ? { code: codes.get(i) } : {}) }));
    }
    return {
      base, state: { pose, clean: clean.steps.length || clean.partsOff.length ? clean : emptyClean(), attachments },
      faces: {
        ids: arrayFrom(read(`${prefix}/faces/ids.f64`), Float64Array, e.faces, 'face ids'),
        perm: arrayFrom(read(`${prefix}/faces/perm.u8`), Uint8Array, e.faces, 'face ids'),
        ...(e.donor ? { donor: arrayFrom(read(`${prefix}/faces/donor.f64`), Float64Array, e.faces, 'face ids') } : {}),
      },
      vsrc: arrayFrom(read(`${prefix}/faces/vsrc.i32`), Int32Array, e.vertices, 'vertex sources'),
      stash,
      ...(e.poses ? { poses: checkSavedList(e.poses) } : {}),
    };
  }

  const original = model('original', head.models.original);
  const finished = head.models.finished ? model('finished', head.models.finished) : null;
  let cut: ProjectCut | null = null;
  if (head.cut) {
    const { result, ...rest } = head.cut;
    cut = { ...rest, result: null };
    if (result) {
      const pieces = result.pieces.map((e, i): ProjectPiece => {
        const a = arrays(`pieces/${i}`, e);
        const p = e.paint ? paint(`pieces/${i}`, e.triangles) : null;
        return {
          name: e.name, kind: e.kind, faces: e.faces, axis: e.axis, volume: e.volume,
          model: { ...a, paint: p ? { colour: p.faceMaterial, codes: p.codes } : null, nearest: e.nearest ?? 0 },
        };
      });
      cut.result = { ...result, pieces };
    }
  }
  const images: Project['images'] = {};
  for (const [name, img] of Object.entries(head.images ?? {})) {
    const data = read(`images/${name}.rgba`);
    if (data && data.length === img.width * img.height * 4) images[name] = { width: img.width, height: img.height, data: data.slice() };
  }
  return {
    version: head.version, name: head.name, saved: head.saved, app: head.app,
    original, finished, shown: finished ? head.shown : 'original', cut, page: head.page ?? {}, images,
    thumbnail: read('thumbnail.png') ?? null,
  };
}
