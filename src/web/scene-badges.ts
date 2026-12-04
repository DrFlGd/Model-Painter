// What the Model section of the Scene panel says about the model shown: its
// numbers (size, triangles, materials, parts) and its badges (watertight or
// not yet, whether it fits the printer's bed, and the thin-wall check once
// run), each badge saying where to fix what it finds. Pure: the panel
// (scene-panel.ts) draws them from the facts main.ts gathers.

import { checkFit, type Bed } from '../core/beds.ts';
import type { IconName } from './icons.ts';
import { sizeLengths } from './units.ts';

export interface SceneFacts {
  /** width × depth × height, mm, as it stands on the plate */
  size: [number, number, number];
  triangles: number;
  materials: number;
  /** the parts it has now (those left out not counted) */
  parts: number;
  /** its open edges and edges where more than two triangles meet (the Repair tab's check), or null when not known */
  closed: { open: number; overused: number } | null;
  /** the edited model is shown (made watertight on Repair) */
  edited: boolean;
  /** the printer's bed, or null when there is none to check against */
  bed: Bed | null;
  /** the last Thin walls check on this model as it is, or null when not run */
  walls: { red: number; amber: number; nozzle: number } | null;
}

/** Where a badge's button goes to fix what it says. */
export type BadgeGo = 'watertight' | 'cut' | 'walls';

export interface Badge {
  id: 'watertight' | 'bed' | 'walls';
  tone: 'ok' | 'warn' | 'err';
  icon: IconName;
  text: string;
  /** more, for the tooltip */
  title: string;
  go?: BadgeGo;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** The size as the panel writes it, in the unit chosen (units.ts): 170.4 × 163.1 × 108.5 mm. */
export const sizeText = (s: readonly number[]) => sizeLengths(s);

/** The numbers, as label and value. */
export function sceneNumbers(f: SceneFacts): [string, string][] {
  return [
    ['Size', sizeText(f.size)],
    ['Triangles', f.triangles.toLocaleString('en-GB')],
    ['Materials', f.materials.toLocaleString('en-GB')],
    ['Parts', f.parts.toLocaleString('en-GB')],
  ];
}

/** The badges, in order: watertight, the bed, the walls. */
export function sceneBadges(f: SceneFacts): Badge[] {
  const out: Badge[] = [];
  if (f.closed) {
    const { open, overused } = f.closed;
    if (!open && !overused) {
      out.push({
        id: 'watertight', tone: 'ok', icon: 'watertight', text: 'Watertight',
        title: f.edited ? 'The edited model, made watertight on Repair: one closed solid.' : 'Its surface is closed. Make watertight on Repair still joins parts that cross inside it into one solid.',
      });
    } else {
      const what = [open ? plural(open, 'open edge') : '', overused ? `${plural(overused, 'edge')} where more than two triangles meet` : ''].filter(Boolean).join(' and ');
      out.push({ id: 'watertight', tone: 'warn', icon: 'notWatertight', text: 'Not watertight yet', title: `${what}: slicers may print it with walls inside or holes. Click for Make watertight on Repair.`, go: 'watertight' });
    }
  }
  if (f.bed) {
    const fit = checkFit(f.size, f.bed);
    const bedSize = sizeLengths([f.bed.size[0], f.bed.size[1], f.bed.height], 0);
    out.push(fit.fits
      ? { id: 'bed', tone: 'ok', icon: 'bed', text: 'Fits the printer\'s bed', title: `It fits on the ${f.bed.name} (${bedSize})${fit.turned ? ', turned a quarter round' : ''}. Set the printer in Edit, Preferences.` }
      : { id: 'bed', tone: 'err', icon: 'bed', text: 'Too big for the bed', title: `Too big for the ${f.bed.name}: ${fit.why}. Make it smaller with Resize, at the top left of the view, or click to cut it into pieces that fit on Cut.`, go: 'cut' });
  }
  if (f.walls) {
    const { red, amber, nozzle } = f.walls;
    out.push(red
      ? { id: 'walls', tone: 'warn', icon: 'thickness', text: `${plural(red, 'triangle')} thinner than the nozzle`, title: `${plural(red, 'triangle')} thinner than the ${nozzle} mm nozzle${amber ? `, and ${amber.toLocaleString('en-GB')} under two lines` : ''}: those walls may not print. Click for the checks on Print Review.`, go: 'walls' }
      : amber
        ? { id: 'walls', tone: 'warn', icon: 'thickness', text: `${plural(amber, 'triangle')} under two lines`, title: `${plural(amber, 'triangle')} thinner than two lines of the ${nozzle} mm nozzle (${2 * nozzle} mm): weak walls. Click for the checks on Print Review.`, go: 'walls' }
        : { id: 'walls', tone: 'ok', icon: 'thickness', text: 'Walls thick enough', title: `No wall is thinner than two lines of the ${nozzle} mm nozzle.` });
  }
  return out;
}
