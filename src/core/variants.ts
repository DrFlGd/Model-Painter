// Variants: named states of the same work kept side by side in one project
// ("full detail", "simplified to 200,000 triangles", "hollowed, cut in two"),
// to switch between and to compare before choosing which to print. A variant
// is the work as a project file holds it (the files `projectFiles` makes:
// project.json, the models' arrays, the paint, a small picture), kept as
// bytes rather than as a model in memory, with the numbers the comparison
// needs worked out when it was kept, so the list and the table never build
// its model.
//
// Variants of one work share most of their bytes (the model as imported, its
// textures, the parts no step touched), so the bytes are pooled: a file the
// same as one already kept is the same buffer, held once (`BlobPool`). A
// project file writes each distinct buffer once, and none at all for a file
// the same as one of the project's own (project.ts). Pure.

/** What the comparison shows of a variant (and of the work as it is now). */
export interface VariantNumbers {
  triangles: number;
  /** width × depth × height, mm, as it stands on the plate */
  size: [number, number, number];
  /** its parts (those left out not counted) */
  parts: number;
  /** the pieces it was cut into (0: not cut) */
  pieces: number;
  /** its open edges and edges where more than two triangles meet, or null when not known */
  closed: { open: number; overused: number } | null;
  /** the last Thin walls check on it as it was, or null when not run */
  walls: { red: number; amber: number; nozzle: number } | null;
  /** the area that leans out past the printer's overhang limit and needs support, mm², with that limit (degrees) */
  overhang: { area: number; limit: number } | null;
  /** the solid's volume, mm³ (null when it isn't closed, so it has none) */
  volume: number | null;
  /** the edited model (made watertight on Repair) is the one shown */
  edited: boolean;
}

/** A variant: its name, when it was kept, its numbers and its files. */
export interface ProjectVariant {
  id: string;
  name: string;
  /** when it was kept (or last replaced), ms since 1970 */
  kept: number;
  numbers: VariantNumbers;
  /** the project's files as it was (path → bytes), pooled */
  files: Map<string, Uint8Array>;
}

/** The variants a project keeps, and which of them the work open is (null: none, or it was changed since). */
export interface ProjectVariants {
  current: string | null;
  /** the work saved has changes since the current variant was kept or opened */
  changed?: boolean;
  list: ProjectVariant[];
}

// ---------- bytes ----------

