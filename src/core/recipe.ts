// Recipes: what was done to one model, kept by name to do again to another.
// A recipe keeps the Repair tab's settings (Make watertight's and each
// repair's values) and the Save column's, and the steps in order: the
// palette, fills (everything, a part, a region), screen stamps (text,
// pictures, shapes), changes of colour, making it watertight and each repair
// made on the edited model (repairs.ts). A recipe of version 1 (up to
// 0.16.0) had no repair steps: Make watertight made the repairs ticked in its
// settings, and so it still does them, after each Make watertight. Points are kept relative to the model's
// box, so a fill lands on the same place of a model of another size, and a
// stamp is seen from the same place round the box, at the same size against
// it. Brush strokes and painting from a model's own textures are listed but
// not done again: they belong to that one model. Parts renamed or merged in
// Scene are kept by the parts' names (and, for the model's own parts, their
// numbers), and done again where the model open has parts that match
// (`planPartStep`); where it has not, they are listed as found nothing, with
// why. A recipe with those is of version 3, so a Model Workshop before them
// says it is from a newer one; one without them stays version 2. Parts moved,
// turned or sized by the handles are kept the same way, the change about the
// parts' middle with how far the middle went as a share of the model's box
// (part-move.ts), so it does the same on a model of another size; a recipe
// with one is of version 4. A cut made on Cut is a step too, its planes kept
// with their points relative to the box (each plane's way of facing and its
// joint as they were; joints placed by hand belong to that one model and are
// placed for you again); a recipe with one is of version 5. Pure (the
// page records the steps from PaintModel.observe and plays them back with
// `replay`).

import type { RGB } from './colour.ts';
import type { FillRule, FillMode } from './paint-fill.ts';
import type { PaintModel, PaintOp, StampView } from './paint-model.ts';
import type { RepairOp } from './finish.ts';
import { legacyRepairs, repairToDo, validRepair } from './repairs.ts';
import { cleanName, listed, MOVE_HOWS, type MoveHow } from './clean/steps.ts';
import type { RelativeMove } from './part-move.ts';
import type { Joint, JointKind } from './cut.ts';

const JOINT_KINDS: readonly JointKind[] = ['flat', 'pegs', 'dowels', 'magnets', 'key'];

export type Vec3 = [number, number, number];
export interface Box { min: Vec3; max: Vec3 }

export const RECIPE_FORMAT = 'model-painter-recipe';
/** 5: cuts; 4: parts moved, turned or sized; 3: parts renamed or merged (a recipe is only as new as its steps need); 2: repairs are steps of their own; in 1, Make watertight made those ticked in its settings */
export const RECIPE_VERSION = 5;

/** Where a stamp was seen from: eye and target from the box's middle, in box diagonals; `fov` vertical, degrees. */
export interface RecipeView { eye: Vec3; target: Vec3; up: Vec3; fov: number }

/** The settings a recipe puts back: inputs by id (as readInputs gives them) and the base's shape. */
export interface RecipeSettings {
  finish: Record<string, string | boolean>;
  base: string;
  save: Record<string, string | boolean>;
}

export type RecipeStep =
  | { kind: 'palette'; colours: RGB[]; names: string[] }
  | { kind: 'remap'; map: number[] }
  | { kind: 'fill-all'; colour: number }
  | { kind: 'fill'; colour: number; at: Vec3; rule: FillRule }
  | { kind: 'stamp'; view: RecipeView; width: number; height: number; labels: string }
  | { kind: 'watertight' }
  | { kind: 'repair'; repair: RepairOp }
  | { kind: 'brush'; strokes: number }
  | { kind: 'part-rename'; part: RecipePart; to: string }
  | { kind: 'part-merge'; parts: RecipePart[] }
  | { kind: 'part-move'; parts: RecipePart[]; how: MoveHow; by?: string; move: RelativeMove }
  | { kind: 'cut'; cuts: RecipeCut[]; wall: number }
  | { kind: 'other'; label: string };

/** A cut as a recipe keeps it: which way it faces, a point on it relative to the box, a free cut's angles, and its joint. */
export interface RecipeCut { dir: 'x' | 'y' | 'z' | 'free'; normal: Vec3; at: Vec3; turn?: Vec3; joint: Partial<Joint> }

