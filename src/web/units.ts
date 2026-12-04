// The unit lengths are shown and typed in (Preferences, preferences.ts):
// millimetres or inches. Everything inside stays in millimetres; this turns
// a length into the words and numbers the screen shows, and a number typed
// back into millimetres. Pure (no DOM): the status bar and the tests use it.

export type LengthUnit = 'mm' | 'in';

export const MM_PER_INCH = 25.4;

let unit: LengthUnit = 'mm';
const listeners = new Set<() => void>();

/** The unit lengths are shown in now. */
export const lengthUnit = (): LengthUnit => unit;

export function setLengthUnit(u: LengthUnit): void {
  if (u !== 'mm' && u !== 'in') return;
  if (u === unit) return;
  unit = u;
  for (const f of listeners) f();
}

/** Called after the unit changes. */
export function onLengthUnit(f: () => void): void { listeners.add(f); }

/** Millimetres in the unit. */
export const toUnit = (mm: number, u: LengthUnit = unit): number => (u === 'in' ? mm / MM_PER_INCH : mm);
/** A number in the unit, in millimetres. */
export const fromUnit = (v: number, u: LengthUnit = unit): number => (u === 'in' ? v * MM_PER_INCH : v);

/**
 * A length as a number in the unit: `digits` decimals for millimetres
 * (inches get two more, as a tenth of a millimetre is about 0.004 in, but
 * no more than three: a thousandth of an inch is finer than a print).
 */
export function lengthNumber(mm: number, digits = 1, u: LengthUnit = unit): string {
  return toUnit(mm, u).toFixed(u === 'in' ? Math.min(3, digits + 2) : digits);
}

/** A length with its unit: "12.3 mm" or "0.484 in". */
export function formatLength(mm: number, digits = 1, u: LengthUnit = unit): string {
  return `${lengthNumber(mm, digits, u)} ${u}`;
}

/** A measured length as Measure gives it: two decimals under 10 mm, else one ("3.14 mm", "0.124 in"). */
export function measureLength(mm: number, u: LengthUnit = unit): string {
  return formatLength(mm, Math.abs(mm) < 10 ? 2 : 1, u);
}

/** Width × depth × height: "40.0 × 40.0 × 40.0 mm". */
export function sizeLengths(s: readonly number[], digits = 1, u: LengthUnit = unit): string {
  return `${s.map((v) => lengthNumber(v, digits, u)).join(' × ')} ${u}`;
}

/**
 * A length as words: in millimetres as `mmText` writes it (each place keeps
 * its own number of decimals), in inches as `formatLength` gives it.
 */
export function lengthWords(mm: number, mmText: string | number = mm, digits = 1, u: LengthUnit = unit): string {
  return u === 'mm' ? `${mmText} mm` : formatLength(mm, digits, u);
}

/** Square millimetres in the unit: "800 mm²" (as `mmText` writes it) or "1.24 in²". */
export function areaWords(mm2: number, mmText: string | number = mm2, u: LengthUnit = unit): string {
  if (u === 'mm') return `${mmText} mm²`;
  const in2 = mm2 / (MM_PER_INCH * MM_PER_INCH);
  return `${in2.toFixed(in2 < 1 ? 3 : 2)} in²`;
}