/** Whether two buffers hold the same bytes (a word at a time where both are aligned). */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const n = a.length;
  let i = 0;
  if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const words = n >> 2;
    const wa = new Uint32Array(a.buffer, a.byteOffset, words), wb = new Uint32Array(b.buffer, b.byteOffset, words);
    for (let k = 0; k < words; k++) if (wa[k] !== wb[k]) return false;
    i = words << 2;
  }
  for (; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether `bytes` are the bytes of `pieces` one after the other. */
export function samePieces(bytes: Uint8Array, pieces: readonly Uint8Array[]): boolean {
  let at = 0;
  for (const p of pieces) {
    if (at + p.length > bytes.length) return false;
    if (!sameBytes(bytes.subarray(at, at + p.length), p)) return false;
    at += p.length;
  }
  return at === bytes.length;
}

/**
 * Buffers held once: `intern` hands back the buffer already kept with the
 * same bytes, or keeps this one. Looked up by length first, so a buffer is
 * only compared with those as long as it.
 */
export class BlobPool {
  private byLength = new Map<number, Uint8Array[]>();

  intern(bytes: Uint8Array): Uint8Array {
    const same = this.byLength.get(bytes.length);
    const found = same?.find((b) => sameBytes(b, bytes));
    if (found) return found;
    if (same) same.push(bytes); else this.byLength.set(bytes.length, [bytes]);
    return bytes;
  }

  /** Lets go of every buffer not in `keep` (after a variant is taken away or replaced). */
  retain(keep: Set<Uint8Array>): void {
    for (const [n, list] of this.byLength) {
      const left = list.filter((b) => keep.has(b));
      if (left.length) this.byLength.set(n, left); else this.byLength.delete(n);
    }
  }

  /** The bytes held. */
  get size(): number {
    let n = 0;
    for (const list of this.byLength.values()) for (const b of list) n += b.length;
    return n;
  }
}

/** The bytes the variants hold between them, each buffer counted once. */
export function variantBytes(list: readonly { files: Map<string, Uint8Array> }[]): number {
  const seen = new Set<Uint8Array>();
  let n = 0;
  for (const v of list) for (const b of v.files.values()) if (!seen.has(b)) { seen.add(b); n += b.length; }
  return n;
}

// ---------- names ----------

const MAX_NAME = 60;

/** A name as typed, made fit to keep: one line, trimmed, not too long ('' when nothing is left). */
export function cleanName(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
}

/** `name`, or with " (2)", " (3)"… after it when another variant has it already. */
export function uniqueName(name: string, taken: readonly string[]): string {
  const have = new Set(taken.map((t) => t.toLowerCase()));
  if (!have.has(name.toLowerCase())) return name;
  for (let k = 2; ; k++) {
    const next = `${name} (${k})`;
    if (!have.has(next.toLowerCase())) return next;
  }
}

/**
 * A name for the work about to be kept: from the last step made on it
 * ("Simplified to 200,000 triangles"), "As opened" for a first variant of
 * work nothing was done to, else "Variant 2", and so on.
 */
export function defaultName(taken: readonly string[], lastStep: string): string {
  const step = cleanName(lastStep);
  if (step) return uniqueName(step, taken);
  if (!taken.length) return 'As opened';
  let k = taken.length + 1;
  while (taken.some((t) => t.toLowerCase() === `variant ${k}`)) k++;
  return `Variant ${k}`;
}

// ---------- reading what a project kept ----------

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Numbers read from a file: whatever is missing or wrong is unknown, never a crash. */
export function checkNumbers(x: unknown): VariantNumbers {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const size = Array.isArray(o.size) && o.size.length === 3 ? (o.size.map((v) => num(v)) as [number, number, number]) : [0, 0, 0] as [number, number, number];
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);
  const closed = obj(o.closed), walls = obj(o.walls), overhang = obj(o.overhang);
  return {
    triangles: num(o.triangles), size, parts: num(o.parts, 1), pieces: num(o.pieces),
    closed: closed ? { open: num(closed.open), overused: num(closed.overused) } : null,
    walls: walls ? { red: num(walls.red), amber: num(walls.amber), nozzle: num(walls.nozzle, 0.4) } : null,
    overhang: overhang ? { area: num(overhang.area), limit: num(overhang.limit, 45) } : null,
    volume: typeof o.volume === 'number' && Number.isFinite(o.volume) ? o.volume : null,
    edited: o.edited === true,
  };
}

// ---------- the comparison ----------

/** One line of the comparison: its label, each side's value in words, and which side is better (or only lower) where that means something. */
export interface CompareRow {
  key: 'triangles' | 'size' | 'parts' | 'pieces' | 'watertight' | 'walls' | 'overhang' | 'volume';
  label: string;
  a: string;
  b: string;
  /** the two differ */
  differs: boolean;
  /** the side that is better for printing, where one is */
  better: 'a' | 'b' | null;
  /** why it is better, for the tooltip */
  why: string;
}

const count = (n: number) => n.toLocaleString('en-GB');
const mm = (v: number) => v.toFixed(1);
const cm2 = (mm2: number) => (mm2 / 100).toFixed(1);
const cm3 = (mm3: number) => (mm3 / 1000).toFixed(1);
/** PLA, g/cm³ (as the layer plan has it) */
export const PLA_DENSITY = 1.24;

/** The side with the lower value, when they differ by more than `by` of the larger (a hair's difference is no better) ('a', 'b' or null). */
const lower = (a: number, b: number, by = 0): 'a' | 'b' | null => (Math.abs(a - b) <= by * Math.max(Math.abs(a), Math.abs(b)) ? null : a < b ? 'a' : 'b');
/** within this share, an area or a volume is no better than the other */
const NEAR = 0.02;

function closedText(c: VariantNumbers['closed']): string {
  if (!c) return 'Not known';
  if (!c.open && !c.overused) return 'Yes';
  return c.open ? `No, ${count(c.open)} open edge${c.open === 1 ? '' : 's'}` : `No, ${count(c.overused)} edge${c.overused === 1 ? '' : 's'} shared by 3+`;
}
const isClosed = (c: VariantNumbers['closed']) => !!c && !c.open && !c.overused;
const thin = (w: NonNullable<VariantNumbers['walls']>) => w.red + w.amber;