/** A part as a recipe names it: what it was called, and its number when it was one of the model's own parts (not one made under Select). */
export interface RecipePart { name: string; part: number | null }

export interface Recipe {
  format: typeof RECIPE_FORMAT;
  version: number;
  name: string;
  created: number;
  settings: RecipeSettings | null;
  steps: RecipeStep[];
}

/** Which steps are done again on another model; the others are listed only. */
export const REPLAYABLE: Record<RecipeStep['kind'], boolean> = {
  palette: true, remap: true, 'fill-all': true, fill: true, stamp: true, watertight: true, repair: true, brush: false, 'part-rename': true, 'part-merge': true, 'part-move': true, cut: true, other: false,
};

const FILL_WORDS: Record<FillMode, string> = { colour: 'the colour there', crease: 'up to sharp edges', flat: 'the flat area', part: 'the part' };

/** A step in words, for the list. */
export function describeStep(s: RecipeStep): string {
  switch (s.kind) {
    case 'palette': return `Colours: ${s.colours.length}`;
    case 'remap': return 'Colours swapped or removed';
    case 'fill-all': return `Fill everything with colour ${s.colour + 1}`;
    case 'fill': return `Fill ${FILL_WORDS[s.rule.mode] ?? 'a region'} with colour ${s.colour + 1}`;
    case 'stamp': return `Stamp (${s.width} × ${s.height} px view)`;
    case 'watertight': return 'Make it watertight';
    case 'repair': return repairToDo(s.repair);
    case 'brush': return `Brush: ${s.strokes} stroke${s.strokes === 1 ? '' : 's'} (not done again)`;
    case 'part-rename': return `Rename the part ${s.part.name} to ${s.to}`;
    case 'part-merge': return `Merge the parts ${listed(s.parts.map((p) => p.name))}`;
    case 'part-move': {
      const verb = { move: 'Move', turn: 'Turn', size: 'Size', drop: 'Drop' }[s.how];
      return `${verb} the part${s.parts.length === 1 ? '' : 's'} ${listed(s.parts.map((p) => p.name))}${s.how === 'drop' ? ' to the bed' : ''}${s.by ? `, ${s.by}` : ''}`;
    }
    case 'cut': {
      const kinds = [...new Set(s.cuts.map((c) => JOINT_WORDS[c.joint.kind ?? 'pegs'] ?? 'pegs'))];
      return `Cut it with ${s.cuts.length} plane${s.cuts.length === 1 ? '' : 's'} (${listed(kinds)})`;
    }
    case 'other': return `${s.label} (not done again)`;
  }
}

const JOINT_WORDS: Record<string, string> = { flat: 'flat', pegs: 'pegs', dowels: 'dowels', magnets: 'magnets', key: 'a key' };

// ---------- the box ----------

export function boxOf(positions: ArrayLike<number>): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = positions[i + k];
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  if (!(min[0] <= max[0])) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}
const middle = (b: Box): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
const diagonal = (b: Box) => Math.max(1e-9, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]));

/** A point as fractions of the box along each axis (0.5 across a flat side). */
export function relativePoint(b: Box, p: ArrayLike<number>): Vec3 {
  const out: Vec3 = [0.5, 0.5, 0.5];
  for (let k = 0; k < 3; k++) { const s = b.max[k] - b.min[k]; if (s > 1e-9) out[k] = (p[k] - b.min[k]) / s; }
  return out;
}
export function absolutePoint(b: Box, r: ArrayLike<number>): Vec3 {
  return [b.min[0] + r[0] * (b.max[0] - b.min[0]), b.min[1] + r[1] * (b.max[1] - b.min[1]), b.min[2] + r[2] * (b.max[2] - b.min[2])];
}

/** A camera kept from the box's middle in diagonals, so it sees another box as it saw this one. */
export function relativeView(b: Box, eye: ArrayLike<number>, target: ArrayLike<number>, up: ArrayLike<number>, fov: number): RecipeView {
  const m = middle(b), d = diagonal(b);
  const rel = (p: ArrayLike<number>): Vec3 => [(p[0] - m[0]) / d, (p[1] - m[1]) / d, (p[2] - m[2]) / d];
  return { eye: rel(eye), target: rel(target), up: [up[0], up[1], up[2]], fov };
}

// ---------- the stamp's picture: runs of a label ----------

