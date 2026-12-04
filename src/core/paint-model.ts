// The paint on a model, apart from any viewer: a colour per mesh triangle and,
// for a triangle painted in more than one colour, the slicer's split of it
// (paint-tree.ts). From GusGusGooose's paint model, changed to keep a split
// triangle as its slicer code rather than as a tree: painting a model from its
// textures makes millions of leaves, which as objects would not fit in a page.
// A tool decodes the codes of the triangles it touches, edits the trees and
// writes them back. Codes hold state = colour + 1 (filament n is colour n − 1).
//
// The tools: the brush splits triangles where its edge crosses them, a screen
// stamp (text, a polygon, a picture) splits them where its colours change down
// to about a pixel, and the bucket fills across leaves and whole triangles
// alike. Undo keeps only the triangles a step changed. Pure: the browser's
// PaintView draws it, the tests drive it.

import type { IndexedMesh } from './mesh.ts';
import {
  bakePaint, CORNERS, collapse, decodePaint, encodePaint, forEachLeaf, leafCode, majority, setLeaf, splitLong, walkCode,
  cornersShare, type Bary, type PaintNode,
} from './paint-tree.ts';
import { faceAdjacency, faceNormals, spreads, type FillRule } from './paint-fill.ts';
import type { RGB } from './colour.ts';
import { MAX_SLOTS } from './mixing/recipes.ts';
import { pointTriangle2, TriangleIndex, type RayHit } from './bvh.ts';

/** A screen picture of what to paint: per pixel a palette index, or −1 for nothing; row 0 at the top. */
export interface LabelImage { labels: Int16Array; width: number; height: number }

/** How the model lies on the screen, for a stamp. */
export interface StampView {
  /** a world point → its pixel (x right, y down) */
  project(x: number, y: number, z: number): [number, number];
  /** whether mesh triangle `f` is what shows at that pixel (or one touching it, which is close enough at a pixel) */
  visible(f: number, x: number, y: number): boolean;
  /**
   * A point of triangle `f` (its corner weights) → its pixel, when the stamp
   * is laid out over the surface rather than seen from a point (a stamp
   * wrapped round the model knows where each triangle's corners fall in it).
   * Used instead of `project` when given.
   */
  projectFace?(f: number, w: ArrayLike<number>): [number, number];
}

/** A triangle's paint: its colour and, painted in part, its slicer code. */
export interface FaceState { m: number; code: string | undefined }

/**
 * More state that a step of undo keeps with the paint (the stamps placed on
 * it): saved before the step changes it, and put back on undo and redo.
 */
export interface UndoState {
  save(): unknown;
  load(state: unknown): void;
  /** after the mesh's vertices moved */
  moved?(): void;
}

export interface StampOptions {
  /** stop splitting once a piece is this many pixels across (default 1.5) */
  minPx?: number;
  /** or this many millimetres (default 0.05): finer than any nozzle */
  minEdge?: number;
}

/** deepest split (a sliver halves only its long sides, so it may take more levels than a square-ish face) */
export const MAX_DEPTH = 24;
/** colours a slicer's paint can hold (OrcaSlicer reads 16 filaments) */
export const MAX_COLOURS = 16;
/** colours the paint can hold at most: a mixing printer's 5 spools and 64 mixes (mixing/) */
export const MAX_PAINT = MAX_SLOTS;

/** The colours the paint is in (colour n is filament n + 1) and their names ('' for one named from its colour). */
export interface Palette { colours: RGB[]; names: string[] }

const copyPalette = (p: Palette): Palette => ({ colours: p.colours.map((c) => [c[0], c[1], c[2]] as RGB), names: p.names.slice() });

/**
 * A step to undo or redo: the triangles it changed and what they were, or (a
 * change to all of them) the whole paint before it; and the palette before
 * it, when the step changed that too (a colour removed, a texture's colours,
 * a stamp's new colours), so the colours and the paint come back together.
 */
interface Change {
  faces: Map<number, { m: number; code: string | undefined }>;
  full?: { faceMaterial: Uint8Array; codes: Map<number, string> };
  palette?: Palette;
  /** the extra state (`PaintModel.extra`) before the step, when it changed it */
  extra?: { value: unknown };
}

/**
 * A state of the paint in the history: the root is where it started (or the
 * oldest state kept), each other node a step from its parent. A node's
 * change takes the paint from it to its parent while the node is on the way
 * from the root to the current state, and from its parent to it otherwise
 * (swapping a change gives back the change the other way). Going back and
 * painting adds a sibling, so the branch left behind stays reachable.
 */
interface Step {
  id: number;
  parent: Step | null;
  children: Step[];
  change: Change | null;
  label: string;
  at: number;
  bytes: number;
  thumb?: string;
  /** the child last visited or made, where redo goes */
  next?: Step;
}

/** A step of the history as the history panel lists it. */
export interface HistoryEntry {
  id: number;
  label: string;
  /** when it was made, ms */
  at: number;
  /** a small picture of the paint after it (a data or object URL), when the page took one */
  thumb?: string;
  /** how many branches in: 0 on the main line (the start, then the branch redo follows) */
  depth: number;
  /** the paint as it is now */
  current: boolean;
  /** ahead of now, or on a branch left behind: a click (or redo, on the main line) brings it back */
  undone: boolean;
  parent: number | null;
}

/** How many steps back undo reaches (as before branching history) */
export const HISTORY_STEPS = 100;
/** at most this many steps kept in all, branches included */
export const HISTORY_NODES = 300;
/** and about this much memory, bytes */
export const HISTORY_BYTES = 384 * 1024 * 1024;

function changeBytes(c: Change | null): number {
  if (!c) return 0;
  let n = 64 + c.faces.size * 48;
  for (const s of c.faces.values()) if (s.code) n += s.code.length * 2;
  if (c.full) {
    n += c.full.faceMaterial.byteLength + c.full.codes.size * 48;
    for (const code of c.full.codes.values()) n += code.length * 2;
  }
  if (c.palette) n += c.palette.colours.length * 48;
  return n;
}

/** What the paint-info line shows, kept up to date a triangle at a time. */
interface Stats { areas: Float64Array; leaves: number; painted: number }
const STAT_STATES = MAX_SLOTS + 3;

/**
 * A change made to the paint, as `PaintModel.observe` hears of it (a recipe
 * being recorded keeps them): what was done, not the paint it made.
 */
export type PaintOp =
  | { kind: 'palette'; colours: RGB[]; names: string[] }
  | { kind: 'remap'; map: number[] }
  | { kind: 'fill-all'; colour: number }
  | { kind: 'fill'; face: number; weights: [number, number, number]; colour: number; rule: FillRule }
  | { kind: 'stamp'; image: LabelImage }
  | { kind: 'brush'; colour: number }
  | { kind: 'other'; label: string };