/** The comparison of two variants' numbers, a line each, in the order the table shows them. */
export function compareRows(a: VariantNumbers, b: VariantNumbers): CompareRow[] {
  const rows: CompareRow[] = [];
  const row = (key: CompareRow['key'], label: string, ta: string, tb: string, better: CompareRow['better'] = null, why = '') =>
    rows.push({ key, label, a: ta, b: tb, differs: ta !== tb, better: ta === tb ? null : better, why: ta === tb ? '' : why });

  row('triangles', 'Triangles', count(a.triangles), count(b.triangles));
  const sa = `${mm(a.size[0])} × ${mm(a.size[1])} × ${mm(a.size[2])}`, sb = `${mm(b.size[0])} × ${mm(b.size[1])} × ${mm(b.size[2])}`;
  row('size', 'Size, mm', sa, sb);
  row('parts', 'Parts', count(a.parts), count(b.parts));
  if (a.pieces || b.pieces) row('pieces', 'Pieces', a.pieces ? count(a.pieces) : 'Not cut', b.pieces ? count(b.pieces) : 'Not cut');
  // closed: yes beats no; between two not closed, fewer open edges
  {
    const ca = a.closed, cb = b.closed;
    let better: CompareRow['better'] = null;
    if (ca && cb) {
      if (isClosed(ca) !== isClosed(cb)) better = isClosed(ca) ? 'a' : 'b';
      else if (!isClosed(ca)) better = lower(ca.open + ca.overused, cb.open + cb.overused);
    }
    row('watertight', 'Watertight', closedText(ca), closedText(cb), better, better && isClosed(better === 'a' ? ca : cb) ? 'closed: it slices as one solid' : 'fewer edges to close');
  }
  // the walls: only compared when both were checked for the same nozzle
  {
    const wa = a.walls, wb = b.walls;
    const text = (w: VariantNumbers['walls']) => (!w ? 'Not checked' : !thin(w) ? 'Thick enough' : w.red ? `${count(w.red)} too thin` : `${count(w.amber)} under 2 lines`);
    const better = wa && wb && wa.nozzle === wb.nozzle ? (wa.red !== wb.red ? lower(wa.red, wb.red) : lower(wa.amber, wb.amber)) : null;
    row('walls', 'Thin walls', text(wa), text(wb), better, 'fewer triangles thinner than the nozzle can print');
  }
  // support: the area past the overhang limit
  {
    const oa = a.overhang, ob = b.overhang;
    const text = (o: VariantNumbers['overhang']) => (!o ? 'Not known' : o.area < 1 ? 'None' : `${cm2(o.area)} cm²`);
    const better = oa && ob && oa.limit === ob.limit ? lower(oa.area, ob.area, NEAR) : null;
    row('overhang', 'Needs support', text(oa), text(ob), better, 'less area leaning out past the overhang limit, so less support');
  }
  // material: the solid's volume, about so many grams of PLA printed solid
  {
    const text = (v: number | null) => (v === null ? 'Not closed' : `${cm3(v)} cm³, ~${Math.round((v / 1000) * PLA_DENSITY)} g`);
    const better = a.volume !== null && b.volume !== null ? lower(a.volume, b.volume, NEAR) : null;
    row('volume', 'Material', text(a.volume), text(b.volume), better, 'less material (solid volume; infill uses less)');
  }
  return rows;
}

// ---------- the numbers of a mesh ----------

interface MeshLike { positions: ArrayLike<number>; triangles: ArrayLike<number> }

/**
 * The size, the area past the overhang limit and the volume of a mesh at
 * print size, standing on the plate: `angles` is each triangle's overhang in
 * degrees (core/orient.ts `overhangAngles`).
 */
export function meshNumbers(mesh: MeshLike, angles: ArrayLike<number> | null, limit: number, closed: boolean): Pick<VariantNumbers, 'size' | 'overhang' | 'volume'> {
  const P = mesh.positions, T = mesh.triangles;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { const v = P[i + d]; if (v < lo[d]) lo[d] = v; if (v > hi[d]) hi[d] = v; }
  const size: [number, number, number] = P.length ? [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] : [0, 0, 0];
  let area = 0, vol = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    if (angles && angles[f] > limit) {
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    if (closed) vol += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return { size, overhang: angles ? { area, limit } : null, volume: closed ? Math.abs(vol / 6) : null };
}