/** A label picture (−1 for none) as runs: "label*count" joined by commas. */
export function encodeLabels(labels: Int16Array): string {
  const out: string[] = [];
  let i = 0;
  while (i < labels.length) {
    const v = labels[i];
    let j = i + 1;
    while (j < labels.length && labels[j] === v) j++;
    out.push(j - i === 1 ? String(v) : `${v}*${j - i}`);
    i = j;
  }
  return out.join(',');
}

export function decodeLabels(text: string, count: number): Int16Array {
  const out = new Int16Array(count).fill(-1);
  let at = 0;
  for (const run of text ? text.split(',') : []) {
    const star = run.indexOf('*');
    const v = Number(star < 0 ? run : run.slice(0, star)), n = star < 0 ? 1 : Number(run.slice(star + 1));
    if (!Number.isInteger(v) || !Number.isInteger(n) || n < 1 || at + n > count) throw new Error('the stamp in the recipe is damaged');
    out.fill(v, at, at + n);
    at += n;
  }
  if (at !== count) throw new Error('the stamp in the recipe is damaged');
  return out;
}

// ---------- a camera without a page ----------

export interface Pinhole {
  eye: Vec3;
  /** a point → its pixel (x right, y down), and how far in front of the eye it is */
  project(x: number, y: number, z: number): [number, number, number];
  /** the direction from the eye through a pixel (not of unit length) */
  ray(px: number, py: number): Vec3;
}

/** The view a recipe keeps, placed on box `b`, as a picture `width` × `height`; as three.js's PerspectiveCamera with lookAt sees it. */
export function pinhole(view: RecipeView, b: Box, width: number, height: number): Pinhole {
  const m = middle(b), d = diagonal(b);
  const abs = (p: Vec3): Vec3 => [m[0] + p[0] * d, m[1] + p[1] * d, m[2] + p[2] * d];
  const eye = abs(view.eye), target = abs(view.target);
  const norm = (v: Vec3): Vec3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a: Vec3, c: Vec3): Vec3 => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
  const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  let r = cross(f, view.up);
  if (Math.hypot(r[0], r[1], r[2]) < 1e-9) r = cross(f, Math.abs(f[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]);
  r = norm(r);
  const u = cross(r, f);
  const t = Math.tan((view.fov * Math.PI) / 360), aspect = width / height;
  return {
    eye,
    project(x, y, z) {
      const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2];
      const cz = dx * f[0] + dy * f[1] + dz * f[2];
      const cx = dx * r[0] + dy * r[1] + dz * r[2], cy = dx * u[0] + dy * u[1] + dz * u[2];
      const nx = cx / (cz * t * aspect), ny = cy / (cz * t);
      return [((nx + 1) / 2) * width, ((1 - ny) / 2) * height, cz];
    },
    ray(px, py) {
      const nx = (px / width) * 2 - 1, ny = 1 - (py / height) * 2;
      return [f[0] + (r[0] * nx * aspect + u[0] * ny) * t, f[1] + (r[1] * nx * aspect + u[1] * ny) * t, f[2] + (r[2] * nx * aspect + u[2] * ny) * t];
    },
  };
}

/** How `paint` lies in a pinhole's picture: pixels by projection, what shows at one by a ray into it. */
export function pinholeStampView(paint: PaintModel, cam: Pinhole, width: number): StampView {
  const seen = new Map<number, number>();
  return {
    project: (x, y, z) => { const p = cam.project(x, y, z); return [p[0], p[1]]; },
    visible: (f, x, y) => {
      const px = Math.floor(x), py = Math.floor(y), key = py * width + px;
      let g = seen.get(key);
      if (g === undefined) { g = paint.raycast(cam.eye, cam.ray(px + 0.5, py + 0.5))?.face ?? -1; seen.set(key, g); }
      return g === f || (g >= 0 && paint.touches(f, g));
    },
  };
}