const stateOf = (m: number) => m + 1;
const colourOf = (s: number) => Math.max(0, s - 1);

export class PaintModel {
  /** told of each change made to any model's paint (by an undoable step), when set */
  static observe: ((model: PaintModel, op: PaintOp) => void) | null = null;
  /** told of each step of undo started on any model's paint (its id), when set: the page's History lists them in order */
  static stepped: ((model: PaintModel, id: number) => void) | null = null;
  private tell(op: PaintOp) { PaintModel.observe?.(this, op); }
  /** each mesh triangle's colour; for a triangle with a code, the colour covering most of it */
  readonly faceMaterial: Uint8Array;
  /** triangles painted in more than one colour: their slicer code (state = colour + 1) */
  codes = new Map<number, string>();
  readonly centroids: Float32Array;
  /** each triangle's farthest corner from its centroid */
  readonly radii: Float32Array;
  readonly count: number;
  readonly mesh: IndexedMesh;
  /** triangles whose look changed since the viewer last caught up; `all` when everything may have */
  protected dirty = new Set<number>();
  protected all = false;
  private nextStep = 1;
  private root: Step = { id: 0, parent: null, children: [], change: null, label: 'Start', at: Date.now(), bytes: 0 };
  private head: Step = this.root;
  /** the head step takes more changes until the next snapshot */
  private stepOpen = false;
  private pendingLabel: string | null = null;
  private historyBytes = 0;
  private historyNodes = 1;
  private index: TriangleIndex | null = null;
  private indexStale = false;
  private stats: Stats | null = null;
  /** triangles changed since the stats were last brought up to date, as they were then */
  private statOld = new Map<number, { m: number; code: string | undefined }>();
  private colours: Palette = { colours: [], names: [] };
  private adjacency: Int32Array | null = null;
  private normals: Float32Array | null = null;
  /** trees decoded for the step under way */
  private open = new Map<number, PaintNode>();
  /** more state kept in the undo steps that change it (the stamps) */
  extra: UndoState | null = null;
  /** the model's part of every triangle (its faceGroup), when known: a whole part fills up to its edge */
  groups: ArrayLike<number> | null = null;

  constructor(mesh: IndexedMesh) {
    this.mesh = mesh;
    const n = (this.count = mesh.triangles.length / 3);
    this.faceMaterial = new Uint8Array(n);
    this.centroids = new Float32Array(n * 3);
    this.radii = new Float32Array(n);
    this.measure();
  }

  /** After the mesh's vertices moved (the model turned or scaled): its triangles' places again. The paint stays on its triangles. */
  moved(): void {
    this.measure();
    this.normals = null;
    this.extra?.moved?.();
    if (this.index) this.indexStale = true;
    this.stats = null;
    this.all = true;
    this.changed();
  }

  private measure() {
    const P = this.mesh.positions, T = this.mesh.triangles, n = this.count;
    for (let i = 0; i < n; i++) {
      const a = T[i * 3] * 3, b = T[i * 3 + 1] * 3, c = T[i * 3 + 2] * 3;
      const x = (P[a] + P[b] + P[c]) / 3, y = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, z = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
      this.centroids[i * 3] = x; this.centroids[i * 3 + 1] = y; this.centroids[i * 3 + 2] = z;
      let r = 0;
      for (const v of [a, b, c]) r = Math.max(r, Math.hypot(P[v] - x, P[v + 1] - y, P[v + 2] - z));
      this.radii[i] = r;
    }
  }

  /** Called after every change; the viewer catches up here. */
  protected changed(): void {}

  /** A point of triangle `f` from its corner weights, into `out`. */
  point(f: number, w: ArrayLike<number>, out: number[] = [0, 0, 0], at = 0): number[] {
    const P = this.mesh.positions, T = this.mesh.triangles;
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    for (let d = 0; d < 3; d++) out[d] = P[a + d] * w[at] + P[b + d] * w[at + 1] + P[c + d] * w[at + 2];
    return out;
  }

  /** Whether two triangles share a corner. */
  touches(f: number, g: number): boolean {
    const T = this.mesh.triangles;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (T[f * 3 + i] === T[g * 3 + j]) return true;
    return false;
  }

  get faceNormals(): Float32Array { return (this.normals ??= faceNormals(this.mesh)); }
  get faceAdjacency(): Int32Array { return (this.adjacency ??= faceAdjacency(this.mesh)); }

  /** The triangles in boxes (bvh.ts), built when first wanted and refitted after the model moved. */
  get spatial(): TriangleIndex {
    if (!this.index) { this.index = new TriangleIndex(this.mesh); this.indexStale = false; }
    else if (this.indexStale) { this.index.refit(); this.indexStale = false; }
    this.index.skip = this.passed;
    return this.index;
  }

  /** Triangles rays pass through (hidden in the view: one byte a triangle, non-zero: passed), or null for none. */
  protected passed: ArrayLike<number> | null = null;

  /** Whether the triangle index is built already (the first brush or pick on a big model builds it). */
  get spatialReady(): boolean { return !!this.index; }

  /** The nearest triangle a ray meets (model coordinates, either side), or null. */
  raycast(origin: ArrayLike<number>, direction: ArrayLike<number>, near = 0, far = Infinity): RayHit | null {
    return this.spatial.raycast(origin[0], origin[1], origin[2], direction[0], direction[1], direction[2], near, far);
  }

  /** The triangle nearest a point and the point's corner weights on it (clamped onto it), or null. */
  nearest(x: number, y: number, z: number): { face: number; weights: [number, number, number]; distance: number } | null {
    const hit = this.spatial.closest(x, y, z);
    if (!hit) return null;
    const P = this.mesh.positions, T = this.mesh.triangles, f = hit.face;
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    // the point projected onto the triangle's plane, its weights clamped onto the triangle
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const wx = x - P[a], wy = y - P[a + 1], wz = z - P[a + 2];
    const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
    const wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz;
    const den = uu * vv - uv * uv;
    let s = den ? (vv * wu - uv * wv) / den : 1 / 3, t = den ? (uu * wv - uv * wu) / den : 1 / 3;
    s = Math.max(0, s); t = Math.max(0, t);
    if (s + t > 1) { const k = s + t; s /= k; t /= k; }
    return { face: f, weights: [1 - s - t, s, t], distance: Math.sqrt(hit.d2) };
  }

  // ---------- undo, as a tree of steps ----------

  /** Starts a step: what changes from here until the next snapshot is undone together. `label` names it in the history (else the tool names it). */
  snapshot(label?: string): void {
    this.endStep();
    this.pendingLabel = label ?? null;
  }

