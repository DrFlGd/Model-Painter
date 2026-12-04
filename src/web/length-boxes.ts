// Number boxes that hold a length show it in the unit chosen in Preferences
// (millimetres or inches, units.ts) and take what is typed in that unit,
// while the code that reads and writes them keeps working in millimetres.
//
// A length box is a number box with "mm" after it (its `.unit`), found when
// the page starts and whenever panels are built (a MutationObserver), or one
// marked by `lengthBox`. Its `value` (and `valueAsNumber`) reads and writes
// millimetres as before; what the box shows is that length in the unit, its
// min, max and step with it, and the "mm" after it says "in". A value the
// code wrote reads back exactly as written (no rounding through inches).
//
// Sizes printers and slicers always give in millimetres keep them: the
// nozzle, the layer height and the purge volume (`data-unit-fixed`).

import { lengthUnit, onLengthUnit, toUnit, fromUnit, type LengthUnit } from './units.ts';

const NATIVE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
const NATIVE_NUMBER = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'valueAsNumber')!;

/** Boxes in millimetres whatever the unit: what printers are always given in. */
const FIXED_IDS = new Set(['nozzle', 'pref-nozzle', 'plan-layer', 'plan-purge']);

interface Box {
  /** the value in mm, as the code last wrote it (or as read from what was typed) */
  mm: string;
  /** what the box showed when `mm` was written, and in which unit */
  shown: string;
  unit: LengthUnit;
  /** its own min, max and step, in mm */
  limits: Record<'min' | 'max' | 'step', string | null>;
  label: HTMLElement | null;
}

const boxes = new WeakMap<HTMLInputElement, Box>();
const marked = new Set<WeakRef<HTMLInputElement>>();

const digits = (u: LengthUnit) => (u === 'in' ? 3 : 4);
/** A length in mm (as text) as the box shows it in `u`. */
function shownOf(mm: string, u: LengthUnit): string {
  if (u === 'mm' || mm.trim() === '' || !Number.isFinite(Number(mm))) return mm;
  const x = toUnit(Number(mm), u);
  // a very small length (Select's 0.01 mm join) keeps two figures rather than showing 0
  if (x !== 0 && Math.abs(x) < 0.01) return String(+x.toPrecision(2));
  return String(+x.toFixed(digits(u)));
}
/** What a box shows in `u`, in mm (as text). */
function mmOf(shown: string, u: LengthUnit): string {
  if (u === 'mm' || shown.trim() === '' || !Number.isFinite(Number(shown))) return shown;
  return String(+fromUnit(Number(shown), u).toFixed(4));
}
/** A step in inches that reads well: 0.0001, 0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5 or 1. */
function niceStep(inches: number): string {
  const steps = [0.0001, 0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1];
  return String(steps.find((s) => s >= inches * 0.6) ?? 1);
}

/** Whether `el` is a length box by its look: a number box with "mm" after it. */
function looksLikeLength(el: HTMLInputElement): boolean {
  if (el.type !== 'number' || el.dataset.unitFixed !== undefined || FIXED_IDS.has(el.id)) return false;
  if (el.dataset.length !== undefined) return true;
  // one box with its "mm" (a row of three boxes sharing one unit says what it is itself)
  const parent = el.parentElement;
  const unit = parent?.querySelector(':scope > .unit');
  return !!unit && unit.textContent?.trim() === 'mm' && parent!.querySelectorAll(':scope > input[type="number"]').length === 1;
}

/** Its min, max and step in the unit chosen now. */
function showLimits(el: HTMLInputElement, b: Box): void {
  const u = lengthUnit();
  for (const k of ['min', 'max', 'step'] as const) {
    const mm = b.limits[k];
    if (mm === null || mm === 'any' || mm === '') continue;
    let v = mm;
    if (u === 'in') {
      const x = toUnit(Number(mm), u);
      v = k === 'step' ? niceStep(x) : String(k === 'min' ? Math.floor(x * 1000) / 1000 : Math.ceil(x * 1000) / 1000);
    }
    el.setAttribute(k, v);
  }
}