/** The triangles in front of the eye whose picture overlaps the stamp's labelled pixels (a few pixels round them). */
export function pinholeCandidates(paint: PaintModel, cam: Pinhole, labels: Int16Array, width: number, height: number): number[] {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (labels[y * width + x] >= 0) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return [];
  x0 -= 2; y0 -= 2; x1 += 3; y1 += 3;
  const P = paint.mesh.positions, T = paint.mesh.triangles, out: number[] = [];
  for (let f = 0; f < paint.count; f++) {
    let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity, front = false;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k] * 3;
      const [px, py, cz] = cam.project(P[v], P[v + 1], P[v + 2]);
      if (cz <= 0) continue;
      front = true;
      if (px < lx) lx = px; if (px > hx) hx = px; if (py < ly) ly = py; if (py > hy) hy = py;
    }
    if (front && hx >= x0 && lx <= x1 && hy >= y0 && ly <= y1) out.push(f);
  }
  return out;
}

// ---------- recording ----------

/** A camera in the model's own coordinates; `fov` vertical, degrees. */
export interface RecordedView { eye: ArrayLike<number>; target: ArrayLike<number>; up: ArrayLike<number>; fov: number }

/**
 * Turns the changes PaintModel.observe hears into recipe steps. `view`
 * gives the camera a stamp was painted from (in the model's own
 * coordinates). Brush dabs between two snapshots are one stroke.
 */
export class RecipeRecorder {
  steps: RecipeStep[] = [];
  private lastBrush: PaintModel | null = null;
  private brushHead = -1;

  private view: () => RecordedView | null;

  constructor(view: () => RecordedView | null) { this.view = view; }

  /** A paint change (from PaintModel.observe). */
  hear(model: PaintModel, op: PaintOp): void {
    const box = boxOf(model.mesh.positions);
    switch (op.kind) {
      case 'palette': this.push({ kind: 'palette', colours: op.colours.map((c) => c.slice() as RGB), names: op.names.slice() }); break;
      case 'remap': this.push({ kind: 'remap', map: op.map.slice() }); break;
      case 'fill-all': this.push({ kind: 'fill-all', colour: op.colour }); break;
      case 'fill': {
        const p = model.point(op.face, op.weights);
        this.push({ kind: 'fill', colour: op.colour, at: relativePoint(box, p), rule: { ...op.rule } });
        break;
      }
      case 'stamp': {
        const v = this.view();
        if (!v) { this.push({ kind: 'other', label: 'Stamp' }); break; }
        this.push({ kind: 'stamp', view: relativeView(box, v.eye, v.target, v.up, v.fov), width: op.image.width, height: op.image.height, labels: encodeLabels(op.image.labels) });
        break;
      }
      case 'brush': {
        // one stroke while the dabs go on into the same history step
        const head = model.historyHead;
        const last = this.steps[this.steps.length - 1];
        if (last?.kind === 'brush' && this.lastBrush === model && this.brushHead === head) break;
        if (last?.kind === 'brush') last.strokes++;
        else this.push({ kind: 'brush', strokes: 1 });
        this.lastBrush = model; this.brushHead = head;
        break;
      }
      case 'other': this.push({ kind: 'other', label: op.label }); break;
    }
  }

  /** The model was made watertight (its paint goes on on the new model). */
  watertight(): void { this.push({ kind: 'watertight' }); }

  /** A repair was made on the edited model. */
  repaired(op: RepairOp): void { this.push({ kind: 'repair', repair: { ...op } }); }

  /** The model was cut on Cut: its planes, their points relative to the box of the model cut (`positions`). */
  cut(positions: ArrayLike<number>, cuts: readonly { dir: RecipeCut['dir']; normal: ArrayLike<number>; point: ArrayLike<number>; turn?: ArrayLike<number>; joint: Joint }[], wall: number): void {
    const box = boxOf(positions);
    this.push({
      kind: 'cut', wall,
      cuts: cuts.map((c) => {
        const { sites: _sites, ...joint } = c.joint;
        return { dir: c.dir, normal: Array.from(c.normal) as Vec3, at: relativePoint(box, c.point), ...(c.turn ? { turn: Array.from(c.turn) as Vec3 } : {}), joint };
      }),
    });
  }

  private push(s: RecipeStep) {
    // a palette straight after a palette replaces it
    const last = this.steps[this.steps.length - 1];
    if (s.kind === 'palette' && last?.kind === 'palette') { this.steps[this.steps.length - 1] = s; return; }
    this.steps.push(s);
  }
}

