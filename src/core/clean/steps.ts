// A model's clean-up, as Dark STL's Clean tab keeps it (a port of clean.py's
// list of operations): steps in order, each a JSON object `{op, ...}`, done
// again on the model as imported and posed whenever the list changes, so any
// step can be taken away. Faces are named by stable ids (their part and
// their index among that part's faces), so a step finds the same faces with
// other parts left out or in another pose. Paint, UVs, vertex colours and
// materials stay with the faces that remain; each face also keeps how its
// corners are turned against the face it came from, and faces a step adds
// name the face beside them, so paint can follow (clean/paint.ts).
//
// Operations (`op`):
// - `remove`: faces taken out (`faces`: ids by part, see `encodeIds`; or, with
//   no faces, found by its finder as it is done). `kind` says what they are:
//   hidden_parts, hidden_faces, sheets or selection.
// - `fill_holes`: openings up to `size_mm` across closed with a fan of triangles.
// - `dedupe`: the same triangle twice (either way round) kept once.
// - `weld`: vertices within `distance_mm` of each other merged.
// - `fix_normals`: faces turned the same way in each surface, outwards on a closed one.
// - `part`: faces (`faces`) made a part of their own: given the part `group`
//   (a number above the model's own parts, chosen when the step is made), and
//   its name `name`. Their ids stay, so later steps and paint find them; taken
//   away, they are in the parts they came from again. A made part left out
//   (its group in `partsOff`) is taken out right after the step that makes it.
// - `keep`: every face but those named (`faces`) taken out.
// - `rename`: the part `group` (the model's own or a made one) called `name`
//   from here on; `from` is what it was called, for the step's words. Nothing
//   else changes.
// - `merge`: the parts `groups` made one: every face of the others is put in
//   the first (it keeps its number and name, so it is listed where it was);
//   `names` are what they were called, for the step's words. Faces keep their
//   ids and nothing is welded or moved, so taken away, each face is in its
//   own part again. Parts are named by number, not by faces, and a merge
//   gathers whatever faces the parts hold when it is done. A part it names
//   that is not there (its `part` step taken away) is passed over, the next
//   one there gathering the rest; a part merged already stands for the part
//   it is in. A merged part is left out only when every part in it is in
//   `partsOff` (Scene's eye on it puts all of them in or takes all out), so
//   taking the merge away leaves each part out or in as it was (see
//   `partsPlan`).
// - `move`: the parts `groups` moved, turned or sized by `matrix` (3 × 4,
//   row-major, in the model's own units and frame: p' = M p + t); `how` says
//   which (move, turn, size, drop: to the bed), `names` and `by` are for the
//   step's words. Parts are named by number, as for a merge: it moves the
//   faces in them when it is done (none, when their `part` step is taken
//   away). A vertex a moved part shares with a part that stays is split in
//   two first, so the neighbour stays where it was. Faces keep their ids,
//   UVs, colours and materials; a matrix that mirrors turns the faces round
//   (as `fix_normals` does) so they still face out. A moved vertex keeps the
//   vertex it came from (`vsrc`), so the page can tell where it was.
// Dark STL's `transform` step is the Model tab's size and turn here.
//
// Millimetres are on the print. A step keeps `scale`, the print's
// millimetres per unit of the model when it was made, so it does the same
// whatever size the model is printed at later. Pure.

import { duplicateFaces, edgeComponents, orientationFlips, topologyOf, UnionFind } from './topology.ts';
import { findHiddenFaces, findHiddenParts, findHoles, findSheets, type Progress } from './finders.ts';
import { KdTree } from './spatial.ts';
import { ATTACH_PART } from '../pose/attach.ts';

export const OPS = ['remove', 'fill_holes', 'dedupe', 'weld', 'fix_normals', 'part', 'keep', 'rename', 'merge', 'move'] as const;
/** What a `move` step did, for its words: moved, turned, sized, or dropped to the bed. */
export const MOVE_HOWS = ['move', 'turn', 'size', 'drop'] as const;
export type MoveHow = (typeof MOVE_HOWS)[number];
export const REMOVE_KINDS = ['hidden_parts', 'hidden_faces', 'sheets', 'selection'] as const;
export type CleanOpName = (typeof OPS)[number];
export type RemoveKind = (typeof REMOVE_KINDS)[number];
export type SheetKind = 'open' | 'two-sided' | 'thin';

/** a face's stable id: part × 2³² + its index in the part */
export const PART_SHIFT = 2 ** 32;
/** faces a step adds get ids in the part ADDED_PART + a hash of the step */
export const ADDED_PART = 1 << 20;

export interface CleanOp {
  op: CleanOpName;
  kind?: RemoveKind;
  faces?: Record<string, number[]>;
  depth_mm?: number;
  thickness_mm?: number;
  parts?: number;
  regions?: number;
  sheet_kinds?: SheetKind[];
  size_mm?: number;
  distance_mm?: number;
  /** `part`: the part the faces are put in, and its name; `rename`: the part and its new name */
  group?: number;
  name?: string;
  /** `rename`: what the part was called */
  from?: string;
  /** `merge`: the parts made one (the first gathers the others), and what they were called */
  groups?: number[];
  names?: string[];
  /** `move`: the parts' new place, 3 × 4 row-major in the model's units (p' = M p + t), what it was, and in words */
  matrix?: number[];
  how?: MoveHow;
  by?: string;
  /** the print's millimetres per unit of the model when the step was made */
  scale?: number;
}

/** What the Clean tab keeps for a model: the parts left out and the steps. */
export interface CleanState {
  /** parts (face groups) switched off: the model's own, and parts made by a `part` step */
  partsOff: number[];
  steps: CleanOp[];
}

export const emptyClean = (): CleanState => ({ partsOff: [], steps: [] });

