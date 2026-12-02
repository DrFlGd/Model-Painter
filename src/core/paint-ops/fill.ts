// The fill with the extras: symmetry (the same fill from the click's
// mirrored and turned places), protected colours, "paint only on", and a
// selection to stay inside. The region is found by PaintModel.bucket as
// ever, piece by piece across split triangles, but filled with a stand-in
// colour; then the stand-in becomes the new colour inside the selection and
// goes back to the colour it was outside it. One undo step with the step
// the caller started. Pure.

import type { PaintModel } from '../paint-model.ts';
import type { FillRule } from '../paint-fill.ts';
import type { V3 } from '../mesh.ts';
import { mapLeaves, paintField, type Field } from './field.ts';
import { closestPoint } from './geodesic.ts';
import { apply, applyDir, type Affine } from './symmetry.ts';

export interface FillSeed { face: number; weights: ArrayLike<number> }

export interface GuardedFillOptions {
  allow?: ((colour: number) => boolean) | null;
  /** only these triangles */
  faces?: ReadonlySet<number> | null;
}

/** Stand-in colours, one per seed, far above any palette (16 colours at most). */
const STAND_IN = 255;

/** A field of one colour everywhere. */
export const solidField = (colour: number): Field => ({ at: () => colour, ball: () => colour });

/**
 * Fills from each seed by `rule` in `material`. Returns how many triangles
 * took the colour.
 */
export function guardedFill(model: PaintModel, seeds: FillSeed[], material: number, rule: FillRule, opts: GuardedFillOptions = {}): number {
  const allow = opts.allow ?? null, mask = opts.faces ?? null;
  if (rule.mode === 'part') {
    const faces = new Set<number>();
    for (const s of seeds) for (const f of model.part(s.face)) if (!mask || mask.has(f)) faces.add(f);
    return paintField(model, solidField(material), { faces, allow });
  }
  const was = new Map<number, number>();
  seeds.forEach((s, i) => {
    const colour = model.colourAt(s.face, s.weights);
    if (colour > STAND_IN - 64 || colour === material || (allow && !allow(colour))) return; // already filled by an earlier seed, or nothing to do
    const temp = STAND_IN - i;
    if (model.bucket(s.face, s.weights, temp, rule)) was.set(temp, colour);
  });
  if (!was.size) return 0;
  const touched = [...(model.stepFaces ?? Array.from({ length: model.count }, (_, f) => f))];
  let painted = 0;
  const counted = new Set<number>();
  mapLeaves(model, touched, (m, f) => {
    const back = was.get(m);
    if (back === undefined) return m;
    if (mask && !mask.has(f)) return back;
    if (!counted.has(f)) { counted.add(f); painted++; }
    return material;
  });
  return painted;
}

/**
 * Where a click at `point` (on a surface facing `normal`) lands in each copy
 * of the symmetry but the first: the nearest point of the model facing the
 * same way, if it is within `tolerance` mm.
 */
export function mirroredSeeds(model: PaintModel, point: V3, normal: V3, transforms: Affine[], tolerance = 2): FillSeed[] {
  const out: FillSeed[] = [];
  for (let i = 1; i < transforms.length; i++) {
    const p = apply(transforms[i], point[0], point[1], point[2]);
    const n = applyDir(transforms[i], normal[0], normal[1], normal[2]);
    const hit = closestPoint(model, p, n);
    if (hit && hit.dist <= tolerance) out.push({ face: hit.face, weights: hit.weights });
  }
  return out;
}