export function makeRecipe(name: string, steps: RecipeStep[], settings: RecipeSettings | null, created = Date.now()): Recipe {
  // as new a version as its steps need, so older versions still read the others
  const version = steps.some((s) => s.kind === 'cut') ? 5 : steps.some((s) => s.kind === 'part-move') ? 4 : steps.some((s) => s.kind === 'part-rename' || s.kind === 'part-merge') ? 3 : 2;
  return { format: RECIPE_FORMAT, version, name: name.trim() || 'Recipe', created, settings, steps };
}

// ---------- parts renamed and merged ----------

/** A part of the model open, as a recipe's parts are matched against it. */
export interface OpenPart {
  /** its number (what the step names) */
  group: number;
  /** what it is called now (its own name, or Part N) */
  name: string;
  /** one of the model's own parts (not made under Select, not of a model attached) */
  own: boolean;
  /** it has a name of its own (from its file, or given) */
  named: boolean;
  /** it can be renamed and merged (not of a model attached) */
  changeable: boolean;
}

const sameName = (a: string, b: string) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();

/**
 * The part of the model open that a recipe's part is: the first called the
 * same (case aside), else, for one of the model's own parts, the part of
 * the same number when it has no name of its own (a file that names none);
 * null for none.
 */
export function matchPart(parts: readonly OpenPart[], want: RecipePart): number | null {
  const byName = parts.find((p) => p.changeable && sameName(p.name, want.name));
  if (byName) return byName.group;
  if (want.part === null) return null;
  const byNumber = parts.find((p) => p.changeable && p.own && !p.named && p.group === want.part);
  return byNumber ? byNumber.group : null;
}

/** A part step to make on the model open (its clean-up step's fields), or why it can't be. */
export type PartPlan = { op: 'rename'; group: number; name: string; from: string } | { op: 'merge'; groups: number[]; names: string[] } | { op: 'move'; groups: number[]; names: string[] } | { why: string };

/** A recipe's step on parts. */
export type PartStep = RecipeStep & { kind: 'part-rename' | 'part-merge' | 'part-move' };

/** What a recipe's rename, merge or move is on the model open, its parts matched by `matchPart` (where to, for a move, is the page's to work out). */
export function planPartStep(s: PartStep, parts: readonly OpenPart[]): PartPlan {
  const nameOf = (g: number) => parts.find((p) => p.group === g)?.name ?? `Part ${g + 1}`;
  if (s.kind === 'part-rename') {
    const g = matchPart(parts, s.part);
    if (g === null) return { why: `no part called ${s.part.name} here` };
    if (nameOf(g) === cleanName(s.to)) return { why: `it is called ${s.to} already` };
    return { op: 'rename', group: g, name: cleanName(s.to), from: nameOf(g) };
  }
  const groups: number[] = [];
  const missing: string[] = [];
  for (const p of s.parts) {
    const g = matchPart(parts, p);
    if (g === null) missing.push(p.name);
    else if (!groups.includes(g)) groups.push(g);
  }
  if (missing.length) return { why: `no part called ${listed(missing)} here` };
  if (s.kind === 'part-move') return { op: 'move', groups, names: groups.map(nameOf) };
  if (groups.length < 2) return { why: 'they are one part here already' };
  return { op: 'merge', groups, names: groups.map(nameOf) };
}

// ---------- reading one ----------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(isNum);
const isColour = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((c) => isNum(c) && c >= 0 && c <= 255);
const isIndex = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;
const isInputs = (v: unknown): v is Record<string, string | boolean> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string' || typeof x === 'boolean');

const isMove = (v: unknown): v is RelativeMove => {
  const m = v as Record<string, unknown> | null;
  return !!m && typeof m === 'object' && Array.isArray(m.linear) && m.linear.length === 9 && m.linear.every(isNum) && isVec(m.shift);
};

const isPart = (v: unknown): v is RecipePart => {
  const p = v as Record<string, unknown> | null;
  return !!p && typeof p === 'object' && typeof p.name === 'string' && (p.part === null || (Number.isInteger(p.part) && (p.part as number) >= 0));
};