/** The six orders of a triangle's corners: corner k of a face is corner PERMS[p][k] of the face it came from. */
export const PERMS: [number, number, number][] = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [2, 1, 0], [1, 0, 2]];
/** The order `then` after `first`: corner k is corner first[then[k]]. */
export function composePerm(first: number, then: number): number {
  const a = PERMS[first], b = PERMS[then];
  const c = [a[b[0]], a[b[1]], a[b[2]]];
  return PERMS.findIndex((p) => p[0] === c[0] && p[1] === c[1] && p[2] === c[2]);
}
const FLIP = 3;

/** A model as the clean-up works on it. */
export interface CleanMesh {
  positions: Float32Array;
  triangles: Uint32Array;
  faceMaterial: Uint16Array;
  faceGroup: Uint32Array;
  /** 6 per face */
  uvs: Float32Array | null;
  /** 9 per face */
  vertexColours: Uint8Array | null;
  /** each face's stable id */
  ids: Float64Array;
  /** how each face's corners are ordered against the face it came from (an index into PERMS) */
  perm: Uint8Array;
  /** for a face a step added, the id of the face beside it; −1 for the others */
  donor: Float64Array;
  /** for each vertex, the vertex of the model as it came in (−1 for one a step added) */
  vsrc: Int32Array;
}

// ---------- stable face ids ----------

/** Each face's stable id: its part and its index among that part's faces. */
export function faceIds(faceGroup: ArrayLike<number>): Float64Array {
  const n = faceGroup.length;
  const out = new Float64Array(n);
  const count = new Map<number, number>();
  for (let f = 0; f < n; f++) {
    const g = faceGroup[f];
    const k = count.get(g) ?? 0;
    count.set(g, k + 1);
    out[f] = g * PART_SHIFT + k;
  }
  return out;
}

export const partOf = (id: number) => Math.floor(id / PART_SHIFT);
export const indexOf = (id: number) => id - Math.floor(id / PART_SHIFT) * PART_SHIFT;

/** Face ids as a step keeps them: by part, runs of indices as [start, count, start, count…]. */
export function encodeIds(ids: ArrayLike<number>): Record<string, number[]> {
  const sorted = [...new Set(Array.from(ids))].sort((a, b) => a - b);
  const out: Record<string, number[]> = {};
  let i = 0;
  while (i < sorted.length) {
    const p = partOf(sorted[i]);
    const runs: number[] = [];
    while (i < sorted.length && partOf(sorted[i]) === p) {
      const start = indexOf(sorted[i]);
      let count = 1;
      while (i + count < sorted.length && partOf(sorted[i + count]) === p && indexOf(sorted[i + count]) === start + count) count++;
      runs.push(start, count);
      i += count;
    }
    out[String(p)] = runs;
  }
  return out;
}

/** The face ids `encodeIds` wrote, sorted. */
export function decodeIds(data: Record<string, number[]> | null | undefined): Float64Array {
  const out: number[] = [];
  for (const [part, runs] of Object.entries(data ?? {})) {
    const p = Number(part);
    if (!Number.isInteger(p) || p < 0 || !Array.isArray(runs) || runs.length % 2) continue;
    for (let r = 0; r < runs.length; r += 2) {
      const start = Number(runs[r]), count = Number(runs[r + 1]);
      if (!(count > 0) || !(start >= 0)) continue;
      for (let k = 0; k < count; k++) out.push(p * PART_SHIFT + start + k);
    }
  }
  return Float64Array.from(new Set(out)).sort();
}

/** How many faces the ids name. */
export function idCount(data: Record<string, number[]> | null | undefined): number {
  let s = 0;
  for (const runs of Object.values(data ?? {})) for (let r = 1; r < runs.length; r += 2) s += Number(runs[r]) || 0;
  return s;
}

// ---------- the list ----------

/** Face ids as a step keeps them, checked: by part, an even number of whole numbers each. */
function facesOf(raw: unknown): Record<string, number[]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const faces: Record<string, number[]> = {};
  for (const [p, runs] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(runs) && runs.length % 2 === 0) faces[String(p)] = runs.map((x) => Math.trunc(Number(x)) || 0);
  }
  return faces;
}

/** The longest name a made part keeps. */
export const PART_NAME_MAX = 80;
/** A part's name as kept: one line, spaces single, at most PART_NAME_MAX long. */
export const cleanName = (raw: unknown) => (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, PART_NAME_MAX);
/** A part a step may name: the model's own or one made (not a part of a model attached to it). */
const partNumber = (raw: unknown) => { const g = Number(raw); return Number.isInteger(g) && g >= 0 && g < ATTACH_PART ? g : null; };

function num(value: unknown, fallback: number, lo: number, hi: number): number {
  const v = typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(v) ? Math.min(Math.max(v, lo), hi) : fallback;
}

