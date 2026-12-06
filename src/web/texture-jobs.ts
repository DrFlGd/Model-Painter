// The page's side of the texture worker: each request a promise, progress
// passed along, and Cancel ending the worker (a fresh one starts with the
// next request, given the model again).

import type { PaintInput, PaintResult, Picture, Progress, Suggestion, TextureSettings } from '../core/texpaint.ts';
import { DEFAULT_SETTINGS } from '../core/texpaint.ts';
import { FINISH_DEFAULTS, type FinishSettings, type RepairOp } from '../core/finish.ts';
import type { FinishedModel } from '../core/finish-map.ts';
import type { CutFace, CutPlane, CutSection, CutSettings, JointReport, PieceInfo } from '../core/cut.ts';
import type { SplitOptions, SplitResult } from '../core/split-colours.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { PhotoView } from '../core/photo/project.ts';
import type { PhotoPaint } from '../core/photo/paint.ts';
import type { Recipe } from '../core/mixing/recipes.ts';
import type { MixEntry, MixOptions } from '../core/mixing/palette.ts';
import type { FinishSource } from '../core/finish-map.ts';
import type { BakedRelief, ColourReliefModel, ReliefClass } from '../core/relief/colour-relief.ts';
import type { DisplaceSettings, Displaced } from '../core/relief/displace.ts';
import type { TextureSettings as PatternSettings, TextureRelief } from '../core/relief/texture-relief.ts';
import type { Lithophane, LithophaneSettings } from '../core/relief/lithophane.ts';
import type { Grid } from '../core/relief/maps.ts';

/** A material's relief map as the file holds it, read in the worker (docs/INTERCHANGE.md §4.2–4.4). */
export interface MapBytes {
  material: number;
  kind: 'normal' | 'height' | 'detailNormal';
  name: string;
  bytes: Uint8Array;
  repeat?: [number, number];
  offset?: [number, number];
  scale?: number;
  midLevel?: number;
  depth?: number;
  strength?: number;
  /** a normal map's green channel as the file states it (docs/INTERCHANGE.md §4.2: OpenGL in a file with the marker); else Displace's `green` setting decides */
  green?: 'opengl' | 'directx';
}

/**
 * A material's map chosen in place of its own for Displace (Dark STL's
 * per-material texture choice): another picture as that material's normal,
 * height or detail normal map, or `map: null` for none.
 */
export interface MapOverride {
  material: number;
  kind: MapBytes['kind'];
  map: Omit<MapBytes, 'material' | 'kind'> | null;
}

/** The model made watertight: the model to show, and what finishing did. */
export interface FinishOutput {
  model: FinishedModel;
  notes: string[];
  /** mm³ */
  volume: number;
  shells: number;
  hollows: number;
  gapVolume: number;
  looseRemoved: number;
  /** a repair (TextureJobs.repair) only: false when it found nothing to do, the model given back as it was */
  changed?: boolean;
  /** a repair only: the model wasn't a clean closed solid, so it was made solid again first (the notes say how) */
  remade?: boolean;
}

export interface FinishPaint { colour: Uint8Array; codes: Map<number, string> }

/** One piece the model was cut into, with the paint, UVs and materials it took from the model. */
export interface CutPieceOut {
  name: string;
  kind: 'piece' | 'dowel';
  model: FinishedModel;
  faces: CutFace[];
  axis?: [number, number, number];
  /** mm³ */
  volume: number;
}

export interface CutOutput {
  pieces: CutPieceOut[];
  notes: string[];
  joints: JointReport[];
  /** of the solid cut, mm³ */
  volume: number;
}