const isCut = (v: unknown): v is RecipeCut => {
  const c = v as Record<string, unknown> | null;
  if (!c || typeof c !== 'object' || !['x', 'y', 'z', 'free'].includes(c.dir as string) || !isVec(c.normal) || !isVec(c.at)) return false;
  if (Math.hypot(...(c.normal as Vec3)) < 1e-9 || (c.turn !== undefined && !isVec(c.turn))) return false;
  const j = c.joint as Record<string, unknown> | null;
  return !!j && typeof j === 'object' && (j.kind === undefined || JOINT_KINDS.includes(j.kind as JointKind))
    && ['clearance', 'count', 'diameter', 'depth', 'magnetDiameter', 'magnetHeight'].every((k) => j[k] === undefined || (isNum(j[k]) && (j[k] as number) >= 0));
};

function validStep(s: unknown): s is RecipeStep {
  if (!s || typeof s !== 'object') return false;
  const o = s as Record<string, unknown>;
  switch (o.kind) {
    case 'palette': return Array.isArray(o.colours) && o.colours.length > 0 && o.colours.every(isColour) && Array.isArray(o.names) && o.names.every((n) => typeof n === 'string');
    case 'remap': return Array.isArray(o.map) && o.map.every(isIndex);
    case 'fill-all': return isIndex(o.colour);
    case 'fill': {
      const r = o.rule as Record<string, unknown> | undefined;
      return isIndex(o.colour) && isVec(o.at) && !!r && typeof r.mode === 'string' && r.mode in FILL_WORDS && (r.angle === undefined || isNum(r.angle));
    }
    case 'stamp': {
      const v = o.view as Record<string, unknown> | undefined;
      return Number.isInteger(o.width) && Number.isInteger(o.height) && (o.width as number) > 0 && (o.height as number) > 0
        && (o.width as number) * (o.height as number) <= 64e6 && typeof o.labels === 'string'
        && !!v && isVec(v.eye) && isVec(v.target) && isVec(v.up) && isNum(v.fov) && v.fov > 0 && v.fov < 180;
    }
    case 'watertight': return true;
    case 'repair': return validRepair(o.repair);
    case 'brush': return Number.isInteger(o.strokes);
    case 'part-rename': return isPart(o.part) && typeof o.to === 'string' && cleanName(o.to) !== '';
    case 'part-merge': return Array.isArray(o.parts) && o.parts.length >= 2 && o.parts.every(isPart);
    case 'part-move': return Array.isArray(o.parts) && o.parts.length >= 1 && o.parts.every(isPart) && MOVE_HOWS.includes(o.how as MoveHow) && (o.by === undefined || typeof o.by === 'string') && isMove(o.move);
    case 'cut': return Array.isArray(o.cuts) && o.cuts.length >= 1 && o.cuts.length <= 64 && o.cuts.every(isCut) && isNum(o.wall) && o.wall > 0;
    case 'other': return typeof o.label === 'string';
    default: return false;
  }
}

/** A recipe from its JSON (a file or the store), checked; throws with what is wrong. */
export function parseRecipe(input: string | unknown): Recipe {
  let o: unknown = input;
  if (typeof input === 'string') {
    try { o = JSON.parse(input); } catch { throw new Error('This is not a recipe (it is not JSON).'); }
  }
  const r = o as Record<string, unknown>;
  if (!r || typeof r !== 'object' || r.format !== RECIPE_FORMAT) throw new Error('This is not a Model Workshop recipe.');
  if (!isNum(r.version) || r.version > RECIPE_VERSION) throw new Error('This recipe is from a newer Model Workshop.');
  if (!Array.isArray(r.steps)) throw new Error('The recipe has no steps.');
  const bad = r.steps.findIndex((s) => !validStep(s));
  if (bad >= 0) throw new Error(`Step ${bad + 1} of the recipe is damaged.`);
  let settings: RecipeSettings | null = null;
  if (r.settings) {
    const s = r.settings as Record<string, unknown>;
    if (!isInputs(s.finish) || !isInputs(s.save) || typeof s.base !== 'string') throw new Error('The recipe\'s settings are damaged.');
    settings = { finish: s.finish, save: s.save, base: s.base };
  }
  return { format: RECIPE_FORMAT, version: r.version, name: typeof r.name === 'string' && r.name.trim() ? r.name : 'Recipe', created: isNum(r.created) ? r.created : 0, settings, steps: r.steps as RecipeStep[] };
}

// ---------- playing one back ----------