/** A step as kept: only what it is known by, numbers in range. A broken one throws. */
export function checkOp(raw: unknown): CleanOp {
  const op = raw as Record<string, unknown>;
  if (!op || typeof op !== 'object' || !OPS.includes(op.op as CleanOpName)) throw new Error(`unknown clean-up step: ${JSON.stringify(raw)}`);
  const kind = op.op as CleanOpName;
  const out: CleanOp = { op: kind };
  if (kind === 'remove') {
    const k: RemoveKind = REMOVE_KINDS.includes(op.kind as RemoveKind) ? (op.kind as RemoveKind) : 'selection';
    out.kind = k;
    const faces = facesOf(op.faces);
    if (faces) out.faces = faces;
    else if (k === 'selection') throw new Error('a selection removed names its faces');
    if (op.depth_mm !== undefined && op.depth_mm !== null) out.depth_mm = num(op.depth_mm, 0, 0, 1000);
    if (op.thickness_mm !== undefined && op.thickness_mm !== null) out.thickness_mm = num(op.thickness_mm, 0, 0, 1000);
    if (op.parts !== undefined && op.parts !== null) out.parts = Math.trunc(num(op.parts, 0, 0, 1e9));
    if (op.regions !== undefined && op.regions !== null) out.regions = Math.trunc(num(op.regions, 0, 0, 1e9));
    if (Array.isArray(op.sheet_kinds)) out.sheet_kinds = op.sheet_kinds.filter((s): s is SheetKind => s === 'open' || s === 'two-sided' || s === 'thin');
  } else if (kind === 'part' || kind === 'keep') {
    const faces = facesOf(op.faces);
    if (!faces) throw new Error(`a ${kind === 'part' ? 'part made' : 'selection kept'} names its faces`);
    out.faces = faces;
    if (kind === 'part') {
      const group = Number(op.group);
      if (!Number.isInteger(group) || group < 0 || group >= ATTACH_PART) throw new Error(`a part made needs its part number: ${JSON.stringify(raw)}`);
      out.group = group;
      out.name = cleanName(op.name) || `Part ${group + 1}`;
    }
  } else if (kind === 'rename') {
    const group = partNumber(op.group);
    if (group === null) throw new Error(`a part renamed needs its part number: ${JSON.stringify(raw)}`);
    const name = cleanName(op.name);
    if (!name) throw new Error('a part renamed needs its new name');
    out.group = group;
    out.name = name;
    const from = cleanName(op.from);
    if (from) out.from = from;
  } else if (kind === 'merge') {
    const raws = Array.isArray(op.groups) ? op.groups : [];
    const groups: number[] = [];
    const names: string[] = [];
    raws.forEach((x, i) => {
      const g = partNumber(x);
      if (g === null || groups.includes(g)) return;
      groups.push(g);
      names.push(cleanName(Array.isArray(op.names) ? op.names[i] : '') || `Part ${g + 1}`);
    });
    if (groups.length < 2) throw new Error(`a merge names two parts or more: ${JSON.stringify(raw)}`);
    out.groups = groups;
    out.names = names;
  } else if (kind === 'move') {
    const groups: number[] = [];
    const names: string[] = [];
    (Array.isArray(op.groups) ? op.groups : []).forEach((x, i) => {
      const g = partNumber(x);
      if (g === null || groups.includes(g)) return;
      groups.push(g);
      names.push(cleanName(Array.isArray(op.names) ? op.names[i] : '') || `Part ${g + 1}`);
    });
    if (!groups.length) throw new Error(`a part moved names its parts: ${JSON.stringify(raw)}`);
    const m = Array.isArray(op.matrix) && op.matrix.length === 12 ? op.matrix.map((x) => (typeof x === 'number' || typeof x === 'string' ? Number(x) : NaN)) : null;
    if (!m || !m.every((x) => Number.isFinite(x) && Math.abs(x) < 1e12)) throw new Error(`a part moved says where to: ${JSON.stringify(raw)}`);
    if (!(Math.abs(det3(m)) > 1e-12)) throw new Error('a part cannot be sized to nothing');
    out.groups = groups;
    out.names = names;
    out.matrix = m;
    out.how = MOVE_HOWS.includes(op.how as MoveHow) ? (op.how as MoveHow) : 'move';
    const by = cleanName(op.by);
    if (by) out.by = by;
  } else if (kind === 'fill_holes') out.size_mm = num(op.size_mm, 5, 0.01, 10000);
  else if (kind === 'dedupe') out.distance_mm = num(op.distance_mm, 0.01, 0, 10);
  else if (kind === 'weld') out.distance_mm = num(op.distance_mm, 0.01, 0, 100);
  if (op.scale !== undefined && op.scale !== null) { const s = num(op.scale, 0, 0, 1e12); if (s > 0) out.scale = s; }
  return out;
}

/** JSON with its keys sorted, so the same step always reads the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(text: string): number {
  const b = new TextEncoder().encode(text);
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The part the faces a step adds are given ids in: the same whatever else is in the list. */
export const addedPart = (op: CleanOp) => ADDED_PART + (crc32(canonical(op)) % (1 << 19));

// ---------- parts made by a step ----------

/** A part a `part` step makes: its number, its name and the step's place in the list. */
export interface MadePart { group: number; name: string; step: number }

/** The parts the steps make, in order (a part made twice: its last step). */
export function madeParts(steps: readonly CleanOp[]): MadePart[] {
  const at = new Map<number, MadePart>();
  steps.forEach((op, step) => { if (op.op === 'part' && op.group !== undefined) at.set(op.group, { group: op.group, name: op.name ?? `Part ${op.group + 1}`, step }); });
  return [...at.values()];
}

/**
 * The number a new made part gets: one past every part of the model as it
 * came (its own, not those of models attached to it) and every part the
 * steps make, so it is the same whatever is left out or posed.
 */
export function nextPartGroup(faceGroup: ArrayLike<number>, steps: readonly CleanOp[]): number {
  let top = -1;
  for (let f = 0; f < faceGroup.length; f++) if (faceGroup[f] < ATTACH_PART && faceGroup[f] > top) top = faceGroup[f];
  for (const op of steps) if (op.op === 'part' && op.group !== undefined && op.group > top) top = op.group;
  return top + 1;
}

/** The parts' names with the made parts' added and the renames done (by part number, '' for one without a name); undefined when none has a name. */
export function partNames(names: readonly string[] | undefined, steps: readonly CleanOp[]): string[] | undefined {
  const named = steps.filter((op) => (op.op === 'part' || op.op === 'rename') && op.group !== undefined && op.name);
  if (!named.length) return names ? names.slice() : undefined;
  const out = names ? names.slice() : [];
  for (const op of named) {
    while (out.length < op.group!) out.push('');
    out[op.group!] = op.name!;
  }
  for (let i = 0; i < out.length; i++) if (typeof out[i] !== 'string') out[i] = '';
  return out;
}

/** What the merges in a list do: for each, the part gathering and those it takes in; and at the end, which part each part is in. */
export interface PartsPlan {
  /** by the merge step's place in the list: the part the others go into, and the parts that go (none when fewer than two of its parts are there) */
  merges: Map<number, { into: number; from: number[] }>;
  /** the part `g` is in at the end of the list (itself, unless merged into another) */
  into(g: number): number;
  /** the parts in each part others were merged into, itself first, in the order they went in */
  members: Map<number, number[]>;
}