  /** The step under way, made when its first change comes. */
  private step(): Change {
    if (this.stepOpen && this.head.change) return this.head.change;
    const node: Step = { id: this.nextStep++, parent: this.head, children: [], change: { faces: new Map() }, label: this.pendingLabel ?? '', at: Date.now(), bytes: 0 };
    this.pendingLabel = null;
    this.head.children.push(node);
    this.head.next = node;
    this.head = node;
    this.stepOpen = true;
    this.historyNodes++;
    PaintModel.stepped?.(this, node.id);
    return node.change!;
  }

  /** Names the step under way, unless it has a name. */
  protected tag(label: string): void {
    if (this.stepOpen && !this.head.label) this.head.label = label;
  }

  private endStep() {
    if (!this.stepOpen) return;
    this.stepOpen = false;
    const node = this.head, c = node.change!;
    if (!c.faces.size && !c.full && !c.palette && !c.extra) {
      // nothing changed after all
      const p = node.parent!;
      p.children.splice(p.children.indexOf(node), 1);
      if (p.next === node) p.next = p.children[p.children.length - 1];
      this.head = p;
      this.historyNodes--;
      return;
    }
    node.bytes = changeBytes(c);
    if (!node.label) node.label = 'Paint';
    this.historyBytes += node.bytes;
    this.prune();
  }

  /** Keeps the history within HISTORY_STEPS back, HISTORY_NODES steps and about HISTORY_BYTES. */
  private prune() {
    let depth = 0;
    for (let s: Step | null = this.head; s && s !== this.root; s = s.parent) depth++;
    while (depth > HISTORY_STEPS) { this.dropRoot(); depth--; }
    while (this.historyNodes > HISTORY_NODES || this.historyBytes > HISTORY_BYTES) {
      // first the oldest end of a branch left behind, then the far end of the redo line, then the oldest state
      const keep = new Set<Step>();
      for (let s: Step | null = this.head; s; s = s.parent) keep.add(s);
      const redo = new Set<Step>();
      for (let s = this.head.next; s; s = s.next) redo.add(s);
      let leaf: Step | null = null, ahead: Step | null = null;
      const stack = [this.root];
      while (stack.length) {
        const s = stack.pop()!;
        if (s.children.length) { stack.push(...s.children); continue; }
        if (keep.has(s)) continue;
        if (redo.has(s)) ahead = s;
        else if (!leaf || s.at < leaf.at) leaf = s;
      }
      if (leaf) this.dropStep(leaf);
      else if (this.root !== this.head) this.dropRoot();
      else if (ahead) this.dropStep(ahead);
      else break;
    }
  }

  private dropStep(s: Step) {
    const p = s.parent!;
    p.children.splice(p.children.indexOf(s), 1);
    if (p.next === s) p.next = p.children[p.children.length - 1];
    this.historyBytes -= s.bytes;
    this.historyNodes--;
  }

  /** The oldest state is forgotten: its child on the way to now becomes the start, and the branches off it go. */
  private dropRoot() {
    let next: Step | null = this.head;
    while (next && next.parent !== this.root) next = next.parent;
    if (!next) return;
    for (const c of this.root.children) {
      if (c === next) continue;
      const stack = [c];
      while (stack.length) { const s = stack.pop()!; this.historyNodes--; this.historyBytes -= s.bytes; stack.push(...s.children); }
    }
    this.historyNodes--;
    this.historyBytes -= next.bytes;
    next.parent = null;
    next.change = null;
    next.bytes = 0;
    this.root = next;
  }

  /** Notes triangle `f` as it is now, before the step changes it. */
  private remember(f: number) {
    const c = this.step(); // a change without a snapshot is still undoable
    this.noteStat(f);
    if (!c.full && !c.faces.has(f)) c.faces.set(f, { m: this.faceMaterial[f], code: this.codes.get(f) });
  }

  private swap(change: Change): Change {
    const back = this.swapPaint(change);
    if (change.extra && this.extra) {
      back.extra = { value: this.extra.save() };
      this.extra.load(change.extra.value);
    }
    return back;
  }

  private swapPaint(change: Change): Change {
    if (change.full) {
      const back: Change = { faces: new Map(), full: { faceMaterial: Uint8Array.from(this.faceMaterial), codes: this.codes } };
      this.faceMaterial.set(change.full.faceMaterial);
      this.codes = new Map(change.full.codes);
      this.all = true;
      this.stats = null;
      return this.swapPalette(change, back);
    }
    const back: Change = { faces: new Map() };
    for (const [f, s] of change.faces) {
      this.noteStat(f);
      back.faces.set(f, { m: this.faceMaterial[f], code: this.codes.get(f) });
      this.faceMaterial[f] = s.m;
      if (s.code) this.codes.set(f, s.code); else this.codes.delete(f);
      this.dirty.add(f);
    }
    if (change.faces.size > this.count / 4) this.all = true;
    return this.swapPalette(change, back);
  }

  private swapPalette(change: Change, back: Change): Change {
    if (!change.palette) return back;
    back.palette = copyPalette(this.colours);
    this.colours = copyPalette(change.palette);
    this.paletteChanged();
    return back;
  }

  /** One step back up the tree (without `changed`). */
  private back(): boolean {
    const s = this.head;
    if (!s.parent || !s.change) return false;
    s.change = this.swap(s.change);
    s.parent.next = s;
    this.head = s.parent;
    return true;
  }

  /** One step down to child `s` (without `changed`). */
  private forward(s: Step) {
    s.change = this.swap(s.change!);
    this.head.next = s;
    this.head = s;
  }

  undo(): boolean {
    this.endStep();
    if (!this.back()) return false;
    this.changed();
    return true;
  }

  redo(): boolean {
    this.endStep();
    const s = this.head.next ?? this.head.children[this.head.children.length - 1];
    if (!s) return false;
    this.forward(s);
    this.changed();
    return true;
  }

  get canUndo(): boolean { return this.head !== this.root; }
  /** Where the paint is in its history: the same object again after undo and redo come back to it. */
  get position(): object { return this.head; }

  /** Keeps the extra state as it is now in the step under way (once per step), before a change to it. */
  rememberExtra(): void {
    if (!this.extra) return;
    const c = this.step();
    c.extra ??= { value: this.extra.save() };
  }

  /** Goes to any step of the history, back and forward along the tree. False when it is not there. */
  goTo(id: number): boolean {
    this.endStep();
    const target = this.find(id);
    if (!target) return false;
    if (target === this.head) return true;
    const way = new Set<Step>();
    for (let s: Step | null = target; s; s = s.parent) way.add(s);
    while (!way.has(this.head)) this.back();
    const down: Step[] = [];
    for (let s: Step | null = target; s && s !== this.head; s = s.parent) down.push(s);
    for (let i = down.length - 1; i >= 0; i--) this.forward(down[i]);
    this.changed();
    return true;
  }