export interface ReplayHost {
  /** the paint of the model open (made when there is none yet), or null when no model is open */
  paint(): PaintModel | null;
  /** puts a palette in (the page keeps its own copy of it) */
  palette(colours: RGB[], names: string[], paint: PaintModel): void;
  /** makes the model watertight with the settings as they are; false when it failed */
  watertight(): Promise<boolean>;
  /** makes a repair on the edited model (making it first when there is none); false when it found nothing to do or failed */
  repair?(op: RepairOp): Promise<boolean>;
  /** renames, merges or moves parts of the model open as the step says (matched with `planPartStep`); true when done, else why not */
  parts?(step: PartStep): Promise<true | string>;
  /** cuts the model open with the step's planes (their points placed on its box), as Cut it does; true when done, else why not */
  cut?(step: RecipeStep & { kind: 'cut' }): Promise<true | string>;
}

export interface ReplayResult { done: number; skipped: string[]; missed: string[] }

/**
 * Does a recipe's steps to the model open. Steps that cannot be done again
 * are listed in `skipped`; ones that found nothing on this model (a fill
 * point far from it, a stamp that misses it) in `missed`.
 */
export async function replay(recipe: Recipe, host: ReplayHost, progress?: (done: number, of: number) => void): Promise<ReplayResult> {
  const out: ReplayResult = { done: 0, skipped: [], missed: [] };
  const repair = async (op: RepairOp) => {
    const s: RecipeStep = { kind: 'repair', repair: op };
    if (!host.repair) out.skipped.push(describeStep(s));
    else if (await host.repair(op)) out.done++;
    else out.missed.push(describeStep(s));
  };
  // a recipe of version 1: Make watertight made the repairs ticked in its settings too
  const withWatertight = recipe.version < 2 && recipe.settings ? legacyRepairs(recipe.settings.finish, recipe.settings.base) : [];
  for (let i = 0; i < recipe.steps.length; i++) {
    const s = recipe.steps[i];
    progress?.(i, recipe.steps.length);
    if (!REPLAYABLE[s.kind]) { out.skipped.push(describeStep(s)); continue; }
    if (s.kind === 'watertight') {
      if (await host.watertight()) {
        out.done++;
        for (const op of withWatertight) await repair(op);
      } else out.missed.push(describeStep(s));
      continue;
    }
    if (s.kind === 'repair') { await repair(s.repair); continue; }
    if (s.kind === 'cut') {
      if (!host.cut) { out.skipped.push(describeStep(s)); continue; }
      const done = await host.cut(s);
      if (done === true) out.done++;
      else out.missed.push(`${describeStep(s)} (${done})`);
      continue;
    }
    if (s.kind === 'part-rename' || s.kind === 'part-merge' || s.kind === 'part-move') {
      if (!host.parts) { out.skipped.push(describeStep(s)); continue; }
      const done = await host.parts(s);
      if (done === true) out.done++;
      else out.missed.push(`${describeStep(s)} (${done})`);
      continue;
    }
    const paint = host.paint();
    if (!paint) throw new Error('Open a model first.');
    const box = boxOf(paint.mesh.positions);
    switch (s.kind) {
      case 'palette': host.palette(s.colours, s.names, paint); out.done++; break;
      case 'remap': paint.snapshot(); paint.remap(s.map); out.done++; break;
      case 'fill-all': paint.snapshot(); paint.fillAll(s.colour); out.done++; break;
      case 'fill': {
        const p = absolutePoint(box, s.at);
        const near = paint.nearest(p[0], p[1], p[2]);
        // a point more than a twentieth of the box away found another part of a model of another shape
        if (!near || near.distance > diagonal(box) / 20) { out.missed.push(describeStep(s)); break; }
        paint.snapshot();
        paint.bucket(near.face, near.weights, s.colour, s.rule);
        out.done++;
        break;
      }
      case 'stamp': {
        const labels = decodeLabels(s.labels, s.width * s.height);
        const cam = pinhole(s.view, box, s.width, s.height);
        const candidates = pinholeCandidates(paint, cam, labels, s.width, s.height);
        paint.snapshot();
        const n = candidates.length ? paint.paintLabels({ labels, width: s.width, height: s.height }, pinholeStampView(paint, cam, s.width), candidates) : 0;
        if (n) out.done++; else out.missed.push(describeStep(s));
        break;
      }
    }
  }
  progress?.(recipe.steps.length, recipe.steps.length);
  return out;
}