/**
 * The merges of a list worked out. `known` says which parts the model has as
 * it came (its own and those of models attached); parts made by a `part`
 * step are there from that step on. A merge's parts are each taken as the
 * part they are in by then; those not there are passed over; the first left
 * gathers the others (a merge with fewer than two left does nothing).
 */
export function partsPlan(steps: readonly CleanOp[], known: (g: number) => boolean): PartsPlan {
  const parent = new Map<number, number>();
  const into = (g: number) => { let x = g; for (let guard = 0; parent.has(x) && guard < 1e6; guard++) x = parent.get(x)!; return x; };
  const made = new Set<number>();
  const merges = new Map<number, { into: number; from: number[] }>();
  steps.forEach((op, at) => {
    if (op.op === 'part' && op.group !== undefined) made.add(op.group);
    if (op.op !== 'merge') return;
    const there: number[] = [];
    for (const g of op.groups ?? []) {
      const r = into(g);
      if ((known(r) || made.has(r)) && !there.includes(r)) there.push(r);
    }
    if (there.length < 2) { merges.set(at, { into: there[0] ?? -1, from: [] }); return; }
    for (const r of there.slice(1)) parent.set(r, there[0]);
    merges.set(at, { into: there[0], from: there.slice(1) });
  });
  const members = new Map<number, number[]>();
  for (const g of parent.keys()) {
    const r = into(g);
    if (!members.has(r)) members.set(r, [r]);
    members.get(r)!.push(g);
  }
  return { merges, into, members };
}

/** The parts left out as the list has them: a part in `partsOff` is, unless it was merged with one that is not (a merged part is out only when every part in it is). */
export function partsLeftOut(partsOff: readonly number[], plan: PartsPlan): Set<number> {
  const off = new Set(partsOff);
  const out = new Set<number>();
  for (const g of off) {
    const r = plan.into(g);
    if ((plan.members.get(r) ?? [r]).every((x) => off.has(x))) out.add(g);
  }
  return out;
}

/** A short key naming the parts left out and the steps. */
export function cleanKey(state: CleanState): string {
  return crc32(canonical({ off: [...state.partsOff].sort((a, b) => a - b), steps: state.steps })).toString(16).padStart(8, '0');
}

// ---------- the model as the clean-up starts ----------

export interface CleanInput {
  positions: Float32Array;
  triangles: Uint32Array;
  faceMaterial: Uint16Array;
  faceGroup: Uint32Array;
  uvs: Float32Array | null;
  vertexColours: Uint8Array | null;
}

/** The model as it comes in, every face its own, its ids from its parts. */
export function cleanMeshOf(m: CleanInput): CleanMesh {
  const n = m.triangles.length / 3, nv = m.positions.length / 3;
  return {
    positions: m.positions, triangles: m.triangles, faceMaterial: m.faceMaterial, faceGroup: m.faceGroup, uvs: m.uvs, vertexColours: m.vertexColours,
    ids: faceIds(m.faceGroup), perm: new Uint8Array(n), donor: new Float64Array(n).fill(-1), vsrc: Int32Array.from({ length: nv }, (_, i) => i),
  };
}

/** The faces `keep` selects, their vertices compacted (in order). */
export function keepFaces(m: CleanMesh, keep: ArrayLike<number>): CleanMesh {
  const n = m.triangles.length / 3;
  let count = 0;
  for (let f = 0; f < n; f++) if (keep[f]) count++;
  if (count === n) return m;
  const map = new Int32Array(m.positions.length / 3).fill(-1);
  for (let f = 0; f < n; f++) if (keep[f]) for (let k = 0; k < 3; k++) map[m.triangles[f * 3 + k]] = 1;
  let nv = 0;
  for (let v = 0; v < map.length; v++) if (map[v] > 0) map[v] = nv++;
  const positions = new Float32Array(nv * 3), vsrc = new Int32Array(nv);
  for (let v = 0; v < map.length; v++) if (map[v] >= 0) { positions.set(m.positions.subarray(v * 3, v * 3 + 3), map[v] * 3); vsrc[map[v]] = m.vsrc[v]; }
  const triangles = new Uint32Array(count * 3), faceMaterial = new Uint16Array(count), faceGroup = new Uint32Array(count);
  const uvs = m.uvs ? new Float32Array(count * 6) : null, vertexColours = m.vertexColours ? new Uint8Array(count * 9) : null;
  const ids = new Float64Array(count), perm = new Uint8Array(count), donor = new Float64Array(count);
  let t = 0;
  for (let f = 0; f < n; f++) {
    if (!keep[f]) continue;
    for (let k = 0; k < 3; k++) triangles[t * 3 + k] = map[m.triangles[f * 3 + k]];
    faceMaterial[t] = m.faceMaterial[f]; faceGroup[t] = m.faceGroup[f];
    if (uvs) uvs.set(m.uvs!.subarray(f * 6, f * 6 + 6), t * 6);
    if (vertexColours) vertexColours.set(m.vertexColours!.subarray(f * 9, f * 9 + 9), t * 9);
    ids[t] = m.ids[f]; perm[t] = m.perm[f]; donor[t] = m.donor[f];
    t++;
  }
  return { positions, triangles, faceMaterial, faceGroup, uvs, vertexColours, ids, perm, donor, vsrc };
}

/** The faces of the parts not left out. */
export function withParts(m: CleanMesh, partsOff: number[]): CleanMesh {
  if (!partsOff.length) return m;
  const off = new Set(partsOff);
  return keepFaces(m, Uint8Array.from(m.faceGroup, (g) => (off.has(g) ? 0 : 1)));
}

// ---------- the repairs ----------

export interface Got { [k: string]: number }

