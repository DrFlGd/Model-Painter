// The repairs the Repair tab makes on the edited model one at a time
// (finish.ts repairSolid), as words and as recipe steps: what one did, for
// History's Model steps ("Hollowed, 2 mm wall, 1 drain hole 3 mm wide"),
// what one does, for a recipe's list, a check of one read from a recipe, and
// the repairs Make watertight made itself up to 0.16.0, when its options
// were ticked (Close narrow gaps, Remove loose bits, Cut the bottom flat, a
// base and Hollow it out), so a recipe of then still does what it did.

import type { FinishSettings, RepairOp } from './finish.ts';

const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What a repair did, for the list under Model steps. */
export function repairDone(op: RepairOp): string {
  switch (op.kind) {
    case 'closeGaps': return `Narrow gaps closed, up to ${mm(op.width)}`;
    case 'removeLoose': return `Loose bits removed, under ${Number(op.percent.toFixed(2))}% of it`;
    case 'hollow': return `Hollowed, ${mm(op.wall)} wall, ${op.drainHoles ? `${plural(op.drainHoles, 'drain hole')} ${mm(op.drainDiameter)} wide` : 'no drain holes'}`;
    case 'flatten': return `Bottom cut flat, ${mm(op.depth)} off`;
    case 'base': return `${op.shape === 'round' ? 'Round' : 'Square'} base added, ${mm(op.height)} thick, ${mm(op.margin)} past the feet`;
    case 'fillHollows': return 'Hollows sealed inside filled';
    case 'closeUnderside': return 'Open underside closed';
  }
}

/** What a repair does, for a recipe's list of steps. */
export function repairToDo(op: RepairOp): string {
  switch (op.kind) {
    case 'closeGaps': return `Close narrow gaps up to ${mm(op.width)}`;
    case 'removeLoose': return `Remove loose bits under ${Number(op.percent.toFixed(2))}% of it`;
    case 'hollow': return `Hollow it out: ${mm(op.wall)} wall, ${op.drainHoles ? `${plural(op.drainHoles, 'drain hole')} ${mm(op.drainDiameter)} wide` : 'no drain holes'}`;
    case 'flatten': return `Cut ${mm(op.depth)} off the bottom`;
    case 'base': return `Add a ${op.shape} base, ${mm(op.height)} thick, ${mm(op.margin)} past the feet`;
    case 'fillHollows': return 'Fill hollows sealed inside';
    case 'closeUnderside': return 'Close the open underside';
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Whether `o` is a repair as a recipe keeps one (sizes in mm, in range). */
export function validRepair(o: unknown): o is RepairOp {
  if (!o || typeof o !== 'object') return false;
  const r = o as Record<string, unknown>;
  switch (r.kind) {
    case 'closeGaps': return isNum(r.width) && r.width > 0 && r.width <= 20;
    case 'removeLoose': return isNum(r.percent) && r.percent > 0 && r.percent <= 100;
    case 'hollow': return isNum(r.wall) && r.wall > 0 && r.wall <= 20 && Number.isInteger(r.drainHoles) && (r.drainHoles as number) >= 0 && (r.drainHoles as number) <= 2 && isNum(r.drainDiameter) && r.drainDiameter > 0 && r.drainDiameter <= 20;
    case 'flatten': return isNum(r.depth) && r.depth > 0 && r.depth <= 50;
    case 'base': return (r.shape === 'round' || r.shape === 'square') && isNum(r.height) && r.height > 0 && r.height <= 30 && isNum(r.margin) && r.margin >= 0 && r.margin <= 50;
    case 'fillHollows': return true;
    case 'closeUnderside': return typeof r.fill === 'boolean';
    default: return false;
  }
}

/**
 * The repairs Make watertight's settings asked it to make itself (as it did
 * up to 0.16.0), in the order it made them: gaps closed, loose bits removed,
 * the bottom cut flat, a base, hollowed. None for settings of today, which
 * leave them all off.
 */
export function repairsInFinish(s: Partial<FinishSettings>): RepairOp[] {
  const out: RepairOp[] = [];
  if (isNum(s.closeGaps) && s.closeGaps > 0) out.push({ kind: 'closeGaps', width: s.closeGaps });
  if (isNum(s.loose) && s.loose > 0) out.push({ kind: 'removeLoose', percent: s.loose });
  if (isNum(s.flatten) && s.flatten > 0) out.push({ kind: 'flatten', depth: s.flatten });
  if (s.base === 'round' || s.base === 'square') out.push({ kind: 'base', shape: s.base, height: isNum(s.baseHeight) && s.baseHeight > 0 ? s.baseHeight : 3, margin: isNum(s.baseMargin) && s.baseMargin >= 0 ? s.baseMargin : 3 });
  if (isNum(s.hollow) && s.hollow > 0) out.push({ kind: 'hollow', wall: s.hollow, drainHoles: Math.max(0, Math.min(2, Math.round(isNum(s.drainHoles) ? s.drainHoles : 1))), drainDiameter: isNum(s.drainDiameter) && s.drainDiameter > 0 ? s.drainDiameter : 3 });
  return out;
}

/**
 * The repairs a recipe made up to 0.16.0 asked Make watertight to make, from
 * its Repair tab inputs (by id, as readInputs keeps them) and base: then, a
 * ticked Close narrow gaps (`finish-gaps`), Remove loose bits
 * (`finish-loose`), Cut the bottom flat (`finish-flatten`) or Hollow it out
 * (`finish-hollow`), or a base other than None, was done by Make watertight.
 * The values are read and kept in range as the page read them then.
 */
export function legacyRepairs(inputs: Record<string, string | boolean>, base: string): RepairOp[] {
  const n = (id: string, lo: number, hi: number, d: number) => { const v = Number(inputs[id]); return Number.isFinite(v) && v > 0 ? Math.max(lo, Math.min(hi, v)) : d; };
  const on = (id: string) => inputs[id] === true;
  return repairsInFinish({
    closeGaps: on('finish-gaps') ? n('finish-gap-mm', 0.1, 20, 1) : 0,
    loose: on('finish-loose') ? n('finish-loose-pct', 0.1, 100, 1) : 0,
    flatten: on('finish-flatten') ? n('finish-flatten-mm', 0.1, 50, 0.6) : 0,
    base: base === 'round' || base === 'square' ? base : 'none',
    baseHeight: n('finish-base-height', 0.4, 30, 3),
    baseMargin: Math.max(0, Math.min(50, Number(inputs['finish-base-margin']) || 0)),
    hollow: on('finish-hollow') ? n('finish-hollow-wall', 0.4, 20, 2) : 0,
    drainHoles: Math.round(Math.max(0, Math.min(8, Number(inputs['finish-drain-holes']) || 0))),
    drainDiameter: n('finish-drain-d', 0.5, 20, 3),
  });
}
