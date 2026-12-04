// The Cut tab: planes placed in the view cut the model into watertight pieces
// in the worker (core/cut.ts), each cut with its own joint and clearance.
// - Add a cut: across X, Y or Z (it slides along that axis only, by its arrow
//   or the plane), or a free cut (it also turns on three rings round X, Y and
//   Z, and slides the way it faces by its yellow middle), cut-planes.ts.
// - Cut list: a row a cut, its direction, its joint, an eye that hides its
//   plane and a × that takes it away. The cut chosen (a row, or its plane in
//   the view) has its settings in a card at the top left of the view
//   (cut-card.ts): direction, position, a free cut's angles, Pick a point,
//   the joint and its details. Esc, the card's ×, or a click on empty space
//   puts it down.
// - Cut it: a step in History (main.ts's Cut step), like a repair on the
//   edited model: the pieces become the parts of the edited model, in place,
//   each named after its piece, so painting, texturing, remeshing, repairing
//   and Print Review go on on the cut model; Undo takes it back, a project
//   keeps it, Original | Edited compares. The planes used go; Undo brings
//   them back. Cutting a model cut before cuts each piece on its own.
// The pieces, taken from the model's parts as it is now (with the paint it
// has now), show in their own colours or their paint, spread apart by a
// slider, and are saved each to its own file or all in one, side by side,
// laid flat on a cut face to print (Export, Each piece).

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import { Cancelled, type CutPieceOut, type TextureJobs } from './texture-jobs.ts';
import { CutPlanes, type V3 } from './cut-planes.ts';
import { CutCard } from './cut-card.ts';
import { PiecesView, pieceColour } from './pieces-view.ts';
import { placeByHand } from './cut-view.ts';
import { PaintView } from './paint-view.ts';
import { TexturedView, type MaterialLook } from './textured.ts';
import { h, hex } from './prepare-image.ts';
import { icon, type IconName } from './icons.ts';
import { desktop, makeFolder, pickFolder, saveFile, writeFile } from './desktop.ts';
import { CUT_DEFAULTS, JOINT_DEFAULTS, printPose, type CutSettings, type Joint, type JointKind } from '../core/cut.ts';
import { AXIS_OF, axisOf, normalOfTurn, partsIn, pieceOf, turnOfNormal, type CutDir } from '../core/cut-parts.ts';
import { PaintModel } from '../core/paint-model.ts';
import { groups3mf, layOut, mergeMeshes, objects3mf, parts3mf, stl, type PaintedObject, type PartGroup } from '../core/export.ts';
import { join, ZipWriter } from '../core/zip-write.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { ImportedModel } from '../core/model.ts';
import type { RGB } from '../core/colour.ts';
import type { ProjectCut } from '../core/project.ts';
import { lengthUnit, lengthWords, sizeLengths } from './units.ts';

/** The model shown, as the Cut tab cuts it. */
export interface CutSource {
  /** names this model and the state of its shape */
  key: string;
  /** changes to its paint so far */
  edits: number;
  /** the edited model (made watertight on Repair), not the original */
  watertight: boolean;
  model: ImportedModel;
  /** its textured look in the view, where a point is picked */
  target: THREE.Object3D;
  paint: { faceMaterial: Uint8Array; codes: Map<number, string> } | null;
  palette: RGB[];
  /** the palette's names ('' for a colour named from itself) */
  names: string[];
  looks: MaterialLook[];
  /** open surfaces are made this thick when the model is made solid to cut, mm */
  sheet: number;
}

/** A cut as Cut it hands it on: for the step, and for a recipe. */
export interface CutAsMade { dir: CutDir; normal: V3; point: V3; turn?: V3; joint: Joint }

export interface CutHost {
  stage: Stage;
  jobs: TextureJobs;
  source(): CutSource | null;
  status(text: string): void;
  progress(text: string | null, fraction?: number, stop?: () => void): void;
  /** a job started or ended, the pieces came or went, or the cuts changed: buttons follow */
  changed(): void;
  /** cuts the model with these planes as a step (made watertight first when there is no edited model); what the cut noted, or null when it wasn't cut */
  cut(settings: CutSettings, cuts: CutAsMade[]): Promise<string[] | null>;
}

export type PieceFormat = '3mf' | 'split' | 'stl';

interface Cut { dir: CutDir; normal: V3; point: V3; turn: V3; joint: Joint; hidden?: boolean }
/** The planes as they are, to put back (Undo of a Cut step). */
export interface CutPlanesState { cuts: Cut[]; selected: number }

const KEY = 'model-painter-cut';
const JOINT_NAME: Record<JointKind, string> = { flat: 'Flat', pegs: 'Pegs', dowels: 'Dowels', magnets: 'Magnets', key: 'Key' };
const JOINT_ICON: Record<JointKind, IconName> = { flat: 'plane', pegs: 'peg', dowels: 'dowel', magnets: 'magnet', key: 'key' };
const JOINT_ABOUT: Record<JointKind, string> = {
  flat: 'The cut faces as they are, to glue together.',
  pegs: 'Round pegs on one side and holes on the other, wider by the clearance, so the pieces push together.',
  dowels: 'Holes on both sides and separate dowels (printed, or bought pins or filament of that diameter).',
  magnets: 'Round pockets on both sides for disc magnets, with the clearance round them.',
  key: 'A tongue in the shape of the cut face, inset from its edge, into a groove on the other side: the pieces only fit one way.',
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const round = (v: number, k = 1000) => Math.round(v * k) / k;
const K = { x: 0, y: 1, z: 2 } as const;
/** mm with one decimal, never "-0.0" */
const mm = (v: number) => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1);
const cm3 = (mm3: number) => (mm3 / 1000 >= 10 ? (mm3 / 1000).toFixed(0) : (mm3 / 1000).toFixed(mm3 / 1000 >= 1 ? 1 : 2));
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return !['radio', 'checkbox', 'range', 'button', 'color', 'file'].includes((el as HTMLInputElement).type);
  return el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
};

function sizeOf(P: ArrayLike<number>): [number, number, number] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
  return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
}
const sizeText = (s: number[]) => (lengthUnit() === 'in' ? sizeLengths(s, 1) : s.map((v) => v.toFixed(v < 10 ? 1 : 0)).join(' × ') + ' mm');