/** The openings up to `size` across closed with a fan of triangles to their middle, each taking the material, part and texture coordinates of the faces round it; the faces added get ids in `part`. */
export function fillHoles(m: CleanMesh, size: number, part = ADDED_PART): { mesh: CleanMesh; got: Got } {
  const holes = findHoles(m, size);
  if (!holes.length) return { mesh: m, got: { holes: 0, faces_added: 0 } };
  const topo = topologyOf(m.positions, m.triangles);
  const T = m.triangles;
  const nv0 = m.positions.length / 3, nf0 = T.length / 3;
  const added = holes.reduce((s, h) => s + h.loop.length, 0);
  const positions = new Float32Array((nv0 + holes.length) * 3);
  positions.set(m.positions);
  const vsrc = new Int32Array(nv0 + holes.length).fill(-1);
  vsrc.set(m.vsrc);
  const nf = nf0 + added;
  const triangles = new Uint32Array(nf * 3); triangles.set(T);
  const faceMaterial = new Uint16Array(nf); faceMaterial.set(m.faceMaterial);
  const faceGroup = new Uint32Array(nf); faceGroup.set(m.faceGroup);
  const uvs = m.uvs ? new Float32Array(nf * 6) : null; if (uvs) uvs.set(m.uvs!);
  const vertexColours = m.vertexColours ? new Uint8Array(nf * 9) : null; if (vertexColours) vertexColours.set(m.vertexColours!);
  const ids = new Float64Array(nf); ids.set(m.ids);
  const perm = new Uint8Array(nf); perm.set(m.perm);
  const donor = new Float64Array(nf); donor.set(m.donor);
  let f = nf0, v = nv0, k = 0;
  for (const { loop } of holes) {
    let cx = 0, cy = 0, cz = 0, u0 = 0, u1 = 0;
    const c = [0, 0, 0];
    for (const h of loop) {
      const fi = (h / 3) | 0, ci = h % 3;
      const w = topo.faces[fi * 3 + ci] * 3;
      cx += topo.vertices[w]; cy += topo.vertices[w + 1]; cz += topo.vertices[w + 2];
      if (m.uvs) { u0 += m.uvs[fi * 6 + ci * 2]; u1 += m.uvs[fi * 6 + ci * 2 + 1]; }
      if (m.vertexColours) for (let d = 0; d < 3; d++) c[d] += m.vertexColours[fi * 9 + ci * 3 + d];
    }
    const L = loop.length;
    positions[v * 3] = cx / L; positions[v * 3 + 1] = cy / L; positions[v * 3 + 2] = cz / L;
    for (const h of loop) {
      // each opening edge runs a -> b in the face it belongs to
      const fi = (h / 3) | 0, ci = h % 3, cj = (ci + 1) % 3;
      const a = T[fi * 3 + ci], b = T[fi * 3 + cj];
      triangles[f * 3] = b; triangles[f * 3 + 1] = a; triangles[f * 3 + 2] = v;
      faceMaterial[f] = m.faceMaterial[fi]; faceGroup[f] = m.faceGroup[fi];
      if (uvs) {
        uvs[f * 6] = m.uvs![fi * 6 + cj * 2]; uvs[f * 6 + 1] = m.uvs![fi * 6 + cj * 2 + 1];
        uvs[f * 6 + 2] = m.uvs![fi * 6 + ci * 2]; uvs[f * 6 + 3] = m.uvs![fi * 6 + ci * 2 + 1];
        uvs[f * 6 + 4] = u0 / L; uvs[f * 6 + 5] = u1 / L;
      }
      if (vertexColours) for (let d = 0; d < 3; d++) {
        vertexColours[f * 9 + d] = m.vertexColours![fi * 9 + cj * 3 + d];
        vertexColours[f * 9 + 3 + d] = m.vertexColours![fi * 9 + ci * 3 + d];
        vertexColours[f * 9 + 6 + d] = Math.round(c[d] / L);
      }
      ids[f] = part * PART_SHIFT + k++;
      donor[f] = m.ids[fi];
      f++;
    }
    v++;
  }
  return { mesh: { positions, triangles, faceMaterial, faceGroup, uvs, vertexColours, ids, perm, donor, vsrc }, got: { holes: holes.length, faces_added: added } };
}

/** The same triangle twice (to `distance`: either way round) kept once, the first. */
export function dedupe(m: CleanMesh, distance: number): { mesh: CleanMesh; got: Got } {
  const P = m.positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
  const diag = P.length ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 0;
  const topo = topologyOf(P, m.triangles, Math.max(distance, diag * 1e-7, 1e-9));
  const dup = duplicateFaces(topo.faces);
  let removed = 0;
  for (const d of dup) removed += d;
  return { mesh: removed ? keepFaces(m, Uint8Array.from(dup, (d) => 1 - d)) : m, got: { faces_removed: removed } };
}

/** Vertices within `distance` of each other merged into one (the first of them); triangles that close up to a line dropped. */
export function weldVertices(m: CleanMesh, distance: number): { mesh: CleanMesh; got: Got } {
  const nv = m.positions.length / 3;
  if (nv < 2 || distance <= 0) return { mesh: m, got: { merged: 0, faces_removed: 0 } };
  const usedSet = new Uint8Array(nv);
  for (const v of m.triangles) usedSet[v] = 1;
  const used: number[] = [];
  for (let v = 0; v < nv; v++) if (usedSet[v]) used.push(v);
  const n = used.length;
  const pts = new Float64Array(n * 3);
  used.forEach((v, i) => { pts[i * 3] = m.positions[v * 3]; pts[i * 3 + 1] = m.positions[v * 3 + 1]; pts[i * 3 + 2] = m.positions[v * 3 + 2]; });
  const tree = new KdTree(pts, n);
  const uf = new UnionFind(n);
  let pairs = 0;
  for (let i = 0; i < n; i++) tree.within(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], distance, (j) => { if (j > i) { pairs++; uf.union(i, j); } });
  if (!pairs) return { mesh: m, got: { merged: 0, faces_removed: 0 } };
  const lab = uf.labels(n);
  let count = 0;
  for (const l of lab) count = Math.max(count, l + 1);
  const first = new Int32Array(count).fill(n);
  for (let i = 0; i < n; i++) first[lab[i]] = Math.min(first[lab[i]], i);
  const to = Int32Array.from({ length: nv }, (_, i) => i);
  used.forEach((v, i) => { to[v] = used[first[lab[i]]]; });
  const triangles = Uint32Array.from(m.triangles, (v) => to[v]);
  const nf = triangles.length / 3;
  const ok = new Uint8Array(nf);
  let dropped = 0;
  for (let f = 0; f < nf; f++) {
    const a = triangles[f * 3], b = triangles[f * 3 + 1], c = triangles[f * 3 + 2];
    ok[f] = a !== b && b !== c && a !== c ? 1 : 0;
    if (!ok[f]) dropped++;
  }
  const mesh = keepFaces({ ...m, triangles }, ok);
  return { mesh, got: { merged: n - count, faces_removed: dropped } };
}