  private find(id: number): Step | null {
    const stack = [this.root];
    while (stack.length) { const s = stack.pop()!; if (s.id === id) return s; stack.push(...s.children); }
    return null;
  }

  /**
   * Every step kept, for a history panel, oldest first: the main line (the
   * start, then the way redo goes) at depth 0, and each branch left behind
   * after the step it branched from, one level deeper.
   */
  history(): HistoryEntry[] {
    const out: HistoryEntry[] = [];
    const line = (from: Step, depth: number, undone: boolean) => {
      let s: Step | undefined = from;
      let u = undone;
      while (s) {
        out.push({ id: s.id, label: s.label, at: s.at, thumb: s.thumb, depth, current: s === this.head, undone: u, parent: s.parent?.id ?? null });
        if (s === this.head) u = true;
        const main: Step | undefined = s.next ?? s.children[s.children.length - 1];
        for (const c of s.children) if (c !== main) line(c, depth + 1, true);
        s = main;
      }
    };
    line(this.root, 0, false);
    return out;
  }

  /** Keeps a small picture of the paint at step `id` (the step it is at now when not given). */
  setThumb(thumb: string, id = this.head.id): void {
    const s = this.find(id);
    if (s) s.thumb = thumb;
  }

  /** The step the paint is at now. */
  get historyHead(): number { return this.head.id; }

  /**
   * Step `id` as kept: its name, when it was made and its picture, and
   * whether it can be undone (`undoable`: the oldest state kept can't).
   * Null when it is not kept (a step that changed nothing, or one let go).
   */
  stepInfo(id: number): { label: string; at: number; thumb?: string; undoable: boolean } | null {
    if (this.stepOpen && this.head.id === id && this.head.change && !this.head.change.faces.size && !this.head.change.full && !this.head.change.palette && !this.head.change.extra) return null;
    const s = this.find(id);
    return s ? { label: s.label || 'Paint', at: s.at, thumb: s.thumb, undoable: s !== this.root && !!s.change } : null;
  }

  /** The step before `id` (where undoing it goes), or null. */
  parentOf(id: number): number | null { return this.find(id)?.parent?.id ?? null; }

  /** Lets go of every step not on the way from the oldest state kept to now: those undone and the branches left behind. */
  forgetAhead(): void {
    // (the step under way stays open: this is called as a step starts, before its first change)
    const keep = new Set<Step>();
    for (let s: Step | null = this.head; s; s = s.parent) keep.add(s);
    for (const s of keep) {
      for (const c of s.children.slice()) if (!keep.has(c)) {
        const stack = [c];
        while (stack.length) { const x = stack.pop()!; this.historyNodes--; this.historyBytes -= x.bytes; stack.push(...x.children); }
        s.children.splice(s.children.indexOf(c), 1);
      }
      s.next = s.children[0];
    }
  }

  /** Roughly how much memory the history holds, bytes. */
  get historySize(): number { return this.historyBytes; }

  private resetHistory() {
    this.root = { id: this.nextStep++, parent: null, children: [], change: null, label: 'Start', at: Date.now(), bytes: 0 };
    this.head = this.root;
    this.stepOpen = false;
    this.pendingLabel = null;
    this.historyBytes = 0;
    this.historyNodes = 1;
  }

  // ---------- the palette ----------

  /** The colours the paint is in, and their names, as last given (undo and redo may bring back an earlier one). */
  get palette(): Palette { return this.colours; }

  /**
   * Takes a new palette. `undoable`: the step under way keeps the palette
   * before it, so undoing the step brings the old colours back with the old
   * paint (call it after the paint change of the same step, as a whole-paint
   * change starts a step of its own).
   */
  usePalette(colours: RGB[], names: string[] = [], undoable = false): void {
    if (undoable) {
      const c = this.step();
      c.palette ??= copyPalette(this.colours);
      this.tag('Colours');
    }
    this.colours = copyPalette({ colours, names: colours.map((_, i) => names[i] ?? '') });
    this.paletteChanged();
    if (undoable) this.tell({ kind: 'palette', colours: this.colours.colours.map((c) => c.slice() as RGB), names: this.colours.names.slice() });
  }

  /** Called after the palette changed (the viewer shows the new colours). */
  protected paletteChanged(): void {}
  get canRedo(): boolean { return this.head.children.length > 0; }

  // ---------- trees ----------

  /** The tree of triangle `f`, to change: decoded from its code, or a one-leaf tree of its colour. */
  protected editTree(f: number): PaintNode {
    let t = this.open.get(f);
    if (t) return t;
    const code = this.codes.get(f);
    t = (code && decodePaint(code, colourOf)) || { v: CORNERS, material: this.faceMaterial[f] };
    this.open.set(f, t);
    return t;
  }

  /** The tree of triangle `f` to read (not to change). */
  treeOf(f: number): PaintNode | undefined {
    const t = this.open.get(f);
    if (t) return t;
    const code = this.codes.get(f);
    return code ? decodePaint(code, colourOf) ?? undefined : undefined;
  }

  /** After editing a tree: merge what became one colour, and keep it as a code unless the whole triangle did. */
  protected settle(f: number, changed = true): void {
    const t = this.open.get(f);
    this.open.delete(f);
    if (!t || !changed) return;
    this.remember(f);
    if (collapse(t)) { this.faceMaterial[f] = t.material; this.codes.delete(f); }
    else { this.codes.set(f, encodePaint(t, stateOf)); this.faceMaterial[f] = majority(t); }
    this.dirty.add(f);
  }

  /** Colours a whole triangle. True if that changed anything. */
  protected setFace(f: number, material: number): boolean {
    if (!this.codes.has(f) && this.faceMaterial[f] === material) return false;
    this.remember(f);
    this.codes.delete(f);
    this.faceMaterial[f] = material;
    this.dirty.add(f);
    return true;
  }

  /** The colour at a point of triangle `f` (its corner weights). */
  colourAt(f: number, w: ArrayLike<number>): number {
    const code = this.codes.get(f);
    if (!code) return this.faceMaterial[f];
    let found = -1, best = -Infinity;
    walkCode(code, (c, state) => {
      // how far inside the leaf the point is: the smallest of its weights in the leaf's own corners
      const inside = insideLeaf(c, w);
      if (inside > best) { best = inside; found = state; }
    });
    return found < 0 ? this.faceMaterial[f] : colourOf(found);
  }

