// What the Pose and Clean tabs keep of the open model (its model as imported,
// with its skeleton, the pose, the attached models and the clean-up steps),
// and the working model made again from it when any of that changes, with
// the paint carried onto it (core/working.ts, core/clean/paint.ts).

import type { ImportedModel } from '../core/model.ts';
import { buildWorking, emptySource, importedFaces, joinAttachments, posedPositions, previewPositions, type Joined, type SourceState, type Working } from '../core/working.ts';
import { carryPaint, type FacePaint, type PaintFaces, type PaintStash } from '../core/clean/paint.ts';
import type { Pose } from '../core/pose/rig.ts';
import type { ProjectSource } from '../core/project.ts';
import type { Progress } from '../core/clean/finders.ts';
import type { StepRow } from '../core/clean/steps.ts';
import type { Stage } from './stage.ts';
import type { SavedPose } from '../core/pose/saved.ts';

export interface SourceSession {
  /** the model as imported (its vertices as they came), with its skeleton */
  base: ImportedModel;
  state: SourceState;
  /** the working model's faces and where its vertices came from */
  faces: PaintFaces;
  vsrc: Int32Array;
  /** paint of faces a step took out */
  stash: PaintStash;
  /** the model with its attachments, as last joined, and what they were */
  joined: Joined | null;
  joinedKey: string;
  /** poses saved for its skeleton, kept with the project */
  poses: SavedPose[];
}

const attachKey = (s: SourceState) => JSON.stringify(s.attachments.map((a) => [a.id, a.slot, a.place, a.fit]));

/** A session for a model as it came in: `original` is its vertices before the Model tab's turn and size. */
export function freshSession(model: ImportedModel, original: Float32Array): SourceSession {
  const { paint: _paint, ...rest } = model;
  const base: ImportedModel = { ...rest, mesh: { positions: original.slice(), triangles: model.mesh.triangles } };
  return {
    base, state: emptySource(), faces: importedFaces(model.faceGroup), vsrc: Int32Array.from({ length: original.length / 3 }, (_, i) => i),
    stash: new Map(), joined: null, joinedKey: '', poses: [],
  };
}

export const sessionFromProject = (s: ProjectSource): SourceSession => ({ base: s.base, state: s.state, faces: s.faces, vsrc: s.vsrc, stash: s.stash, joined: null, joinedKey: '', poses: s.poses ?? [] });

export const projectOf = (s: SourceSession): ProjectSource => ({ base: s.base, state: s.state, faces: s.faces, vsrc: s.vsrc, stash: new Map(s.stash), poses: s.poses.slice() });

function joinedOf(s: SourceSession, state: SourceState): Joined {
  const key = attachKey(state);
  if (!s.joined || s.joinedKey !== key) { s.joined = joinAttachments(s.base, state.attachments); s.joinedKey = key; }
  return s.joined;
}

/**
 * The working model with `state`, and `paint` (on the working model as it
 * is) carried onto it. `scale` is the print's millimetres per unit of the
 * model. The session takes the new state.
 */
export function rebuild(s: SourceSession, state: SourceState, paint: FacePaint | null, scale: number, progress?: Progress): { working: Working; paint: FacePaint | null; faceMap: Int32Array } {
  const working = buildWorking(s.base, state, { scale, progress, joined: joinedOf(s, state) });
  const faceMap = mapFaces(s.faces, working.faces);
  let carried: FacePaint | null = null;
  if (paint) {
    // codes painted again are split down to a size in millimetres
    const mm = Float32Array.from(working.model.mesh.positions, (v) => v * scale);
    carried = carryPaint(s.faces, paint, working.faces, { positions: mm, triangles: working.model.mesh.triangles }, s.stash);
  }
  delete working.model.paint;
  s.state = state;
  s.faces = working.faces;
  s.vsrc = working.vsrc;
  return { working, paint: carried, faceMap };
}

/** Each of `old`'s faces as a face of `next` (the same face of the model as imported, its corners in the same order), or −1. */
export function mapFaces(old: PaintFaces, next: PaintFaces): Int32Array {
  const at = new Map<number, number>();
  for (let f = 0; f < next.ids.length; f++) at.set(next.ids[f], f);
  const out = new Int32Array(old.ids.length).fill(-1);
  for (let f = 0; f < old.ids.length; f++) {
    const to = at.get(old.ids[f]);
    if (to !== undefined && old.perm[f] === next.perm[to]) out[f] = to;
  }
  return out;
}