/** Faces turned over where they face the other way from the surface round them (outwards on a closed surface). */
export function fixNormals(m: CleanMesh): { mesh: CleanMesh; got: Got } {
  const topo = topologyOf(m.positions, m.triangles);
  const flip = orientationFlips(topo.faces, topo.vertices, null);
  let count = 0;
  for (const x of flip) count += x;
  if (!count) return { mesh: m, got: { flipped: 0 } };
  const triangles = m.triangles.slice(), perm = m.perm.slice();
  const uvs = m.uvs ? m.uvs.slice() : null, vertexColours = m.vertexColours ? m.vertexColours.slice() : null;
  for (let f = 0; f < flip.length; f++) {
    if (!flip[f]) continue;
    // corners 0, 2, 1
    const t = triangles[f * 3 + 1]; triangles[f * 3 + 1] = triangles[f * 3 + 2]; triangles[f * 3 + 2] = t;
    if (uvs) for (let d = 0; d < 2; d++) { const x = uvs[f * 6 + 2 + d]; uvs[f * 6 + 2 + d] = uvs[f * 6 + 4 + d]; uvs[f * 6 + 4 + d] = x; }
    if (vertexColours) for (let d = 0; d < 3; d++) { const x = vertexColours[f * 9 + 3 + d]; vertexColours[f * 9 + 3 + d] = vertexColours[f * 9 + 6 + d]; vertexColours[f * 9 + 6 + d] = x; }
    perm[f] = composePerm(perm[f], FLIP);
  }
  return { mesh: { ...m, triangles, perm, uvs, vertexColours }, got: { flipped: count } };
}

// ---------- parts moved ----------

/** The matrix of a `move` that leaves everything where it is. */
export const IDENTITY_3x4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** The determinant of a 3 × 4 matrix's turn and size (its first three columns). */
export function det3(m: ArrayLike<number>): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/**
 * The faces of parts `groups` moved by `matrix` (3 × 4, row-major). Vertices
 * they share with faces that stay are split off first (a copy for the moved
 * faces, from the same vertex as it came in), so nothing else moves. A
 * matrix that mirrors turns the moved faces round, their UVs, colours and
 * corner order with them. `split`: how many vertices were split.
 */
export function moveParts(m: CleanMesh, groups: readonly number[], matrix: ArrayLike<number>): { mesh: CleanMesh; moved: number; split: number } {
  const want = new Set(groups);
  const nf = m.triangles.length / 3, nv = m.positions.length / 3, T = m.triangles;
  const moving = new Uint8Array(nf);
  let moved = 0;
  for (let f = 0; f < nf; f++) if (want.has(m.faceGroup[f])) { moving[f] = 1; moved++; }
  if (!moved) return { mesh: m, moved: 0, split: 0 };
  // 1: used by a moved face, 2: by one that stays
  const use = new Uint8Array(nv);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) use[T[f * 3 + k]] |= moving[f] ? 1 : 2;
  let split = 0;
  for (let v = 0; v < nv; v++) if (use[v] === 3) split++;
  const to = new Int32Array(nv).fill(-1);
  const positions = new Float32Array((nv + split) * 3);
  positions.set(m.positions);
  const vsrc = new Int32Array(nv + split);
  vsrc.set(m.vsrc);
  const M = matrix;
  let next = nv;
  for (let v = 0; v < nv; v++) {
    if (!(use[v] & 1)) continue;
    const w = use[v] === 3 ? next++ : v;
    to[v] = w;
    vsrc[w] = m.vsrc[v];
    const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
    positions[w * 3] = M[0] * x + M[1] * y + M[2] * z + M[3];
    positions[w * 3 + 1] = M[4] * x + M[5] * y + M[6] * z + M[7];
    positions[w * 3 + 2] = M[8] * x + M[9] * y + M[10] * z + M[11];
  }
  const triangles = T.slice();
  for (let f = 0; f < nf; f++) if (moving[f]) for (let k = 0; k < 3; k++) triangles[f * 3 + k] = to[T[f * 3 + k]];
  let mesh: CleanMesh = { ...m, positions, vsrc, triangles };
  if (det3(M) < 0) {
    // mirrored: the moved faces turned round (corners 0, 2, 1) so they still face out
    const perm = m.perm.slice(), uvs = m.uvs ? m.uvs.slice() : null, vertexColours = m.vertexColours ? m.vertexColours.slice() : null;
    for (let f = 0; f < nf; f++) {
      if (!moving[f]) continue;
      const t = triangles[f * 3 + 1]; triangles[f * 3 + 1] = triangles[f * 3 + 2]; triangles[f * 3 + 2] = t;
      if (uvs) for (let d = 0; d < 2; d++) { const x = uvs[f * 6 + 2 + d]; uvs[f * 6 + 2 + d] = uvs[f * 6 + 4 + d]; uvs[f * 6 + 4 + d] = x; }
      if (vertexColours) for (let d = 0; d < 3; d++) { const x = vertexColours[f * 9 + 3 + d]; vertexColours[f * 9 + 3 + d] = vertexColours[f * 9 + 6 + d]; vertexColours[f * 9 + 6 + d] = x; }
      perm[f] = composePerm(perm[f], FLIP);
    }
    mesh = { ...mesh, perm, uvs, vertexColours };
  }
  return { mesh, moved, split };
}

