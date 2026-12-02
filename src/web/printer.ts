// The printer the work is for, as the person sets it on the Model tab: its
// bed, its nozzle, and the colour-change planner's settings, kept between
// runs. Everything else reads them from here.

import { bedFromId, customBed, DEFAULT_BED, type Bed } from '../core/beds.ts';

export interface PrinterSettings {
  bed: string;
  /** "My printer": width, depth, height, mm */
  custom: [number, number, number];
  nozzle: number;
  layer: number;
  /** mm³ per change */
  purge: number;
  /** s per change */
  changeSeconds: number;
  /** the inside prints in colour 1 */
  inside: boolean;
  /** thinnest band, by layer, mm */
  minBand: number;
  /** overhang past upright that needs support, degrees */
  overhang: number;
  showBed: boolean;
}

const KEY = 'model-painter-printer';
const DEFAULTS: PrinterSettings = { bed: DEFAULT_BED, custom: [220, 220, 250], nozzle: 0.4, layer: 0.2, purge: 150, changeSeconds: 45, inside: true, minBand: 1, overhang: 45, showBed: true };

let current: PrinterSettings = { ...DEFAULTS };
try { current = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* the defaults */ }

const listeners = new Set<() => void>();

export const printer = (): Readonly<PrinterSettings> => current;

export function setPrinter(patch: Partial<PrinterSettings>): void {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* not kept */ }
  for (const f of listeners) f();
}

export function onPrinter(f: () => void): void { listeners.add(f); }

/** The bed chosen. */
export function bed(): Bed {
  return current.bed === 'custom' ? customBed(...current.custom) : bedFromId(current.bed);
}