/** A closed mesh's volume, mm³. */
function volumeOf(m: IndexedMesh): number {
  const P = m.positions, T = m.triangles;
  let v = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return Math.abs(v / 6);
}

/** A cut as kept: its direction told from its normal when it has none (projects before 0.17.5). */
function cutOf(c: { normal: V3; point: V3; joint?: Partial<Joint>; dir?: CutDir; turn?: V3; hidden?: boolean }): Cut {
  const axis = axisOf(c.normal);
  const dir: CutDir = c.dir ?? axis ?? 'free';
  const turn: V3 = dir === 'free' ? (c.turn ? [...c.turn] as V3 : turnOfNormal(c.normal)) : [0, 0, 0];
  const normal: V3 = dir === 'free' ? normalOfTurn(turn) : dir === axis ? [...c.normal] as V3 : [...AXIS_OF[dir]];
  return { dir, normal, point: [...c.point] as V3, turn, joint: { ...JOINT_DEFAULTS, ...c.joint }, ...(c.hidden ? { hidden: true } : {}) };
}

export class CutTab {
  private cuts: Cut[] = [];
  private selected = -1;
  private view: { key: string; view: PiecesView } | null = null;
  private planes: CutPlanes;
  private card: CutCard;
  private showing: 'model' | 'pieces' | 'painted' = 'pieces';
  private active = false;
  private box: { key: string; lo: number[]; hi: number[] } | null = null;
  private palette = '';
  private saved: { joint: Joint; wall: number; spread: number; flat: boolean };
  /** what the last cut noted */
  private notes: string[] = [];
  /** a project from before cuts were steps had pieces: they are cut again by Cut it */
  private oldPieces = false;
  private cache: { key: string; pieces: CutPieceOut[] } | null = null;