// ---------- doing the list ----------

/** The faces a `remove` step that names a finder finds now (indices into `m`). */
function found(m: CleanMesh, op: CleanOp, unitsPerMm: number): Int32Array {
  if (op.kind === 'hidden_parts') {
    const parts = findHiddenParts(m);
    return Int32Array.from(parts.flatMap((p) => Array.from(p)));
  }
  if (op.kind === 'hidden_faces') return findHiddenFaces(m, (op.depth_mm ?? 1) * unitsPerMm);
  if (op.kind === 'sheets') {
    const { regions } = findSheets(m, (op.thickness_mm ?? 0.5) * unitsPerMm, undefined, unitsPerMm, 0, 10_000);
    const kinds = new Set(op.sheet_kinds ?? ['open', 'two-sided', 'thin']);
    return Int32Array.from(regions.filter((r) => kinds.has(r.kind)).flatMap((r) => Array.from(r.faces)));
  }
  return new Int32Array(0);
}

const REMOVED: Record<RemoveKind, string> = {
  hidden_parts: 'Parts hidden inside others', hidden_faces: 'Faces hidden inside other parts',
  sheets: 'Thin sheets', selection: 'Faces selected on the model',
};
const g = (x: number) => String(Number(x.toPrecision(6)));

/** What a step is, in words. */
export function stepLabel(op: CleanOp): string {
  if (op.op === 'remove') {
    let label = REMOVED[op.kind ?? 'selection'];
    if (op.kind === 'hidden_faces' && op.depth_mm) label += `, deeper than ${g(op.depth_mm)} mm`;
    if (op.kind === 'sheets' && op.thickness_mm !== undefined) label += `, under ${g(op.thickness_mm)} mm`;
    return label;
  }
  if (op.op === 'part') return `Part made: ${op.name ?? `Part ${(op.group ?? 0) + 1}`}`;
  if (op.op === 'keep') return 'Only the selected faces kept';
  if (op.op === 'rename') return `Part renamed: ${op.from || `Part ${(op.group ?? 0) + 1}`} to ${op.name}`;
  if (op.op === 'merge') return `Parts merged: ${listed(op.names ?? (op.groups ?? []).map((g) => `Part ${g + 1}`))}`;
  if (op.op === 'move') {
    const names = op.names ?? (op.groups ?? []).map((g) => `Part ${g + 1}`);
    const what = { move: 'moved', turn: 'turned', size: 'sized', drop: 'dropped to the bed' }[op.how ?? 'move'];
    return `${names.length === 1 ? 'Part' : 'Parts'} ${what}: ${listed(names)}${op.by ? `, ${op.by}` : ''}`;
  }
  return {
    fill_holes: `Small holes filled (up to ${g(op.size_mm ?? 5)} mm across)`,
    dedupe: 'Duplicate two-sided sheets dropped (one side kept)',
    weld: `Vertices welded (within ${g(op.distance_mm ?? 0.01)} mm)`,
    fix_normals: 'Flipped faces turned the right way',
  }[op.op as Exclude<CleanOpName, 'remove' | 'part' | 'keep' | 'rename' | 'merge' | 'move'>];
}

/** Words joined as a list: "a", "a and b", "a, b and c". */
export const listed = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

/** A step's line: what it is and what it did. */
export interface StepRow { op: CleanOpName; label: string; text: string; [k: string]: number | string }

export interface CleanOptions {
  /** the print's millimetres per unit of the model, for steps that don't keep their own */
  scale?: number;
  progress?: Progress;
}

/**
 * The model with its parts left out and its steps done, in order, and a row
 * per step saying what it did.
 */