  /** Triangle `f`'s paint as it is now. */
  faceState(f: number): FaceState { return { m: this.faceMaterial[f], code: this.codes.get(f) }; }

  /**
   * Puts paint back on triangles as given (as undo would): part of the step
   * under way. Returns how many changed.
   */
  writeFaces(states: Iterable<[number, FaceState]>): number {
    let n = 0;
    for (const [f, s] of states) {
      if (this.faceMaterial[f] === s.m && this.codes.get(f) === s.code) continue;
      this.remember(f);
      this.faceMaterial[f] = s.m;
      if (s.code) this.codes.set(f, s.code); else this.codes.delete(f);
      this.dirty.add(f);
      n++;
    }
    if (n) this.changed();
    return n;
  }

  // ---------- tools ----------

  /** Paints whole triangles. Returns how many changed. */
  paintFaces(faces: ArrayLike<number>, material: number): number {
    let changed = 0;
    for (let i = 0; i < faces.length; i++) if (this.setFace(faces[i], material)) changed++;
    if (changed) this.changed();
    return changed;
  }

  /**
   * Paints everything within `radius` of `p`, splitting the triangles its
   * edge crosses until the pieces are under `minEdge` (default 4 % of the
   * radius, between 0.03 and 0.4 mm). With `facing`, only triangles that
   * face that way (towards the camera) are painted, so a brush on the front
   * of a thin cloak leaves its back alone. Returns how many triangles changed.
   */
  brush(p: { x: number; y: number; z: number }, radius: number, material: number, opts: { minEdge?: number; facing?: [number, number, number] } = {}): number {
    const minEdge = opts.minEdge ?? Math.min(0.4, Math.max(0.03, radius * 0.04));
    const c = this.centroids, r2 = radius * radius;
    const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
    const P = this.mesh.positions, T = this.mesh.triangles;
    const N = opts.facing ? this.faceNormals : null;
    const facing = opts.facing;
    const corner = (v: number, out: number[]) => { out[0] = P[v * 3]; out[1] = P[v * 3 + 1]; out[2] = P[v * 3 + 2]; return out; };
    const d2 = (q: number[]) => (q[0] - p.x) ** 2 + (q[1] - p.y) ** 2 + (q[2] - p.z) ** 2;
    let changed = 0;
    const visit = (f: number, n: PaintNode, depth: number): boolean => {
      this.point(f, n.v[0], A); this.point(f, n.v[1], B); this.point(f, n.v[2], C);
      if (d2(A) <= r2 && d2(B) <= r2 && d2(C) <= r2) {
        if (!n.children && n.material === material) return false;
        setLeaf(n, material);
        return true;
      }
      if (triangleDistance2(p, A, B, C) > r2) return false;
      if (!n.children && n.material === material) return false;
      const e2 = minEdge * minEdge;
      const long: [boolean, boolean, boolean] = [dist2(A, B) > e2, dist2(B, C) > e2, dist2(C, A) > e2];
      if (!(long[0] || long[1] || long[2]) || depth >= MAX_DEPTH) {
        // small enough: all of it or none, by its middle
        const m = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3];
        if (d2(m) > r2) return false;
        setLeaf(n, material);
        return true;
      }
      if (!n.children) splitLong(n, long);
      let any = false;
      for (const ch of n.children!) if (visit(f, ch, depth + 1)) any = true;
      return any;
    };
    // only the triangles in boxes near the brush (bvh.ts), not every triangle of the model
    this.spatial.sphere(p.x, p.y, p.z, radius, (f) => {
      const dx = c[f * 3] - p.x, dy = c[f * 3 + 1] - p.y, dz = c[f * 3 + 2] - p.z;
      const reach = radius + this.radii[f];
      if (dx * dx + dy * dy + dz * dz > reach * reach) return;
      if (N && facing && N[f * 3] * facing[0] + N[f * 3 + 1] * facing[1] + N[f * 3 + 2] * facing[2] > 0.05) return;
      corner(T[f * 3], A); corner(T[f * 3 + 1], B); corner(T[f * 3 + 2], C);
      if (d2(A) <= r2 && d2(B) <= r2 && d2(C) <= r2) { if (this.setFace(f, material)) changed++; return; }
      if (!this.codes.has(f) && this.faceMaterial[f] === material) return;
      if (triangleDistance2(p, A, B, C) > r2) return;
      const hit = visit(f, this.editTree(f), 0);
      if (hit) changed++;
      this.settle(f, hit);
    });
    if (changed) { this.tag(`Brush · colour ${material + 1}`); this.changed(); this.tell({ kind: 'brush', colour: material }); }
    return changed;
  }

  /**
   * Paints a screen stamp onto the triangles in `candidates`: each piece
   * that lies under one label throughout (and shows on screen) takes it;
   * pieces under a change of label are split until they are about a pixel
   * across, then take the label under their middle. Returns how many
   * triangles changed.
   */
  paintLabels(img: LabelImage, view: StampView, candidates: Iterable<number>, opts: StampOptions = {}): number {
    const { labels: L, width: W, height: H } = img;
    const minPx = opts.minPx ?? 1.5, minEdge = opts.minEdge ?? 0.05;
    // summed counts of label changes between neighbouring pixels, across and down, so any box asks "one label?" in O(1)
    const SW = W + 1;
    const sh = new Int32Array(SW * (H + 1)), sv = new Int32Array(SW * (H + 1));
    let lx0 = W, ly0 = H, lx1 = -1, ly1 = -1;
    for (let y = 0; y < H; y++) {
      let rowH = 0, rowV = 0;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (L[i] >= 0) { if (x < lx0) lx0 = x; if (x > lx1) lx1 = x; if (y < ly0) ly0 = y; if (y > ly1) ly1 = y; }
        rowH += x + 1 < W && L[i] !== L[i + 1] ? 1 : 0;
        rowV += y + 1 < H && L[i] !== L[i + W] ? 1 : 0;
        sh[(y + 1) * SW + x + 1] = sh[y * SW + x + 1] + rowH;
        sv[(y + 1) * SW + x + 1] = sv[y * SW + x + 1] + rowV;
      }
    }
    if (lx1 < 0) return 0;
    const sum = (s: Int32Array, x0: number, y0: number, x1: number, y1: number) => s[(y1 + 1) * SW + x1 + 1] - s[y0 * SW + x1 + 1] - s[(y1 + 1) * SW + x0] + s[y0 * SW + x0];
    /** the one label over a pixel box (inclusive, on the image), or null when it changes inside */
    const uniform = (x0: number, y0: number, x1: number, y1: number): number | null => {
      if (x1 > x0 && sum(sh, x0, y0, x1 - 1, y1) > 0) return null;
      if (y1 > y0 && sum(sv, x0, y0, x1, y1 - 1) > 0) return null;
      return L[y0 * W + x0];
    };
    const clampX = (v: number) => Math.max(0, Math.min(W - 1, Math.floor(v)));
    const clampY = (v: number) => Math.max(0, Math.min(H - 1, Math.floor(v)));
    const onImage = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
    const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
    const onFace = view.projectFace?.bind(view);
    const visit = (f: number, n: PaintNode, depth: number): boolean => {
      this.point(f, n.v[0], A); this.point(f, n.v[1], B); this.point(f, n.v[2], C);
      const a = onFace ? onFace(f, n.v[0]) : view.project(A[0], A[1], A[2]);
      const b = onFace ? onFace(f, n.v[1]) : view.project(B[0], B[1], B[2]);
      const c = onFace ? onFace(f, n.v[2]) : view.project(C[0], C[1], C[2]);
      const minx = Math.min(a[0], b[0], c[0]), maxx = Math.max(a[0], b[0], c[0]);
      const miny = Math.min(a[1], b[1], c[1]), maxy = Math.max(a[1], b[1], c[1]);
      if (maxx < lx0 || minx >= lx1 + 1 || maxy < ly0 || miny >= ly1 + 1) return false; // nowhere near the stamp
      const u = uniform(clampX(minx), clampY(miny), clampX(maxx), clampY(maxy));
      if (u !== null && u < 0) return false;
      const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
      const inView = minx >= 0 && miny >= 0 && maxx < W && maxy < H;
      let seen = 0;
      for (const [x, y] of [a, b, c, [cx, cy]]) if (onImage(x, y) && view.visible(f, x, y)) seen++;
      if (u !== null && seen === 4 && inView) {
        if (!n.children && n.material === u) return false;
        setLeaf(n, u);
        return true;
      }
      // a side is worth splitting while it spans more than a pixel or so and more than the finest the print shows
      const pxLong = (p: number[], q: number[]) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 > minPx * minPx;
      const long: [boolean, boolean, boolean] = [pxLong(a, b) && dist2(A, B) > minEdge * minEdge, pxLong(b, c) && dist2(B, C) > minEdge * minEdge, pxLong(c, a) && dist2(C, A) > minEdge * minEdge];
      const px = Math.sqrt(Math.max((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, (b[0] - c[0]) ** 2 + (b[1] - c[1]) ** 2, (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2));
      if (!(long[0] || long[1] || long[2]) || depth >= MAX_DEPTH) {
        // as small as it gets: the label under its middle, if it shows there
        if (!onImage(cx, cy) || !view.visible(f, cx, cy)) return false;
        const label = L[Math.floor(cy) * W + Math.floor(cx)];
        if (label < 0 || (!n.children && n.material === label)) return false;
        setLeaf(n, label);
        return true;
      }
      if (seen === 0 && px < 6) return false; // hidden behind something
      if (!n.children) splitLong(n, long);
      let any = false;
      for (const ch of n.children!) if (visit(f, ch, depth + 1)) any = true;
      return any;
    };
    let changed = 0;
    for (const f of candidates) {
      const hit = visit(f, this.editTree(f), 0);
      if (hit) changed++;
      this.settle(f, hit);
    }
    if (changed) { this.tag('Stamp'); this.changed(); this.tell({ kind: 'stamp', image: img }); }
    return changed;
  }

  /**
   * Bucket fill from the point `w` (corner weights) of triangle `face`, by
   * `rule` (a number is the crease angle of a `crease` fill): the connected
   * region of the colour there, as far as the rule lets it spread, or for
   * `part` every triangle joined to it. The region is followed piece by
   * piece: a whole triangle of the colour passes it on along all its sides; a
   * split triangle is opened only when the region reaches it, and passes it
   * on along the stretches of its sides that its region pieces touch. Returns
   * how many triangles changed.
   */
  bucket(face: number, w: ArrayLike<number>, material: number, rule: FillRule | number): number {
    const r: FillRule = typeof rule === 'number' ? { mode: 'crease', angle: rule } : rule;
    const told = (n: number) => { if (n) this.tell({ kind: 'fill', face, weights: [w[0], w[1], w[2]], colour: material, rule: { ...r } }); return n; };
    if (r.mode === 'part') { const n = this.paintFaces(this.part(face), material); if (n) this.tag(`Fill part · colour ${material + 1}`); return told(n); }
    const colour = this.colourAt(face, w);
    if (colour === material) return 0;
    const adj = this.faceAdjacency, T = this.mesh.triangles;
    const step = spreads(r, this.faceNormals, face);
    const whole: number[] = [];
    const inWhole = new Uint8Array(this.count);
    const opened = new Map<number, Pieces>();
    const pieces = (f: number) => { let p = opened.get(f); if (!p) opened.set(f, (p = piecesOf(this.treeOf(f)!, this.faceMaterial[f]))); return p; };
    // the stretches of sides the region reaches: triangle, its side, from, to (along the side, from its corner k)
    const queue: number[] = [];
    const cross = (f: number, k: number, t0: number, t1: number) => {
      const g = adj[f * 3 + k];
      if (g < 0 || !step(f, g)) return;
      const back = adj[g * 3] === f ? 0 : adj[g * 3 + 1] === f ? 1 : adj[g * 3 + 2] === f ? 2 : -1;
      if (back < 0) return;
      // the shared side runs the other way round on most meshes
      if (T[g * 3 + back] === T[f * 3 + k]) queue.push(g, back, t0, t1);
      else queue.push(g, back, 1 - t1, 1 - t0);
    };
    const takeWhole = (f: number) => {
      inWhole[f] = 1;
      whole.push(f);
      for (let k = 0; k < 3; k++) cross(f, k, 0, 1);
    };
    const flood = (f: number, p: Pieces, start: number) => {
      const stack = [start];
      p.in[start] = 1;
      while (stack.length) {
        const i = stack.pop()!;
        const on = p.onSide[i];
        if (on) for (let j = 0; j < on.length; j += 3) cross(f, on[j], on[j + 1], on[j + 2]);
        for (let e = 0; e < 3; e++) {
          const n = p.adj[i * 3 + e];
          if (n >= 0 && !p.in[n] && p.material[n] === colour) { p.in[n] = 1; stack.push(n); }
        }
      }
    };
    // the start
    if (!this.codes.has(face)) takeWhole(face);
    else {
      const p = pieces(face);
      let leaf = -1, best = -Infinity, k = 0;
      forEachLeaf(p.tree, (l) => {
        const inside = insideLeaf([...l.v[0], ...l.v[1], ...l.v[2]], w);
        if (inside > best) { best = inside; leaf = k; }
        k++;
      });
      for (let i = 0; i < p.leaf.length; i++) if (p.leaf[i] === leaf && !p.in[i] && p.material[i] === colour) flood(face, p, i);
    }
    // onwards, a stretch of side at a time
    for (let q = 0; q < queue.length; q += 4) {
      const g = queue[q], k = queue[q + 1], a = queue[q + 2], b = queue[q + 3];
      if (!this.codes.has(g)) { if (!inWhole[g] && this.faceMaterial[g] === colour) takeWhole(g); continue; }
      const p = pieces(g), along = p.side[k];
      for (let j = 0; j < along.length; j += 3) {
        const i = along[j];
        if (!p.in[i] && p.material[i] === colour && Math.min(along[j + 2], b) - Math.max(along[j + 1], a) > 1e-9) flood(g, p, i);
      }
    }
    let changed = 0;
    for (const f of whole) if (this.setFace(f, material)) changed++;
    for (const [f, p] of opened) {
      const leaves = new Set<number>();
      for (let i = 0; i < p.in.length; i++) if (p.in[i]) leaves.add(p.leaf[i]);
      if (!leaves.size) continue;
      this.open.set(f, p.tree);
      let k = 0, any = false;
      forEachLeaf(p.tree, (l) => { if (leaves.has(k++) && l.material !== material) { l.material = material; any = true; } });
      if (any) changed++;
      this.settle(f, any);
    }
    if (changed) { this.tag(`Fill · colour ${material + 1}`); this.changed(); }
    return told(changed);
  }

  /** Every triangle joined to `face` across edges, in the same part of the model when its parts are known: the piece of the model it belongs to. */
  part(face: number): Uint32Array {
    const adj = this.faceAdjacency;
    const G = this.groups && this.groups.length === this.count ? this.groups : null;
    const seen = new Uint8Array(this.count);
    const out: number[] = [];
    const stack = [face];
    seen[face] = 1;
    while (stack.length) {
      const f = stack.pop()!;
      out.push(f);
      for (let k = 0; k < 3; k++) {
        const g = adj[f * 3 + k];
        if (g >= 0 && !seen[g] && (!G || G[g] === G[face])) { seen[g] = 1; stack.push(g); }
      }
    }
    return Uint32Array.from(out);
  }

  /** Keeps the whole paint as it is, before a change to all of it (a step of its own). */
  private rememberAll() {
    this.endStep();
    const c = this.step();
    c.full = { faceMaterial: Uint8Array.from(this.faceMaterial), codes: new Map(this.codes) };
    this.stats = null;
  }

  /** Every triangle one colour. */
  fillAll(material: number): void {
    this.rememberAll();
    this.tag(`Fill all · colour ${material + 1}`);
    this.codes.clear();
    this.faceMaterial.fill(material);
    this.all = true;
    this.changed();
    this.tell({ kind: 'fill-all', colour: material });
  }

  /** Sets every triangle's colour (no codes). */
  setFaces(faceMaterial: ArrayLike<number>): void {
    this.rememberAll();
    this.tag('Colour per triangle');
    this.codes.clear();
    this.faceMaterial.set(faceMaterial);
    this.all = true;
    this.changed();
    this.tell({ kind: 'other', label: 'Colour per triangle' });
  }

  /** Puts paint on the model: every triangle's colour and the codes of those painted in part (state = colour + 1). */
  restore(faceMaterial: ArrayLike<number>, codes: Map<number, string> | (string | undefined)[], keepHistory = false): void {
    if (faceMaterial.length !== this.count) throw new Error(`the paint has ${faceMaterial.length} faces, the model ${this.count}`);
    if (keepHistory) { this.rememberAll(); this.tag('Paint from textures'); } else this.resetHistory();
    this.stats = null;
    this.faceMaterial.set(faceMaterial);
    this.codes = new Map();
    const entries: Iterable<[number, string | undefined]> = codes instanceof Map ? codes : codes.map((c, i) => [i, c] as [number, string | undefined]);
    for (const [f, c] of entries) if (c && f >= 0 && f < this.count) this.codes.set(f, c);
    this.all = true;
    this.changed();
    if (keepHistory) this.tell({ kind: 'other', label: 'Paint from textures' });
  }

  /**
   * Gives every colour another: `map[old] = new`. Codes whose leaves now
   * agree are merged. Used to swap one colour for another everywhere and to
   * close up the palette when a colour is removed.
   */
  remap(map: ArrayLike<number>): void {
    this.rememberAll();
    this.tag('Colours changed');
    for (let f = 0; f < this.count; f++) this.faceMaterial[f] = map[this.faceMaterial[f]] ?? 0;
    for (const [f, code] of this.codes) {
      const t = decodePaint(code, (s) => map[colourOf(s)] ?? 0);
      if (!t) { this.codes.delete(f); continue; }
      if (collapse(t)) { this.codes.delete(f); this.faceMaterial[f] = t.material; }
      else { this.codes.set(f, encodePaint(t, stateOf)); this.faceMaterial[f] = majority(t); }
    }
    this.all = true;
    this.changed();
    this.tell({ kind: 'remap', map: Array.from(map) });
  }

  // ---------- reading the paint ----------

  get painted(): boolean { return this.codes.size > 0 || this.faceMaterial.some((m) => m !== 0); }

  /** Before triangle `f` changes: kept as it was, so the stats take its old self out and its new self in. */
  private noteStat(f: number) {
    if (!this.stats || this.statOld.has(f)) return;
    if (this.statOld.size > this.count / 4) { this.stats = null; this.statOld.clear(); return; }
    this.statOld.set(f, { m: this.faceMaterial[f], code: this.codes.get(f) });
  }

  private faceArea(f: number): number {
    const P = this.mesh.positions, T = this.mesh.triangles;
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }

  private readonly share = new Float64Array(STAT_STATES + 1);
  /** Adds (sign 1) or takes out (−1) one triangle's part of the stats. */
  private countFace(st: Stats, f: number, m: number, code: string | undefined, sign: number) {
    const area = this.faceArea(f) * sign;
    if (!code) { st.leaves += sign; if (m < STAT_STATES) st.areas[m] += area; if (m !== 0) st.painted += sign; return; }
    st.painted += sign;
    const share = this.share;
    share.fill(0);
    let leaves = 0;
    walkCode(code, (w, state) => { leaves++; if (state <= STAT_STATES) share[state] += cornersShare(w); });
    st.leaves += leaves * sign;
    for (let s = 1; s <= STAT_STATES; s++) if (share[s]) st.areas[s - 1] += share[s] * area;
  }

  /**
   * The stats, brought up to date: the first time (and after a change to the
   * whole paint) by walking every code, after that only the triangles changed
   * since, so the paint info costs nothing like a walk of millions of leaves
   * after each stroke.
   */
  private stat(): Stats {
    if (!this.stats) {
      const st: Stats = { areas: new Float64Array(STAT_STATES), leaves: 0, painted: 0 };
      for (let f = 0; f < this.count; f++) this.countFace(st, f, this.faceMaterial[f], this.codes.get(f), 1);
      this.statOld.clear();
      this.stats = st;
      return st;
    }
    const st = this.stats;
    for (const [f, was] of this.statOld) {
      this.countFace(st, f, was.m, was.code, -1);
      this.countFace(st, f, this.faceMaterial[f], this.codes.get(f), 1);
    }
    this.statOld.clear();
    return st;
  }

  /** Triangles with any paint other than the first colour on them. */
  get paintedFaces(): number { return this.stat().painted; }

  /** How many leaves the codes hold (a slicer slows down past a few million); a whole triangle counts one. */
  leafCount(): number { return this.stat().leaves; }

  /** The area each colour covers, in the mesh's units squared. */
  colourAreas(colours = MAX_PAINT): Float64Array {
    const st = this.stat(), out = new Float64Array(colours);
    for (let i = 0; i < Math.min(colours, STAT_STATES); i++) out[i] = Math.max(0, st.areas[i]);
    return out;
  }

  /** Every colour that shows somewhere. */
  materialsUsed(): Set<number> {
    const used = new Set<number>();
    for (let f = 0; f < this.count; f++) if (!this.codes.has(f)) used.add(this.faceMaterial[f]);
    for (const code of this.codes.values()) walkCode(code, (_c, s) => used.add(colourOf(s)));
    return used;
  }

  /**
   * The slicer paint code of every triangle ('' where the triangle is all
   * colour 0, which is the object's own filament): filament n is colour n − 1.
   */
  paintCodes(): string[] {
    const whole: string[] = [];
    const out: string[] = new Array(this.count);
    for (let f = 0; f < this.count; f++) {
      const code = this.codes.get(f);
      if (code) { out[f] = code; continue; }
      const m = this.faceMaterial[f];
      out[f] = m === 0 ? '' : (whole[m] ??= leafCode(stateOf(m)));
    }
    return out;
  }

  // ---------- for the tools kept apart from this class (core/paint-ops) ----------

  /** The tree of triangle `f` to change (decoded from its code, or one leaf); hand it back with `editDone`. */
  editFace(f: number): PaintNode { return this.editTree(f); }
  /** After changing the tree from `editFace`: kept (merged, encoded, undoable) when `changed`, else dropped. */
  editDone(f: number, changed: boolean): void { this.settle(f, changed); }
  /** Colours a whole triangle (undoable). True if that changed it. */
  paintFace(f: number, material: number): boolean { return this.setFace(f, material); }
  /** After a tool from outside changed the paint: the viewer catches up. */
  touched(): void { this.changed(); }
  /** The triangles the step under way has changed so far (null when it changed all of them). */
  get stepFaces(): Iterable<number> | null {
    const c = this.stepOpen ? this.head.change : null;
    if (c?.full) return null;
    return c ? c.faces.keys() : [];
  }

  /** The paint as whole triangles (leaves made real, T-junctions closed): for a split by colour. */
  baked() {
    if (!this.codes.size) {
      return { mesh: this.mesh, faceMaterial: Uint8Array.from(this.faceMaterial), source: Uint32Array.from({ length: this.count }, (_, i) => i), leafIndex: new Int32Array(this.count).fill(-1) };
    }
    return bakePaint(this.mesh, this.faceMaterial, (f) => this.treeOf(f));
  }
}

