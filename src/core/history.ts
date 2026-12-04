// History: one list of what was done to the work, in the order it was done
// (painting, posing, resizing, repairing, remeshing, cutting...), the way
// Undo and Redo walk it. The page keeps the steps themselves (what each
// needs to be undone and done again); this keeps their order and how many
// of them are done, and the steps a project remembers by name only. Pure.

/**
 * Steps in the order they were done, the first `done` of them done and the
 * rest undone (Redo does them again, in order). Doing something new after
 * an Undo lets the undone steps go, as in any editor.
 */
export class Timeline<T> {
  private list: T[] = [];
  private count = 0;

  /** every step kept, oldest first */
  get steps(): readonly T[] { return this.list; }
  /** how many of them are done */
  get done(): number { return this.count; }
  get length(): number { return this.list.length; }

  /** A step just done; returns the undone steps it let go. */
  push(step: T): T[] {
    const gone = this.list.splice(this.count);
    this.list.push(step);
    this.count = this.list.length;
    return gone;
  }

  /** The step Undo takes back next, or null. */
  lastDone(): T | null { return this.count > 0 ? this.list[this.count - 1] : null; }
  /** The step Redo does next, or null. */
  nextUndone(): T | null { return this.count < this.list.length ? this.list[this.count] : null; }
  /** The last done step was undone. */
  back(): void { if (this.count > 0) this.count--; }
  /** The next undone step was done again. */
  forward(): void { if (this.count < this.list.length) this.count++; }

  /** Takes a step out of the list (one that can no longer be done or undone); true when it was there. */
  remove(step: T): boolean {
    const i = this.list.indexOf(step);
    if (i < 0) return false;
    this.list.splice(i, 1);
    if (i < this.count) this.count--;
    return true;
  }

  /** Takes the oldest `n` steps out of the list (they can't be undone any more) and returns them. */
  dropOldest(n: number): T[] {
    const k = Math.max(0, Math.min(n, this.list.length));
    const gone = this.list.splice(0, k);
    this.count = Math.max(0, this.count - k);
    return gone;
  }

  /** Empties the list (another model); returns what was in it. */
  clear(): T[] {
    const gone = this.list;
    this.list = [];
    this.count = 0;
    return gone;
  }

  /**
   * How to get to having the first `done` steps done: how many Undos (a
   * negative number) or Redos (positive). 0 when it is there already.
   */
  moveTo(done: number): number {
    const want = Math.max(0, Math.min(this.list.length, Math.round(done)));
    return want - this.count;
  }
}

/**
 * A step remembered by name: one a project kept (done before it was opened)
 * or one too far back to undo. `icon` names the app's icon for it; `at` is
 * when it was done (ms since 1970; absent when not known); `clean` is the
 * places, in the model's list of repairs, of the repairs it added, so its ×
 * can take them away.
 */
export interface SavedStep { label: string; icon: string; at?: number; clean?: number[] }

/** at most this many steps kept by name with a project */
export const SAVED_STEPS = 300;
const LABEL_MAX = 160;

/** The steps a project kept (`page.history`), checked; anything else gives none. */
export function checkSavedSteps(raw: unknown): SavedStep[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedStep[] = [];
  for (const r of raw.slice(-SAVED_STEPS)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.label !== 'string' || typeof o.icon !== 'string') continue;
    const step: SavedStep = { label: o.label.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX), icon: o.icon.slice(0, 40) };
    if (typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0) step.at = o.at;
    if (Array.isArray(o.clean) && o.clean.length && o.clean.length <= 64 && o.clean.every((i) => Number.isInteger(i) && i >= 0)) step.clean = o.clean.slice() as number[];
    if (step.label) out.push(step);
  }
  return out;
}

/** What is known of the work in a project saved before projects kept their history. */
export interface WorkFacts {
  posed: boolean;
  /** the repairs on the model before it was made watertight, in order, each its words and icon */
  repairs: { label: string; icon: string }[];
  /** steps made on the model before it was made watertight (remesh), in order */
  before: { label: string; icon: string }[];
  watertight: boolean;
  /** steps made on the watertight model (repairs, cuts, remesh), in order */
  after: { label: string; icon: string }[];
  painted: boolean;
}

/**
 * The steps of a project saved before projects kept their history, in the
 * order they must have been done: posed, repaired, remeshed, made watertight,
 * then what was done on that. Painting is listed last, as when it was done
 * is not known.
 */
export function stepsFromFacts(f: WorkFacts): SavedStep[] {
  const out: SavedStep[] = [];
  if (f.posed) out.push({ label: 'Posed', icon: 'pose' });
  f.repairs.forEach((r, i) => out.push({ label: r.label, icon: r.icon, clean: [i] }));
  for (const r of f.before) out.push({ ...r });
  if (f.watertight) out.push({ label: 'Made watertight', icon: 'watertight' });
  for (const r of f.after) out.push({ ...r });
  if (f.painted) out.push({ label: 'Painted', icon: 'paint' });
  return out;
}