export function applyClean(input: CleanMesh, state: CleanState, options: CleanOptions = {}): { mesh: CleanMesh; rows: StepRow[] } {
  const steps = state.steps;
  // the parts the model has as it came, the merges worked out, and so the parts left out
  const known = new Set<number>();
  if (steps.some((op) => op.op === 'merge')) for (const g of input.faceGroup) known.add(g);
  const plan = partsPlan(steps, (g) => known.has(g));
  const off = partsLeftOut(state.partsOff, plan);
  let m = withParts(input, [...off]);
  const rows: StepRow[] = [];
  const count = (group: number) => { let c = 0; for (const x of m.faceGroup) if (x === group) c++; return c; };
  steps.forEach((op, at) => {
    options.progress?.(at / Math.max(steps.length, 1), stepLabel(op));
    const unitsPerMm = 1 / Math.max(op.scale ?? options.scale ?? 1, 1e-12);
    const row: StepRow = { op: op.op, label: stepLabel(op), text: '' };
    if (op.op === 'remove') {
      const hit = new Uint8Array(m.ids.length);
      let wanted: number;
      if (op.faces) {
        const want = new Set(decodeIds(op.faces));
        for (let f = 0; f < hit.length; f++) if (want.has(m.ids[f])) hit[f] = 1;
        wanted = idCount(op.faces);
      } else {
        for (const f of found(m, op, unitsPerMm)) hit[f] = 1;
        wanted = 0;
        for (const x of hit) wanted += x;
      }
      let removed = 0;
      for (const x of hit) removed += x;
      let pieces = 0;
      if (removed && (op.kind === 'hidden_parts' || op.kind === 'sheets')) {
        const lab = edgeComponents(topologyOf(m.positions, m.triangles).faces, hit);
        const seen = new Set<number>();
        for (let f = 0; f < hit.length; f++) if (hit[f]) seen.add(lab[f]);
        pieces = seen.size;
      }
      m = keepFaces(m, Uint8Array.from(hit, (x) => 1 - x));
      row.faces_removed = removed;
      row.wanted = wanted;
      const what = op.kind === 'hidden_parts' ? 'part' : op.kind === 'sheets' ? 'sheet' : null;
      row.text = !removed ? (wanted ? 'nothing to remove now (its parts may be switched off)' : 'nothing found to remove')
        : what ? `removed ${n(pieces, what)}, ${n(removed, 'face')}` : `removed ${n(removed, 'face')}`;
    } else if (op.op === 'part') {
      // the faces named put in the part, the rest as they were; the part taken out at once when it is left out
      const want = new Set(decodeIds(op.faces));
      const group = op.group ?? 0;
      const faceGroup = m.faceGroup.slice();
      let made = 0;
      for (let f = 0; f < faceGroup.length; f++) if (want.has(m.ids[f])) { faceGroup[f] = group; made++; }
      m = { ...m, faceGroup };
      const out = made > 0 && off.has(group);
      if (out) m = keepFaces(m, Uint8Array.from(faceGroup, (g) => (g === group ? 0 : 1)));
      row.faces_made = made;
      row.wanted = idCount(op.faces);
      row.text = !made ? 'none of its faces are here now (their parts may be left out)' : `${n(made, 'face')}${out ? ', left out in Scene' : ''}`;
    } else if (op.op === 'rename') {
      // only the name changes (partNames)
      const c = count(op.group ?? -1);
      row.faces = c;
      row.text = c ? n(c, 'face') : 'none of its faces are here now (it may be left out)';
    } else if (op.op === 'merge') {
      // the faces of the parts that go put in the part gathering them; nothing else changes
      const { into, from } = plan.merges.get(at) ?? { into: -1, from: [] };
      const going = new Set(from);
      let moved = 0;
      if (going.size) {
        const faceGroup = m.faceGroup.slice();
        for (let f = 0; f < faceGroup.length; f++) if (going.has(faceGroup[f])) { faceGroup[f] = into; moved++; }
        m = { ...m, faceGroup };
      }
      const c = going.size ? count(into) : 0;
      row.faces_moved = moved;
      row.faces = c;
      row.text = !going.size ? 'nothing to merge now (fewer than two of its parts are here)'
        : `${n(going.size + 1, 'part')} made one, ${c ? n(c, 'face') : off.has(into) ? 'left out in Scene' : 'no faces left'}`;
    } else if (op.op === 'move') {
      // the faces of the parts named moved, a vertex they share with a part that stays split off first
      const r = moveParts(m, op.groups ?? [], op.matrix ?? IDENTITY_3x4);
      m = r.mesh;
      row.faces_moved = r.moved;
      row.split = r.split;
      row.text = !r.moved ? `none of ${(op.groups?.length ?? 0) > 1 ? 'their' : 'its'} faces are here now (left out, or the part taken away)`
        : `${n(r.moved, 'face')}${r.split ? `, ${n(r.split, 'vertex', 'vertices')} shared with other parts split off` : ''}`;
    } else if (op.op === 'keep') {
      const want = new Set(decodeIds(op.faces));
      const keep = Uint8Array.from(m.ids, (id) => (want.has(id) ? 1 : 0));
      let kept = 0;
      for (const x of keep) kept += x;
      const removed = keep.length - kept;
      m = keepFaces(m, keep);
      row.faces_removed = removed;
      row.wanted = idCount(op.faces);
      row.text = removed ? `removed ${n(removed, 'face')}, kept ${n(kept, 'face')}` : 'nothing else to remove';
    } else if (op.op === 'fill_holes') {
      const r = fillHoles(m, (op.size_mm ?? 5) * unitsPerMm, addedPart(op));
      m = r.mesh;
      Object.assign(row, r.got);
      row.text = r.got.holes ? `filled ${n(r.got.holes, 'hole')}, ${n(r.got.faces_added, 'face')} added` : 'no holes that small';
    } else if (op.op === 'dedupe') {
      const r = dedupe(m, (op.distance_mm ?? 0.01) * unitsPerMm);
      m = r.mesh;
      Object.assign(row, r.got);
      row.text = r.got.faces_removed ? `dropped ${n(r.got.faces_removed, 'face')}` : 'no faces twice';
    } else if (op.op === 'weld') {
      const r = weldVertices(m, (op.distance_mm ?? 0.01) * unitsPerMm);
      m = r.mesh;
      Object.assign(row, r.got);
      row.text = r.got.merged ? `merged ${n(r.got.merged, 'vertex', 'vertices')}` + (r.got.faces_removed ? `, ${n(r.got.faces_removed, 'face')} closed up and dropped` : '') : 'no vertices that close';
    } else if (op.op === 'fix_normals') {
      const r = fixNormals(m);
      m = r.mesh;
      Object.assign(row, r.got);
      row.text = r.got.flipped ? `turned ${n(r.got.flipped, 'face')}` : 'every face already faced the right way';
    }
    rows.push(row);
  });
  // vertices nothing uses any more dropped
  const used = new Uint8Array(m.positions.length / 3);
  for (const v of m.triangles) used[v] = 1;
  if (used.some((u) => !u)) m = compactVertices(m, used);
  options.progress?.(1, 'Cleaned');
  return { mesh: m, rows };
}

function compactVertices(m: CleanMesh, used: Uint8Array): CleanMesh {
  const map = new Int32Array(used.length).fill(-1);
  let nv = 0;
  for (let v = 0; v < used.length; v++) if (used[v]) map[v] = nv++;
  const positions = new Float32Array(nv * 3), vsrc = new Int32Array(nv);
  for (let v = 0; v < used.length; v++) if (map[v] >= 0) { positions.set(m.positions.subarray(v * 3, v * 3 + 3), map[v] * 3); vsrc[map[v]] = m.vsrc[v]; }
  return { ...m, positions, vsrc, triangles: Uint32Array.from(m.triangles, (v) => map[v]) };
}