/** The working model's vertices in `pose`, without cleaning again: for a bone being turned or an animation playing. */
export function previewOf(s: SourceSession, pose: Pose | null, current: Float32Array): Float32Array {
  const joined = joinedOf(s, s.state);
  const posed = posedPositions(joined, s.base.rig, pose);
  return previewPositions(posed as Float32Array, s.vsrc, current.slice());
}

/**
 * Where the working model's vertices would be had no part been moved by the
 * handles (a `move` step): the model's place on the plate goes by them, so
 * moving one part leaves the others where they are in the view. Null when
 * no part was moved (or `current` is not the session's working model).
 */
export function homePositions(s: SourceSession, current: Float32Array): Float32Array | null {
  if (!s.state.clean.steps.some((op) => op.op === 'move') || s.vsrc.length * 3 !== current.length) return null;
  const joined = joinedOf(s, s.state);
  return previewPositions(posedPositions(joined, s.base.rig, s.state.pose) as Float32Array, s.vsrc, current.slice());
}

/** The heaviest bone of a vertex of the working model, or −1. */
export function boneAt(s: SourceSession, vertex: number): number {
  const joined = s.joined;
  const src = s.vsrc[vertex];
  if (!joined?.joints || !joined.weights || src < 0) return -1;
  let best = -1, w = 0;
  for (let k = 0; k < 4; k++) if (joined.weights[src * 4 + k] > w) { w = joined.weights[src * 4 + k]; best = joined.joints[src * 4 + k]; }
  return best;
}

// ---------- what the tabs share ----------

/** What the Pose and Clean tabs need of the page. */
export interface SourceHost {
  stage: Stage;
  /** the view, where the model is clicked */
  view: HTMLElement;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
  /** the original model open (its vertices placed in millimetres), when it is shown; null otherwise */
  model(): { model: ImportedModel; turn: number[]; scale: number; original: Float32Array } | null;
  /** why the tabs can't change the model now (none open, the edited one shown), or null */
  blocked(): string | null;
  /** the session of the model open, made on first use */
  session(): SourceSession | null;
  /** the original's session as it is, also while the edited model is shown (for its list of steps), or null */
  original?(): SourceSession | null;
  /** the edited model shown, when it was cut on Cut (its pieces are its parts, listed in Scene), else null */
  cutModel?(): { model: ImportedModel; pieces: NonNullable<ImportedModel['pieces']> } | null;
  /** the paint on the working model, or null when it has none */
  paint(): FacePaint | null;
  /** shows the working model made again, with this paint */
  /** `faceMap`: each old face's new face (−1 when it went, or its corners came in another order), for the stamps */
  apply(model: ImportedModel, paint: FacePaint | null, faceMap?: Int32Array): void | Promise<void>;
  /** the working model's vertices moved, for a moment (a preview) */
  preview(positions: Float32Array): void;
  /** the model is about to be made again (`what`), so the step can be undone */
  before?(what: string): void;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Makes the working model again for the tabs, and tells them when it changed. */
export class SourceControl {
  /** what each clean-up step did when the model was last made */
  rows: StepRow[] | null = null;
  private listeners: (() => void)[] = [];
  private busy = false;
  readonly host: SourceHost;
  constructor(host: SourceHost) { this.host = host; }

  onChange(f: () => void): void { this.listeners.push(f); }
  changed(): void { for (const f of this.listeners) f(); }

  /** Makes the model again with `state`: true when it was. */
  async commit(state: SourceState, what: string): Promise<boolean> {
    const s = this.host.session(), m = this.host.model();
    if (!s || !m || this.busy) return false;
    this.busy = true;
    this.host.before?.(what);
    this.host.progress(`${what}…`, 0.2);
    await nextFrame();
    try {
      const { working, paint, faceMap } = rebuild(s, state, this.host.paint(), m.scale);
      this.rows = working.rows;
      await this.host.apply(working.model, paint, faceMap);
    } catch (e) {
      this.host.status(`${what}: ${errorText(e)}`);
      return false;
    } finally {
      this.busy = false;
      this.host.progress(null);
    }
    this.changed();
    return true;
  }

  /** A new model or project is open. */
  reset(): void { this.rows = null; this.changed(); }
}