  constructor(private host: CutHost) {
    this.planes = new CutPlanes(host.stage);
    this.card = new CutCard();
    this.card.onClose = () => this.putDown();
    this.planes.targets = () => { const s = host.source(); return s ? [s.target] : []; };
    this.planes.onSelect = (i) => { this.selected = i; this.render(); };
    this.planes.onEmpty = () => { if (this.selected >= 0) this.putDown(); };
    this.planes.onMove = (i, at, done) => {
      const c = this.cuts[i];
      if (!c) return;
      this.card.letGo();
      c.point = at.point;
      if (done) { this.recentre(c); this.host.changed(); }
      this.render(!done);
    };
    this.planes.onTurn = (i, turn, done) => {
      const c = this.cuts[i];
      if (!c || c.dir !== 'free') return;
      this.card.letGo();
      this.turnTo(c, turn, !done);
      this.render(!done);
      if (done) this.host.changed();
    };
    let saved: Partial<CutTab['saved']> = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* the defaults */ }
    this.saved = { joint: { ...JOINT_DEFAULTS, ...saved.joint }, wall: saved.wall ?? CUT_DEFAULTS.wall, spread: saved.spread ?? 0.25, flat: saved.flat ?? true };
    $<HTMLInputElement>('cut-wall').value = String(this.saved.wall);
    $<HTMLInputElement>('cut-spread').value = String(this.saved.spread);
    $<HTMLInputElement>('export-flat').checked = this.saved.flat;
    this.wire();
  }

  private remember() {
    this.saved.wall = this.wall();
    this.saved.spread = Number($<HTMLInputElement>('cut-spread').value) || 0;
    this.saved.flat = $<HTMLInputElement>('export-flat').checked;
    try { localStorage.setItem(KEY, JSON.stringify(this.saved)); } catch { /* not kept */ }
  }

  private wall(): number {
    const v = Number($<HTMLInputElement>('cut-wall').value);
    return Number.isFinite(v) && v > 0 ? Math.max(0.4, Math.min(20, v)) : CUT_DEFAULTS.wall;
  }

  // ---------- where the model is ----------
  private bounds(): { lo: number[]; hi: number[]; centre: V3; size: number } | null {
    const s = this.host.source();
    if (!s) return null;
    if (!this.box || this.box.key !== s.key) {
      const P = s.model.mesh.positions;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
      this.box = { key: s.key, lo, hi };
    }
    const { lo, hi } = this.box;
    const centre = lo.map((v, i) => (v + hi[i]) / 2) as V3;
    return { lo, hi, centre, size: Math.max(20, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.8) };
  }

  private offsetOf(c: { normal: V3; point: V3 }): number {
    const b = this.bounds();
    return b ? dot(c.normal, c.point.map((v, i) => v - b.centre[i])) : 0;
  }

  /** How far the model reaches from its middle along n. */
  private halfOf(n: V3): number {
    const b = this.bounds();
    return b ? 0.5 * (Math.abs(n[0]) * (b.hi[0] - b.lo[0]) + Math.abs(n[1]) * (b.hi[1] - b.lo[1]) + Math.abs(n[2]) * (b.hi[2] - b.lo[2])) : 50;
  }

  /** A plane facing n, `off` from the model's middle: its point is the middle moved along n, so the square stays over the model. */
  private put(c: Cut, n: V3, off: number) {
    const b = this.bounds();
    const centre = b?.centre ?? [0, 0, 0];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const was = c.normal;
    c.normal = n.map((v) => round(v / l, 1e6)) as V3;
    // sites placed by hand are across the plane: turned, it is another cut
    if (c.joint.sites && c.normal.some((v, i) => Math.abs(v - was[i]) > 1e-6)) c.joint = { ...c.joint, sites: undefined };
    c.point = centre.map((v, i) => round(v + c.normal[i] * off, 1e4)) as V3;
  }
  private recentre(c: Cut) { this.put(c, c.normal, this.offsetOf(c)); }

  /** A free cut turned to these angles, through the same point (`quick`: while a ring is dragged, the point stays put). */
  private turnTo(c: Cut, turn: V3, quick = false) {
    c.turn = turn.map((v) => round(v, 100)) as V3;
    const n = normalOfTurn(c.turn);
    if (quick) {
      const was = c.normal;
      c.normal = n.map((v) => round(v, 1e6)) as V3;
      if (c.joint.sites && c.normal.some((v, i) => Math.abs(v - was[i]) > 1e-6)) c.joint = { ...c.joint, sites: undefined };
      return;
    }
    this.put(c, n, dot(n, c.point.map((v, i) => v - (this.bounds()?.centre[i] ?? 0))));
  }

  /** Squares a cut to an axis, or frees it, leaving its plane through the same point (an axis cut freed stays where it is). */
  private setDir(c: Cut, dir: CutDir) {
    const centre = this.bounds()?.centre ?? [0, 0, 0];
    if (dir === 'free') {
      if (c.dir === 'free') return;
      c.dir = 'free';
      c.turn = turnOfNormal(c.normal);
      this.put(c, normalOfTurn(c.turn), this.offsetOf(c));
      return;
    }
    const n = AXIS_OF[dir];
    c.dir = dir;
    c.turn = [0, 0, 0];
    this.put(c, [...n], dot(n, c.point.map((v, i) => v - centre[i])));
  }

  // ---------- the controls ----------
  private wire() {
    for (const b of $('cut-add').querySelectorAll<HTMLButtonElement>('button')) b.onclick = () => this.add(b.dataset.axis as CutDir);
    for (const b of $('cut-dir').querySelectorAll<HTMLButtonElement>('button')) b.onclick = () => {
      const c = this.sel();
      if (!c) return;
      this.setDir(c, b.dataset.dir as CutDir);
      this.edited();
    };
    $('cut-pick').onclick = () => this.pick();
    const slide = (v: number, absolute: boolean) => {
      const c = this.sel();
      const b = this.bounds();
      if (!c || !b || !Number.isFinite(v)) return;
      // across an axis, the number is where on that axis; a free cut's, how far from the middle the way it faces
      const off = absolute && c.dir !== 'free' ? (v - b.centre[K[c.dir]]) * Math.sign(c.normal[K[c.dir]] || 1) : v;
      const half = this.halfOf(c.normal);
      this.put(c, c.normal, Math.max(-half, Math.min(half, off)));
      this.edited(true);
    };
    $('cut-position').addEventListener('input', () => slide(Number($<HTMLInputElement>('cut-position').value), true));
    $('cut-position').addEventListener('change', () => this.host.changed());
    $('cut-position-num').addEventListener('change', () => { slide(Number($<HTMLInputElement>('cut-position-num').value), true); this.host.changed(); });
    for (const a of ['x', 'y', 'z'] as const) $(`cut-turn-${a}`).addEventListener('change', () => {
      const c = this.sel();
      if (!c || c.dir !== 'free') return;
      const turn = ['x', 'y', 'z'].map((k) => Number($<HTMLInputElement>(`cut-turn-${k}`).value)) as V3;
      if (!turn.every(Number.isFinite)) return;
      this.turnTo(c, turn.map((v) => ((((v + 180) % 360) + 360) % 360) - 180) as V3);
      this.edited();
    });
    for (const b of $('cut-joint').querySelectorAll<HTMLButtonElement>('button')) {
      const kind = b.dataset.joint as JointKind;
      if (!b.querySelector('.ic')) b.prepend(icon(JOINT_ICON[kind], 18));
      b.onclick = () => this.setJoint({ kind });
    }
    const number = (id: string, key: keyof Joint, lo: number, hi: number) => $(id).addEventListener('change', () => {
      const v = Number($<HTMLInputElement>(id).value);
      if (Number.isFinite(v)) this.setJoint({ [key]: Math.max(lo, Math.min(hi, v)) });
    });
    number('cut-clearance', 'clearance', 0, 2);
    number('cut-diameter', 'diameter', 0.5, 50);
    number('cut-magnet-d', 'magnetDiameter', 0.5, 50);
    number('cut-magnet-h', 'magnetHeight', 0.2, 50);
    number('cut-depth', 'depth', 0.5, 100);
    $('cut-count').addEventListener('change', () => this.setJoint({ count: Number($<HTMLSelectElement>('cut-count').value) || 0, sites: undefined }));
    $('cut-hand').onclick = () => void this.placeByHand();
    $('cut-flip').addEventListener('change', () => this.setJoint({ flip: $<HTMLInputElement>('cut-flip').checked }));
    $('cut-print-dowels').addEventListener('change', () => this.setJoint({ printDowels: $<HTMLInputElement>('cut-print-dowels').checked }));
    $('cut-joint-all').onclick = () => {
      const c = this.sel();
      if (!c) return;
      for (const x of this.cuts) x.joint = { ...c.joint, sites: x === c || x.normal.every((v, i) => v === c.normal[i]) ? c.joint.sites : undefined };
      this.render();
      this.host.changed();
      this.host.status(`Every cut has ${JOINT_NAME[c.joint.kind].toLowerCase()} joints now.`);
    };
    $('cut-wall').addEventListener('change', () => this.remember());
    $('cut-run').onclick = () => void this.run();
    for (const b of $('cut-show').querySelectorAll<HTMLButtonElement>('button')) b.onclick = () => this.setShow(b.dataset.show as 'model' | 'pieces' | 'painted');
    $('cut-spread').addEventListener('input', () => {
      if (this.showing === 'model') this.setShow('pieces');
      this.applyShow();
    });
    $('cut-spread').addEventListener('change', () => this.remember());
    $('export-flat').addEventListener('change', () => this.remember());
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.active || e.defaultPrevented || typing(e.target) || document.querySelector('dialog[open]')) return;
      if (this.planes.picking) { this.planes.picking = null; this.render(); this.host.status('Picking a point stopped.'); return; }
      if (this.selected >= 0) this.putDown();
    });
  }

  private sel(): Cut | null { return this.cuts[this.selected] ?? null; }

  /** The cut chosen put down: its card goes. */
  private putDown() {
    this.planes.picking = null;
    this.selected = -1;
    this.render();
  }

  private add(dir: CutDir) {
    if (!this.host.source()) return;
    const c: Cut = { dir, normal: [0, 0, 1], point: [0, 0, 0], turn: [0, 0, 0], joint: { ...this.saved.joint } };
    this.put(c, dir === 'free' ? normalOfTurn(c.turn) : [...AXIS_OF[dir]], 0);
    this.cuts.push(c);
    this.selected = this.cuts.length - 1;
    this.edited();
    this.host.status(dir === 'free'
      ? `Cut ${this.cuts.length}, a free cut: turn it on its rings (5° steps), slide it by its yellow middle, or type its angles in the card.`
      : `Cut ${this.cuts.length}, across ${dir.toUpperCase()}: drag its arrow or the plane to slide it along ${dir.toUpperCase()}, or type where in the card.`);
  }

  /** Add a level free cut through the point picked on the model. */
  addAt(point: THREE.Vector3): void {
    if (!this.host.source()) return;
    this.add('free');
    const c = this.sel();
    if (!c) return;
    this.put(c, c.normal, this.offsetOf({ ...c, point: point.toArray() as V3 }));
    this.edited();
    this.host.status('Move or turn the cut, then choose Cut it.');
  }

  private remove(i: number) {
    this.cuts.splice(i, 1);
    if (this.selected === i) this.selected = -1;
    else if (this.selected > i) this.selected--;
    this.edited();
  }

  private setJoint(patch: Partial<Joint>) {
    const c = this.sel();
    if (!c) return;
    c.joint = { ...c.joint, ...patch };
    // new cuts take the joint set last (not where it was placed by hand)
    this.saved.joint = { ...c.joint, sites: undefined };
    this.remember();
    this.render();
    this.host.changed();
  }

  private pick() {
    if (this.planes.picking) { this.planes.picking = null; this.render(); return; }
    if (!this.sel()) return;
    this.setShow('model');
    this.planes.picking = (point) => {
      const c = this.sel();
      if (!c) return;
      this.put(c, c.normal, this.offsetOf({ ...c, point: point.toArray() as V3 }));
      this.edited();
      this.host.status(`Cut ${this.selected + 1} goes through the point picked now.`);
    };
    this.render();
    this.host.status('Click the model where the cut should go through.');
  }

  /** A cut moved, came or went: the planes show again, over the model. */
  private edited(quick = false) {
    if (this.showing !== 'model' && this.pieces) this.setShow('model');
    this.render(quick);
    if (!quick) this.host.changed();
  }

  // ---------- showing it ----------
  /** The tab shown or left: the planes, the card and the pieces show only on it. */
  setActive(on: boolean): void {
    this.active = on;
    if (!on) this.planes.picking = null;
    if (on && this.view) {
      const s = this.host.source();
      const p = s ? JSON.stringify(s.palette) : '';
      if (p !== this.palette) { this.palette = p; this.view.view.dropLooks(); }
    }
    this.render();
  }

  private setShow(how: 'model' | 'pieces' | 'painted') {
    this.showing = how;
    if (how !== 'model') this.planes.picking = null;
    this.render();
  }

  /** The pieces in the view, made again when the model or its paint changed. */
  private piecesView(): PiecesView | null {
    const pieces = this.pieces;
    const s = this.host.source();
    if (!pieces || !s) { this.dropView(); return null; }
    const key = `${s.key}:${s.edits}`;
    if (this.view?.key !== key) {
      this.dropView();
      this.palette = JSON.stringify(s.palette);
      const view = new PiecesView(pieces.map((p) => p.model.mesh), (i) => this.lookOf(i));
      this.host.stage.extras.add(view.object);
      this.view = { key, view };
    }
    return this.view.view;
  }

  private dropView() {
    this.view?.view.dispose();
    this.view = null;
  }

  private applyShow() {
    const stage = this.host.stage;
    const want = this.active && this.showing !== 'model' && !!this.pieces;
    const view = want ? this.piecesView() : this.view?.view ?? null;
    const shown = want && !!view;
    const spread = Number($<HTMLInputElement>('cut-spread').value) || 0;
    stage.content.visible = !shown;
    if (view) {
      view.object.visible = shown;
      if (shown) { view.show(this.showing === 'painted' ? 'painted' : 'pieces'); view.spread(spread); }
    }
    stage.setPlateVisible(!shown || spread < 0.01);
    // the model's own Textures | Paint switch does nothing to the pieces
    $('look').style.visibility = shown ? 'hidden' : '';
    this.planes.visible = this.active && !shown && !!this.host.source();
    stage.render();
  }

  /** Everything on the tab as it is now. `quick`: only what a drag changes. */
  render(quick = false): void {
    const s = this.host.source();
    const b = this.bounds();
    if (this.selected >= this.cuts.length) this.selected = -1;
    this.planes.set(this.cuts, this.selected, b?.size ?? 100);
    this.applyShow();
    $('cut-what').textContent = !s ? 'Open a model first.'
      : s.model.pieces?.length ? `It cuts the cut model again: each of its ${plural(s.model.pieces.length, 'piece')} is cut on its own.`
      : s.watertight ? 'It cuts the edited model (made watertight on Repair), keeping its paint.'
      : 'There is no edited model yet: Cut it makes it watertight first, with the settings on Repair, then cuts it.';
    for (const btn of $('cut-add').querySelectorAll<HTMLButtonElement>('button')) btn.disabled = !s;
    this.renderCard();
    if (!quick) this.renderList();
    else this.renderListText();
    this.renderResult(quick);
    if (!quick) this.updateButtons();
  }

  /** A cut's direction and place in words, for its row. */
  private where(c: Cut): string {
    if (c.dir === 'free') return 'Free cut';
    const b = this.bounds();
    const at = c.point[K[c.dir]];
    return `${c.dir.toUpperCase()} at ${lengthWords(b ? at : 0, mm(b ? at : 0))}`;
  }

  private rowText(c: Cut): string {
    const j = c.joint;
    return `${this.where(c)} · ${JOINT_NAME[j.kind]}${j.kind !== 'flat' ? `, ${lengthWords(j.clearance, j.clearance.toFixed(2), 2)} clearance` : ''}`;
  }

  private renderListText() {
    for (const li of $('cut-list').querySelectorAll<HTMLElement>('li[data-cut]')) {
      const c = this.cuts[Number(li.dataset.cut)];
      const small = li.querySelector('small');
      if (c && small) small.textContent = this.rowText(c);
    }
  }

  private renderList() {
    $('cut-none').classList.toggle('hidden', this.cuts.length > 0);
    $('cut-list').replaceChildren(...this.cuts.map((c, i) => {
      const j = c.joint;
      const eye = h('button', {
        type: 'button', class: 'icon cut-row-eye', 'aria-pressed': String(!c.hidden), 'aria-label': `${c.hidden ? 'Show' : 'Hide'} the plane of cut ${i + 1}`,
        title: c.hidden ? 'Hidden in the view: click to show its plane (it is still cut)' : 'Hide its plane in the view (it is still cut)',
        onclick: (e: Event) => { e.stopPropagation(); c.hidden = !c.hidden; this.render(); },
      }, icon(c.hidden ? 'eyeOff' : 'eye', 18));
      const li = h('li', { role: 'option', 'aria-selected': String(i === this.selected), class: [i === this.selected ? 'selected' : '', c.hidden ? 'off' : ''].filter(Boolean).join(' ') || undefined, 'data-cut': String(i), 'data-dir': c.dir },
        h('span', { class: 'cut-row-name' }, h('span', null, `Cut ${i + 1}`), h('small', null, this.rowText(c))),
        h('span', { class: 'cut-row-joint', title: `${JOINT_NAME[j.kind]} joint`, 'aria-hidden': 'true' }, icon(JOINT_ICON[j.kind], 18)),
        eye,
        h('button', { type: 'button', class: 'icon cut-row-remove', title: 'Take this cut away', 'aria-label': `Take cut ${i + 1} away`, onclick: (e: Event) => { e.stopPropagation(); this.remove(i); } }, icon('close', 16)));
      li.onclick = () => { this.selected = i; this.render(); };
      return li;
    }));
  }

  /** The chosen cut's card over the view. */
  private renderCard() {
    const c = this.sel();
    this.card.show(this.active && c ? `Cut ${this.selected + 1}` : null);
    if (!c) return;
    const b = this.bounds();
    const free = c.dir === 'free';
    for (const btn of $('cut-dir').querySelectorAll<HTMLButtonElement>('button')) {
      const on = btn.dataset.dir === c.dir;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    // the position: where on its axis, or how far from the middle the way it faces
    const pos = $<HTMLInputElement>('cut-position'), posNum = $<HTMLInputElement>('cut-position-num');
    const half = this.halfOf(c.normal), off = this.offsetOf(c);
    const step = Math.max(0.1, Math.round((half / 100) * 10) / 10);
    let lo = -half, hi = half, at = off;
    if (c.dir !== 'free' && b) { const k = K[c.dir]; lo = b.lo[k]; hi = b.hi[k]; at = c.point[k]; }
    pos.min = String(lo); pos.max = String(hi); pos.step = String(step); pos.value = String(at);
    posNum.step = String(step);
    if (document.activeElement !== posNum) posNum.value = mm(at);
    fill(pos);
    $('cut-position-label').textContent = free ? 'Along the way it faces' : `${c.dir.toUpperCase()} at`;
    $('cut-position-row').title = free ? 'How far from the middle of the model, the way the cut faces: drag the yellow middle or the plane, or type it' : `Where on ${c.dir.toUpperCase()} the cut is: drag its arrow or the plane, or type it`;
    $('cut-angles').classList.toggle('hidden', !free);
    if (free) for (const [i, a] of (['x', 'y', 'z'] as const).entries()) {
      const el = $<HTMLInputElement>(`cut-turn-${a}`);
      if (document.activeElement !== el) el.value = String(Math.round(c.turn[i] * 10) / 10);
    }
    const pick = $<HTMLButtonElement>('cut-pick');
    pick.lastChild!.textContent = this.planes.picking ? 'Click the model… (Esc stops)' : 'Pick a point';
    pick.classList.toggle('on', !!this.planes.picking);
    const j = c.joint;
    for (const btn of $('cut-joint').querySelectorAll<HTMLButtonElement>('button')) {
      const on = btn.dataset.joint === j.kind;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    $('cut-joint-about').textContent = JOINT_ABOUT[j.kind];
    const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);
    const roundOnes = j.kind === 'pegs' || j.kind === 'dowels';
    show('cut-joint-fold', j.kind !== 'flat');
    show('cut-clearance-row', j.kind !== 'flat');
    show('cut-diameter-row', roundOnes);
    show('cut-magnet-d-row', j.kind === 'magnets');
    show('cut-magnet-h-row', j.kind === 'magnets');
    show('cut-depth-row', roundOnes || j.kind === 'key');
    show('cut-count-row', roundOnes || j.kind === 'magnets');
    show('cut-hand-row', roundOnes || j.kind === 'magnets');
    $('cut-hand-note').textContent = j.sites ? `${j.sites.length} placed by hand` : '';
    $<HTMLButtonElement>('cut-hand').disabled = !this.host.source() || this.host.jobs.busy;
    $<HTMLSelectElement>('cut-count').disabled = !!j.sites;
    show('cut-flip-row', j.kind === 'pegs' || j.kind === 'key');
    show('cut-print-dowels-row', j.kind === 'dowels');
    show('cut-joint-all-row', this.cuts.length > 1);
    $('cut-diameter-label').textContent = j.kind === 'dowels' ? 'Dowel diameter' : 'Peg diameter';
    $('cut-diameter-row').title = j.kind === 'dowels' ? '1.75 mm takes filament as dowels; 3 or 5 mm suits metal pins' : 'The holes are this plus twice the clearance';
    $('cut-depth-label').textContent = j.kind === 'key' ? 'Key height' : 'Depth into each piece';
    $('cut-flip-label').textContent = j.kind === 'key' ? 'The tongue on the other side' : 'Pegs on the other side';
    $('cut-flip-row').title = 'Normally on the side the arrow points to';
    const value = (id: string, v: number) => { const el = $<HTMLInputElement>(id); if (document.activeElement !== el) el.value = String(v); };
    value('cut-clearance', j.clearance); value('cut-diameter', j.diameter); value('cut-magnet-d', j.magnetDiameter); value('cut-magnet-h', j.magnetHeight); value('cut-depth', j.depth);
    $<HTMLSelectElement>('cut-count').value = String(j.count);
    $<HTMLInputElement>('cut-flip').checked = j.flip;
    $<HTMLInputElement>('cut-print-dowels').checked = j.printDowels;
  }

  /** The selected cut laid flat, its pegs, dowels or magnets placed by hand there. */
  async placeByHand(): Promise<void> {
    const s = this.host.source(), c = this.sel(), i = this.selected;
    if (!s || !c || this.host.jobs.busy) return;
    const j = c.joint;
    const what = j.kind === 'magnets' ? 'magnet' : j.kind === 'dowels' ? 'dowel' : 'peg';
    this.host.progress(s.watertight ? 'Laying the cut flat…' : 'Making it solid to cut…', 0.01, () => this.host.jobs.cancel());
    this.host.changed();
    let section;
    try {
      const pieces = s.model.pieces?.length ? s.model.pieces : null;
      section = await this.host.jobs.section(`${s.key}:${pieces ? 'pieces' : s.watertight ? 'solid' : s.sheet}`, s.model.faceGroup, s.watertight, s.sheet, { normal: c.normal, point: c.point, joint: { ...j, sites: undefined } }, this.wall(), (f, m) => this.host.progress(m, f), pieces);
    } catch (e) {
      this.host.status(e instanceof Cancelled ? 'Stopped.' : `The cut couldn't be laid flat: ${errorText(e)}`);
      return;
    } finally {
      this.host.progress(null);
      this.host.changed();
    }
    if (!section.outline.length) { this.host.status(`Cut ${i + 1} doesn't go through the model.`); return; }
    const sites = await placeByHand({ title: `Cut ${i + 1}, laid flat`, section, sites: j.sites ?? null, what, diameter: j.kind === 'magnets' ? j.magnetDiameter : j.diameter });
    if (sites === undefined || this.cuts[i] !== c) return;
    c.joint = { ...c.joint, sites: sites ?? undefined };
    this.render();
    this.host.changed();
    this.host.status(sites ? `Cut ${i + 1} has ${plural(sites.length, what)} placed by hand: Cut it makes them.` : `Cut ${i + 1}'s ${what}s are placed for you again.`);
  }

  private request(): CutSettings {
    return { cuts: this.cuts.map((c) => ({ normal: c.normal, point: c.point, joint: { ...c.joint } })), wall: this.wall() };
  }

  /** `quick`: the piece list is as it was (only the buttons change while a cut moves). */
  private renderResult(quick = false) {
    const pieces = quick ? null : this.pieces;
    if (quick) return;
    $('cut-result').classList.toggle('hidden', !pieces);
    $('cut-run-note').textContent = this.oldPieces && !pieces
      ? 'This project was cut by an older Model Workshop: its pieces were not part of the model. Cut it makes them again, as a step in History.'
      : 'Cut it is a step in History: the pieces become parts of the model, so you can still paint, texture, remesh and repair it. Undo takes it back.';
    if (!pieces) return;
    for (const btn of $('cut-show').querySelectorAll<HTMLButtonElement>('button')) btn.classList.toggle('active', btn.dataset.show === this.showing);
    const painted = !!this.host.source()?.paint;
    $('cut-show-painted').textContent = painted ? 'Paint' : 'Textures';
    $('cut-show-painted').title = painted ? 'Each piece in its paint' : 'Each piece in its textures and colours';
    fill($<HTMLInputElement>('cut-spread'));
    const n = pieces.filter((p) => p.kind === 'piece').length, dowels = pieces.length - n;
    $('piece-list').replaceChildren(
      h('li', { class: 'muted' }, h('span', null, `${plural(n, 'piece')}${dowels ? ` and ${plural(dowels, 'dowel')}` : ''}`), h('span', { class: 'vol' }, `${cm3(pieces.reduce((a, p) => a + p.volume, 0))} cm³ in all`)),
      ...pieces.map((p, i) => h('li', { 'data-piece': String(i), 'data-kind': p.kind },
        h('i', { class: 'piece-swatch', style: { background: pieceColour(i) } }),
        h('span', null, p.name, h('small', null, `${sizeText(sizeOf(p.model.mesh.positions))} · ${plural(p.model.mesh.triangles.length / 3, 'triangle')}`)),
        h('span', { class: 'vol' }, `${cm3(p.volume)} cm³`))));
    $('cut-notes').replaceChildren(...this.notes.map((t) => h('li', null, t)));
  }

  private updateButtons() {
    const s = this.host.source();
    const run = $<HTMLButtonElement>('cut-run');
    run.disabled = !s || !this.cuts.length || this.host.jobs.busy;
    run.textContent = this.cuts.length > 1 ? `Cut it with ${plural(this.cuts.length, 'plane')}` : 'Cut it';
  }

  /** What Fit in view frames: the pieces while they are shown (spread apart they reach further than the model). */
  frameBox(): THREE.Box3 | null {
    const v = this.view?.view;
    if (!v || !v.object.visible) return null;
    return new THREE.Box3().setFromObject(v.object);
  }

  // ---------- cutting ----------
  /** The pieces of the model shown, when it is cut: each part a piece, with the paint it has now (for saving them, the plate, and the view). */
  get pieces(): CutPieceOut[] | null {
    const s = this.host.source();
    const info = s?.model.pieces;
    if (!s || !info?.length) { this.cache = null; return null; }
    const key = `${s.key}:${s.edits}`;
    if (this.cache?.key === key) return this.cache.pieces;
    const m = s.model;
    const paint = s.paint ? { colour: s.paint.faceMaterial, codes: s.paint.codes } : null;
    const pieces = partsIn(m.faceGroup).filter((g) => info[g]).map((g) => {
      const p = info[g];
      const model = pieceOf({ mesh: { positions: Float32Array.from(m.mesh.positions), triangles: Uint32Array.from(m.mesh.triangles) }, uvs: m.uvs, vertexColours: m.vertexColours, faceMaterial: m.faceMaterial, faceGroup: m.faceGroup }, g, paint);
      return { name: m.groupNames?.[g] || p.name, kind: p.kind, model, faces: p.faces, ...(p.axis ? { axis: p.axis } : {}), volume: volumeOf(model.mesh) };
    });
    this.cache = { key, pieces };
    return pieces;
  }
  get painted(): boolean { return !!this.pieces && !!this.host.source()?.paint; }

  /** The cuts as they are, for Cut it. */
  private made(): CutAsMade[] {
    return this.cuts.map((c) => ({ dir: c.dir, normal: [...c.normal] as V3, point: [...c.point] as V3, ...(c.dir === 'free' ? { turn: [...c.turn] as V3 } : {}), joint: { ...c.joint } }));
  }

  /** Cuts the model with the planes as they are: a step in History. */
  async run(): Promise<boolean> {
    const s = this.host.source();
    if (!s || !this.cuts.length || this.host.jobs.busy) return false;
    this.planes.picking = null;
    $<HTMLButtonElement>('cut-run').disabled = true;
    const notes = await this.host.cut(this.request(), this.made());
    this.render();
    this.host.changed();
    return !!notes;
  }

  /** The planes as they are (for Undo of a Cut step to put back). */
  planesState(): CutPlanesState {
    return { cuts: this.cuts.map((c) => ({ ...c, normal: [...c.normal] as V3, point: [...c.point] as V3, turn: [...c.turn] as V3, joint: { ...c.joint } })), selected: this.selected };
  }

  /** Puts the planes back as `planesState` gave them. */
  setPlanes(state: CutPlanesState): void {
    this.cuts = state.cuts.map((c) => ({ ...c, normal: [...c.normal] as V3, point: [...c.point] as V3, turn: [...c.turn] as V3, joint: { ...c.joint } }));
    this.selected = Math.min(state.selected, this.cuts.length - 1);
    this.render();
  }

  /** A Cut step was made with the planes: they go (Undo brings them back), and the pieces show. */
  cutDone(notes: string[]): void {
    this.notes = notes.slice();
    this.oldPieces = false;
    this.cuts = [];
    this.selected = -1;
    this.showing = 'pieces';
    this.cache = null;
    this.render();
  }

  /** The cuts, for a project (the pieces are the model's parts, kept with it). */
  state(): ProjectCut {
    return {
      cuts: this.cuts.map((c) => ({ normal: [...c.normal] as V3, point: [...c.point] as V3, joint: { ...c.joint }, dir: c.dir, ...(c.dir === 'free' ? { turn: [...c.turn] as V3 } : {}), ...(c.hidden ? { hidden: true } : {}) })),
      selected: this.selected,
      showing: this.showing,
      result: null,
    };
  }

  /** The cuts of a project opened. Pieces kept by an older one (a separate set then) are not brought back: Cut it makes them part of the model. */
  restore(state: ProjectCut): void {
    this.reset();
    this.cuts = state.cuts.map((c) => cutOf(c));
    this.selected = Math.min(state.selected, this.cuts.length - 1);
    this.oldPieces = !!state.result?.pieces?.length && !this.host.source()?.model.pieces?.length;
    this.showing = state.showing ?? 'pieces';
    this.render();
    this.host.changed();
  }

  /** Piece i in its paint (or its textures, when the model has none). */
  private lookOf(i: number) {
    const s = this.host.source();
    const p = this.pieces?.[i];
    const palette = s?.palette ?? [[236, 236, 232]];
    if (p?.model.paint) {
      const v = new PaintView(p.model.mesh, palette);
      v.restore(p.model.paint.colour, p.model.paint.codes);
      return { object: v.object, dispose: () => v.dispose() };
    }
    const m = p!.model;
    const model: ImportedModel = { name: p!.name, format: 'piece', mesh: m.mesh, uvs: m.uvs, vertexColours: m.vertexColours, faceMaterial: m.faceMaterial, faceGroup: m.faceGroup, materials: s?.model.materials ?? [], units: 'mm', notes: [] };
    const v = new TexturedView(model, s?.looks ?? []);
    return { object: v.object, dispose: () => v.dispose() };
  }

  /** A new model is open: its cuts start afresh. */
  reset(): void {
    this.cuts = [];
    this.selected = -1;
    this.notes = [];
    this.oldPieces = false;
    this.cache = null;
    this.dropView();
    this.box = null;
    this.planes.picking = null;
    this.render();
    this.host.changed();
  }

  // ---------- saving ----------
  /**
   * Saves every piece, laid flat to print unless that is turned off: each to
   * its own file in a new folder `<name>_pieces` (a zip of it in a browser),
   * or all in one file, each piece its own object, side by side on the plate.
   * A painted 3MF, a 3MF split by colour or an STL; `baked`: a painted 3MF's
   * paint cut into triangles of its own. The pieces are the cut model's parts
   * with the paint it has now.
   */
  async save(format: PieceFormat, name: string, options: { thumbnail: boolean; depth: number; baked?: boolean; oneFile?: boolean }): Promise<string | null> {
    const all = this.pieces;
    const s = this.host.source();
    if (!all || !s) return null;
    const flat = $<HTMLInputElement>('export-flat').checked;
    const palette = s.palette, names = s.names;
    // each piece as it is saved: turned to print, with its paint
    const pieces = all.map((p) => {
      const mesh: IndexedMesh = { positions: flat ? printPose({ mesh: p.model.mesh, kind: p.kind, faces: p.faces, axis: p.axis }) : p.model.mesh.positions, triangles: p.model.mesh.triangles };
      const paint = p.model.paint ? new PaintModel(mesh) : null;
      paint?.restore(p.model.paint!.colour, p.model.paint!.codes);
      return { name: p.name, mesh, paint };
    });
    const painted = (p: (typeof pieces)[number]): PaintedObject => {
      if (p.paint && options.baked) { const b = p.paint.baked(); return { name: p.name, mesh: b.mesh, codes: [], faceMaterial: b.faceMaterial }; }
      return { name: p.name, mesh: p.mesh, codes: p.paint ? p.paint.paintCodes() : [], faceMaterial: p.paint?.faceMaterial };
    };
    const split = async (p: (typeof pieces)[number], warnings: string[]) => {
      const baked = p.paint ? p.paint.baked() : { mesh: p.mesh, faceMaterial: new Uint8Array(p.mesh.triangles.length / 3) };
      const out = await this.host.jobs.split(baked.mesh, baked.faceMaterial, palette.length, { depth: options.depth });
      warnings.push(...out.warnings.map((w) => `${p.name}: ${w}`));
      return out.parts.map((q) => ({ name: `Colour ${q.material + 1}`, mesh: q.mesh, colour: q.material }));
    };
    const how = flat ? 'each laid flat on a cut face to print (dowels on end)' : 'each turned as it is in the model';
    const warnings: string[] = [];
    if (options.oneFile) {
      // every piece its own object, side by side on the plate
      const offsets = layOut(pieces.map((p) => p.mesh), 5);
      const file = `${name}_pieces${format === 'split' ? ' by colour' : ''}.${format === 'stl' ? 'stl' : '3mf'}`;
      let bytes: Uint8Array[];
      this.host.progress(`Writing ${file}…`, 0.2);
      await frame();
      try {
        if (format === 'stl') bytes = [stl(mergeMeshes(pieces.map((p, i) => ({ mesh: p.mesh, offset: offsets[i] }))), name)];
        else {
          const thumb = options.thumbnail ? await this.thumbnailOfAll(pieces, offsets, palette) : null;
          if (format === '3mf') bytes = await objects3mf(`${name} pieces`, pieces.map((p, i) => ({ ...painted(p), offset: offsets[i] })), palette, { names, thumbnail: thumb });
          else {
            const groups: PartGroup[] = [];
            for (const [i, p] of pieces.entries()) {
              this.host.progress(`Splitting ${p.name.toLowerCase()} by colour…`, 0.2 + (0.7 * i) / pieces.length);
              await frame();
              groups.push({ name: p.name, parts: await split(p, warnings), offset: offsets[i] });
            }
            bytes = await groups3mf(`${name} pieces`, groups, palette, { names, thumbnail: thumb });
          }
        }
      } finally {
        this.host.progress(null);
      }
      let place: string | null = file;
      if (desktop) place = await saveFile(file, join(bytes));
      else download(file, bytes);
      if (!place) return null;
      this.host.status(`Saved ${place}.`);
      return `${plural(pieces.length, 'piece')} in ${file}, each its own object, side by side ${lengthWords(5, 5, 0)} apart, ${how}.` + (warnings.length ? ` ${warnings.join('; ')}.` : '');
    }
    const folder = `${name}_pieces`;
    let where: { folder: string } | null = null;
    if (desktop) {
      const parent = await pickFolder(`Save the ${plural(pieces.length, 'piece')} in (a new folder ${folder} is made there)`);
      if (!parent) return null;
      where = { folder: await makeFolder(parent, folder) };
    }
    const zip = desktop ? null : new ZipWriter();
    const ext = format === 'stl' ? 'stl' : '3mf';
    const files: string[] = [];
    try {
      for (const [i, p] of pieces.entries()) {
        const file = `${name}_${p.name.toLowerCase().replace(/\s+/g, '')}${format === 'split' ? ' by colour' : ''}.${ext}`;
        this.host.progress(`Writing ${file}…`, i / pieces.length);
        await frame();
        let bytes: Uint8Array[];
        const stem = `${name} ${p.name.toLowerCase()}`;
        if (format === 'stl') bytes = [stl(p.mesh, stem)];
        else {
          const thumb = options.thumbnail ? await this.thumbnailOf(p.mesh, p.paint, palette) : null;
          if (format === '3mf') bytes = await objects3mf(stem, [{ ...painted(p), name: stem }], palette, { names, thumbnail: thumb });
          else bytes = await parts3mf(stem, await split(p, warnings), palette, thumb, names);
        }
        if (where) await writeFile(where.folder, file, join(bytes));
        else await zip!.add(`${folder}/${file}`, bytes, format !== 'stl'); // a 3MF is a zip already
        files.push(file);
      }
      if (zip) download(`${folder}.zip`, zip.finish(), 'application/zip');
    } finally {
      this.host.progress(null);
    }
    const place = where ? where.folder : `${folder}.zip`;
    this.host.status(`Saved ${plural(files.length, 'file')} in ${place}.`);
    return `${plural(files.length, 'file')} in ${place}, ${flat ? how : 'each where it is in the model'}.` + (warnings.length ? ` ${warnings.join('; ')}.` : '');
  }

  /** A picture of all the pieces side by side, as saved in one file. */
  private async thumbnailOfAll(pieces: { mesh: IndexedMesh; paint: PaintModel | null }[], offsets: number[][], palette: RGB[]): Promise<Uint8Array | null> {
    const mesh = mergeMeshes(pieces.map((p, i) => ({ mesh: p.mesh, offset: offsets[i] })));
    let paint: PaintModel | null = null;
    if (pieces.some((p) => p.paint)) {
      const colour = new Uint8Array(mesh.triangles.length / 3);
      const codes = new Map<number, string>();
      let at = 0;
      for (const p of pieces) {
        if (p.paint) { colour.set(p.paint.faceMaterial, at); for (const [f, c] of p.paint.codes) codes.set(at + f, c); }
        at += p.mesh.triangles.length / 3;
      }
      paint = new PaintModel(mesh);
      paint.restore(colour, codes);
    }
    return this.thumbnailOf(mesh, paint, palette, 512);
  }

  /** A small picture of a piece as it is saved, for the slicer's file list. */
  private async thumbnailOf(mesh: IndexedMesh, paint: PaintModel | null, palette: RGB[], size = 256): Promise<Uint8Array | null> {
    let object: THREE.Object3D, dispose: () => void;
    if (paint) {
      const v = new PaintView(mesh, palette);
      v.restore(paint.faceMaterial, paint.codes);
      object = v.object; dispose = () => v.dispose();
    } else {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      g.setIndex(new THREE.BufferAttribute(mesh.triangles, 1));
      const m = new THREE.MeshStandardMaterial({ color: hex(palette[0] ?? [236, 236, 232]), flatShading: true, roughness: 0.75 });
      object = new THREE.Mesh(g, m); dispose = () => { g.dispose(); m.dispose(); };
    }
    try { return await this.host.stage.thumbnail(size, object); } finally { dispose(); }
  }
}

/** Hands the browser a file to save. */
function download(name: string, parts: Uint8Array[], type?: string) {
  const url = URL.createObjectURL(new Blob(parts as BlobPart[], type ? { type } : undefined));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The coloured part of a slider's track. */
function fill(r: HTMLInputElement) {
  const min = Number(r.min), max = Number(r.max);
  r.style.setProperty('--fill', `${((Number(r.value) - min) / (max - min || 1)) * 100}%`);
}