/** Shows the box in the unit chosen now. */
function show(el: HTMLInputElement, b: Box): void {
  const u = lengthUnit();
  showLimits(el, b);
  if (b.label) b.label.textContent = u;
  b.unit = u;
  b.shown = shownOf(b.mm, u);
  NATIVE.set!.call(el, b.shown);
}

/** Marks a number box as a length in mm: shown and typed in the unit chosen, read and written in mm. */
export function lengthBox(el: HTMLInputElement, label: HTMLElement | null = null): void {
  if (boxes.has(el)) return;
  const unit = label ?? (el.parentElement?.querySelector<HTMLElement>(':scope > .unit') ?? null);
  const b: Box = {
    mm: NATIVE.get!.call(el) as string, shown: '', unit: 'mm',
    limits: { min: el.getAttribute('min'), max: el.getAttribute('max'), step: el.getAttribute('step') },
    label: label ?? (unit && unit.textContent?.trim() === 'mm' ? unit : null),
  };
  boxes.set(el, b);
  el.dataset.length = '';
  Object.defineProperty(el, 'value', {
    configurable: true,
    get(this: HTMLInputElement) {
      const now = NATIVE.get!.call(this) as string;
      return now === b.shown ? b.mm : mmOf(now, b.unit);
    },
    set(this: HTMLInputElement, v: string) {
      b.mm = String(v);
      b.shown = shownOf(b.mm, b.unit);
      NATIVE.set!.call(this, b.shown);
    },
  });
  Object.defineProperty(el, 'valueAsNumber', {
    configurable: true,
    get(this: HTMLInputElement) { const v = this.value; return v.trim() === '' ? NaN : Number(v); },
    set(this: HTMLInputElement, n: number) { this.value = Number.isFinite(n) ? String(n) : ''; },
  });
  // the code may set min, max or step (in mm) later: kept as the box's own
  for (const k of ['min', 'max', 'step'] as const) {
    Object.defineProperty(el, k, {
      configurable: true,
      get(this: HTMLInputElement) { return b.limits[k] ?? ''; },
      set(this: HTMLInputElement, v: string) { b.limits[k] = String(v); if (v === '') this.removeAttribute(k); else showLimits(this, b); },
    });
  }
  marked.add(new WeakRef(el));
  if (b.unit !== lengthUnit()) show(el, b);
  else if (b.label) b.label.textContent = lengthUnit();
}

/** A box marked as a length no longer is one (its value stays in mm, shown in mm). */
export function plainBox(el: HTMLInputElement): void {
  const b = boxes.get(el);
  if (!b) return;
  const mm = el.value;
  for (const k of ['value', 'valueAsNumber', 'min', 'max', 'step']) delete (el as unknown as Record<string, unknown>)[k];
  for (const k of ['min', 'max', 'step'] as const) { const v = b.limits[k]; if (v === null) el.removeAttribute(k); else el.setAttribute(k, v); }
  boxes.delete(el);
  delete el.dataset.length;
  el.value = mm;
}

/** Whether `el` shows a length in the unit chosen. */
export const isLengthBox = (el: HTMLInputElement): boolean => boxes.has(el);

/** What a length box shows (in the unit), for the tests. */
export const shownValue = (el: HTMLInputElement): string => NATIVE.get!.call(el) as string;

function scan(root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLInputElement>('input[type="number"]')) if (!boxes.has(el) && looksLikeLength(el)) lengthBox(el);
}

/** Finds the length boxes now and in what is built later, and shows them again when the unit changes. */
export function setupLengthBoxes(root: HTMLElement = document.body): void {
  scan(root);
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      if (n instanceof HTMLInputElement) { if (!boxes.has(n) && looksLikeLength(n)) lengthBox(n); }
      else if (n instanceof HTMLElement && n.querySelector('input[type="number"]')) scan(n);
    }
  }).observe(root, { childList: true, subtree: true });
  onLengthUnit(() => {
    for (const r of [...marked]) {
      const el = r.deref();
      if (!el) { marked.delete(r); continue; }
      const b = boxes.get(el);
      if (!b) { marked.delete(r); continue; }
      // what was typed in the unit before, kept as its length
      b.mm = el.value;
      show(el, b);
    }
  });
}