export type Request = { id: number } & (
  | { op: 'decode'; name: string; bytes: Uint8Array }
  | { op: 'setup'; input: PaintInput }
  | { op: 'suggest'; settings: TextureSettings; only?: number[] | null }
  | { op: 'mix-suggest'; settings: TextureSettings; recipes: Recipe[]; options: MixOptions; only?: number[] | null }
  | { op: 'reduce'; material: number; palette: string[]; settings: TextureSettings }
  | { op: 'paint'; settings: TextureSettings; suggestion: Suggestion | null; only?: number[] | null }
  | { op: 'finish'; groups: Uint32Array; paint: FinishPaint | null; settings: FinishSettings; baseMaterial: number }
  | { op: 'repair'; groups: Uint32Array; paint: FinishPaint | null; repair: RepairOp; baseMaterial: number; sheet: number }
  | { op: 'cut'; key: string; groups: Uint32Array; solid: boolean; sheet: number; settings: CutSettings; paint: FinishPaint | null; baseMaterial: number; pieces?: (PieceInfo | null)[] | null }
  | { op: 'split'; mesh: IndexedMesh; faceMaterial: Uint8Array; count: number; options: SplitOptions }
  | { op: 'section'; key: string; groups: Uint32Array; solid: boolean; sheet: number; plane: CutPlane; wall: number; pieces?: (PieceInfo | null)[] | null }
  | { op: 'photo-suggest' | 'photo-paint'; key: string; photos: PhotoView[]; settings: TextureSettings }
  | { op: 'relief-colours'; source: FinishSource; baked: BakedRelief; classes: ReliefClass[]; clearance: number; straighten: number }
  | { op: 'relief-displace'; source: FinishSource; maps: MapBytes[]; settings: Partial<DisplaceSettings>; overrides?: MapOverride[] }
  | { op: 'relief-texture'; source: FinishSource; pattern: Grid; area: Uint8Array | null; settings: Partial<PatternSettings> }
  | { op: 'relief-simplify'; source: FinishSource; target: number; selection?: Uint8Array }
  | { op: 'relief-thickness'; mesh: IndexedMesh }
  | { op: 'relief-lithophane'; picture: Picture; settings: Partial<LithophaneSettings> }
);

type Waiting = { resolve: (v: never) => void; reject: (e: Error) => void; progress?: Progress };

export class Cancelled extends Error { constructor() { super('Stopped'); } }

type Body<R> = R extends unknown ? Omit<R, 'id'> : never;