/** A split triangle as the fill sees it: its leaves made into triangles that meet edge to edge, in its own corner weights. */
interface Pieces {
  tree: PaintNode;
  /** each piece's colour and the leaf (in `forEachLeaf` order) it is part of */
  material: Uint8Array;
  leaf: Int32Array;
  /** the pieces across each piece's sides (−1 at the triangle's own sides) */
  adj: Int32Array;
  /** for a piece with sides on the triangle's sides: side, from, to for each */
  onSide: (number[] | undefined)[];
  /** for each side of the triangle, the pieces along it: piece, from, to */
  side: [number[], number[], number[]];
  /** the pieces in the region */
  in: Uint8Array;
}

/** One triangle with corners at its own corner weights, so a baked point's position is its weights. */
const UNIT: IndexedMesh = { positions: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1), triangles: Uint32Array.of(0, 1, 2) };

function piecesOf(tree: PaintNode, material: number): Pieces {
  const b = bakePaint(UNIT, Uint8Array.of(material), () => tree, [0]);
  const P = b.mesh.positions, L = b.mesh.triangles, n = L.length / 3;
  const onSide: (number[] | undefined)[] = new Array(n);
  const side: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < n; i++) {
    for (let e = 0; e < 3; e++) {
      const p = L[i * 3 + e] * 3, q = L[i * 3 + ((e + 1) % 3)] * 3;
      // on side k (corner k to corner k + 1) when neither end has any of the corner across from it
      for (let k = 0; k < 3; k++) {
        const o = (k + 2) % 3, t = (k + 1) % 3;
        if (P[p + o] !== 0 || P[q + o] !== 0) continue;
        const t0 = Math.min(P[p + t], P[q + t]), t1 = Math.max(P[p + t], P[q + t]);
        if (t1 <= t0) continue;
        (onSide[i] ??= []).push(k, t0, t1);
        side[k].push(i, t0, t1);
      }
    }
  }
  return { tree, material: b.faceMaterial, leaf: b.leafIndex, adj: faceAdjacency(b.mesh), onSide, side, in: new Uint8Array(n) };
}


/** How far inside a leaf (corners as 9 weights) the point `w` lies: its smallest weight in the leaf's corners (≥ 0 inside). */
function insideLeaf(c: ArrayLike<number>, w: ArrayLike<number>): number {
  // solve w = l0 c0 + l1 c1 + l2 c2 in the (w1, w2) plane
  const x0 = c[1], y0 = c[2], x1 = c[4], y1 = c[5], x2 = c[7], y2 = c[8];
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(det) < 1e-18) return -Infinity;
  const px = w[1] - x0, py = w[2] - y0;
  const l1 = (px * (y2 - y0) - (x2 - x0) * py) / det;
  const l2 = ((x1 - x0) * py - px * (y1 - y0)) / det;
  return Math.min(1 - l1 - l2, l1, l2);
}

const dist2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** Squared distance from `p` to the triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
export function triangleDistance2(p: { x: number; y: number; z: number }, a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>): number {
  return pointTriangle2(p.x, p.y, p.z, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

export { pointTriangle2 };

export type { Bary };