export class TextureJobs {
  private worker: Worker | null = null;
  private next = 1;
  private waiting = new Map<number, Waiting>();
  private input: PaintInput | null = null;
  private sent = false;

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./texture-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const m = e.data as { id: number; result?: unknown; error?: string; progress?: [number, string] };
      const job = this.waiting.get(m.id);
      if (!job) return;
      if (m.progress) { job.progress?.(m.progress[0], m.progress[1]); return; }
      this.waiting.delete(m.id);
      if (m.error !== undefined) job.reject(new Error(m.error)); else job.resolve(m.result as never);
    };
    w.onerror = (e) => {
      const err = new Error(e.message || 'The texture worker stopped');
      for (const j of this.waiting.values()) j.reject(err);
      this.waiting.clear();
      this.worker?.terminate();
      this.worker = null;
      this.sent = false;
    };
    this.worker = w;
    this.sent = false;
    return w;
  }

  private ask<T>(req: Body<Request>, progress?: Progress, transfer: Transferable[] = []): Promise<T> {
    const w = this.start();
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: never) => void, reject, progress });
      w.postMessage({ ...req, id }, transfer);
    });
  }

  /** Reads a picture file (at most MAX_TEXTURE across). */
  decode(name: string, bytes: Uint8Array): Promise<Picture> {
    return this.ask({ op: 'decode', name, bytes: bytes.slice() });
  }

  /** The model the next requests work on (its mesh at print size, in mm). */
  setModel(input: PaintInput): void { this.input = input; this.sent = false; }

  private async ready() {
    if (!this.input) throw new Error('No model is open');
    this.start();
    if (!this.sent) { this.sent = true; await this.ask({ op: 'setup', input: this.input }); }
  }

  /** The colours that best paint the model's textures; with `only`, those materials' alone (their coverage of those materials' faces). */
  async suggest(settings: Partial<TextureSettings>, progress?: Progress, only?: readonly number[] | null): Promise<Suggestion> {
    await this.ready();
    return this.ask({ op: 'suggest', settings: { ...DEFAULT_SETTINGS, ...settings }, only: only ? [...only] : null }, progress);
  }

  /** The colour mixes that best paint the model's textures (mixing/palette.ts); with `only`, those materials' alone. */
  async mixSuggest(settings: Partial<TextureSettings>, recipes: Recipe[], options: MixOptions, progress?: Progress, only?: readonly number[] | null): Promise<MixEntry[]> {
    await this.ready();
    return this.ask({ op: 'mix-suggest', settings: { ...DEFAULT_SETTINGS, ...settings }, recipes, options, only: only ? [...only] : null }, progress);
  }

  /** One material's texture reduced to the palette, for a preview (it is one material's already). */
  async reduce(material: number, palette: string[], settings: Partial<TextureSettings>): Promise<{ width: number; height: number; labels: Uint8Array }> {
    await this.ready();
    return this.ask({ op: 'reduce', material, palette, settings: { ...DEFAULT_SETTINGS, ...settings } });
  }

  /**
   * Paints the model from its textures. With `only`, those materials' faces
   * alone: the others come back colour 0 with no code, to merge into the
   * paint on the model (core/paint-merge.ts).
   */
  async paint(settings: Partial<TextureSettings>, suggestion: Suggestion | null, progress?: Progress, only?: readonly number[] | null): Promise<PaintResult> {
    await this.ready();
    return this.ask({ op: 'paint', settings: { ...DEFAULT_SETTINGS, ...settings }, suggestion, only: only ? [...only] : null }, progress);
  }

  /** The model made watertight (finish.ts), its paint, UVs and materials carried over (finish-map.ts). */
  async finish(groups: Uint32Array, paint: FinishPaint | null, settings: Partial<FinishSettings>, baseMaterial: number, progress?: Progress): Promise<FinishOutput> {
    await this.ready();
    return this.ask({ op: 'finish', groups, paint, settings: { ...FINISH_DEFAULTS, ...settings }, baseMaterial }, progress);
  }

  /**
   * One repair (finish.ts repairSolid) on the model given by setModel, which
   * is watertight already (the finished model), its paint, UVs, materials and
   * parts (`groups`, its faceGroup) carried over as finish carries them. New
   * surfaces of a base or a hollow are in `baseMaterial` and colour 1. `sheet`:
   * open surfaces are made this thick, mm, should the model have to be made
   * solid again first.
   */
  async repair(groups: Uint32Array, repair: RepairOp, paint: FinishPaint | null, baseMaterial: number, progress?: Progress, sheet = FINISH_DEFAULTS.sheet): Promise<FinishOutput> {
    await this.ready();
    return this.ask({ op: 'repair', groups, paint, repair, baseMaterial, sheet }, progress);
  }

  /**
   * The model cut into pieces (cut.ts), each piece's paint, UVs and materials
   * carried over (finish-map.ts), the cut faces and joints in `baseMaterial`
   * and colour 1. The model made solid is kept in the worker under `key`, so
   * cutting the same model again only cuts. `solid`: the model is watertight
   * already (else it is made solid first, open surfaces `sheet` mm thick).
   * `pieces`: the model was cut before, its parts (`groups`) these pieces,
   * each cut on its own so they stay apart.
   */
  async cut(key: string, groups: Uint32Array, solid: boolean, sheet: number, settings: CutSettings, paint: FinishPaint | null, baseMaterial: number, progress?: Progress, pieces: (PieceInfo | null)[] | null = null): Promise<CutOutput> {
    await this.ready();
    return this.ask({ op: 'cut', key, groups, solid, sheet, settings, paint, baseMaterial, pieces }, progress);
  }

  /**
   * The paint split into a solid part per colour (split-colours.ts), in the
   * worker so a big model does not hold the page up. The mesh and colours
   * are copied over, so the caller keeps them.
   */
  split(mesh: IndexedMesh, faceMaterial: Uint8Array, count: number, options: SplitOptions = {}, progress?: Progress): Promise<SplitResult> {
    return this.ask({ op: 'split', mesh: { positions: mesh.positions, triangles: mesh.triangles }, faceMaterial, count, options }, progress);
  }

  /** Where a cut goes through the model made solid (kept under `key`, as for cut), laid flat: where its joints can go. */
  async section(key: string, groups: Uint32Array, solid: boolean, sheet: number, plane: CutPlane, wall: number, progress?: Progress, pieces: (PieceInfo | null)[] | null = null): Promise<CutSection> {
    await this.ready();
    return this.ask({ op: 'section', key, groups, solid, sheet, plane, wall, pieces }, progress);
  }

  /**
   * The colours that best stand for what photos show of the model
   * (photo/paint.ts). `key` names the photos and their cameras: the worker
   * keeps them made ready (their depth passes) while it is the same.
   */
  async photoSuggest(key: string, photos: PhotoView[], settings: Partial<TextureSettings>, progress?: Progress): Promise<Suggestion> {
    await this.ready();
    return this.ask({ op: 'photo-suggest', key, photos, settings: { ...DEFAULT_SETTINGS, ...settings } }, progress);
  }

  /** Paints the triangles the photos see, in the palette the settings give. */
  async photoPaint(key: string, photos: PhotoView[], settings: Partial<TextureSettings>, progress?: Progress): Promise<PhotoPaint> {
    await this.ready();
    return this.ask({ op: 'photo-paint', key, photos, settings: { ...DEFAULT_SETTINGS, ...settings } }, progress);
  }

  // ---------- the Relief tab (core/relief/*): each request carries the model it works on ----------

  /** The colours' (and stamps') heights made real: raised and sunk, inlays cut for the pockets. */
  reliefColours(source: FinishSource, baked: BakedRelief, classes: ReliefClass[], clearance: number, straighten: number, progress?: Progress): Promise<ColourReliefModel> {
    return this.ask({ op: 'relief-colours', source, baked, classes, clearance, straighten }, progress);
  }

  /**
   * Mesh and Displace by the model's own maps (`overrides`: maps chosen in
   * their place, or taken away, per material). Every DisplaceSettings field
   * is passed through: `method` (subdivide or isotropic), `materialStrength`,
   * `green`, `source: 'none'` and the rest.
   */
  displace(source: FinishSource, maps: MapBytes[], settings: Partial<DisplaceSettings>, progress?: Progress, overrides?: MapOverride[]): Promise<Displaced> {
    return this.ask({ op: 'relief-displace', source, maps, settings, overrides }, progress);
  }

  /** A pattern made real over the model, or where `area` (per triangle) is 1. */
  textureRelief(source: FinishSource, pattern: Grid, area: Uint8Array | null, settings: Partial<PatternSettings>, progress?: Progress): Promise<TextureRelief> {
    return this.ask({ op: 'relief-texture', source, pattern, area, settings }, progress);
  }

  /** The model simplified to `target` triangles, its paint borders, UV seams and sharp edges kept. */
  simplify(source: FinishSource, target: number, progress?: Progress, selection?: Uint8Array): Promise<FinishedModel> {
    return this.ask({ op: 'relief-simplify', source, target, selection }, progress);
  }

  /** The wall thickness behind every vertex, mm. */
  thickness(mesh: IndexedMesh, progress?: Progress): Promise<Float64Array> {
    return this.ask({ op: 'relief-thickness', mesh: { positions: mesh.positions, triangles: mesh.triangles } }, progress);
  }

  lithophane(picture: Picture, settings: Partial<LithophaneSettings>, progress?: Progress): Promise<Lithophane> {
    return this.ask({ op: 'relief-lithophane', picture, settings }, progress);
  }

  /** Stops whatever the worker is doing. */
  cancel(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.sent = false;
    for (const j of this.waiting.values()) j.reject(new Cancelled());
    this.waiting.clear();
  }

  get busy(): boolean { return this.waiting.size > 0; }
}
