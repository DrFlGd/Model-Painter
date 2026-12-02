// Paint following the faces when the model is cleaned again or posed (the
// clean-up's faces keep stable ids, steps.ts). A face that is still there
// keeps its colour and its slicer code; one whose corners were turned round
// (a flipped face put right) has its code painted again for the new order; a
// face a step added (a filled hole) takes the colour of the face beside it;
// a face taken out has its paint put aside, so it comes back painted when the
// step is taken away again. Pure.

import { decodePaint, collapse, encodePaint, majority } from '../paint-tree.ts';
import { paintPiece } from '../finish-map.ts';
import { PERMS } from './steps.ts';

/** Paint on a model: each triangle's colour, and the slicer code (state = colour + 1) of those painted in part. */
export interface FacePaint { faceMaterial: Uint8Array; codes: Map<number, string> }

/** The faces paint is on: their stable ids and corner orders (and, for faces a step added, the face beside them). */
export interface PaintFaces { ids: Float64Array; perm: Uint8Array; donor?: Float64Array }

/** Paint of faces taken out, by id: colour, code and the corner order the code is in. */
export type PaintStash = Map<number, { colour: number; code?: string; perm: number }>;

const stateOf = (m: number) => m + 1;
const colourOf = (s: number) => Math.max(0, s - 1);

/**
 * The paint on `next`'s faces from the paint on `old`'s. `positions` and
 * `triangles` are next's mesh (in millimetres), for codes painted again.
 * `stash` keeps the paint of faces that went, and gives it back.
 */
export function carryPaint(old: PaintFaces, paint: FacePaint, next: PaintFaces, mesh: { positions: ArrayLike<number>; triangles: ArrayLike<number> }, stash: PaintStash = new Map()): FacePaint {
  const at = new Map<number, number>();
  for (let f = 0; f < old.ids.length; f++) at.set(old.ids[f], f);
  const n = next.ids.length;
  const faceMaterial = new Uint8Array(n);
  const codes = new Map<number, string>();
  const still = new Set<number>();
  const xyz = new Float64Array(9);
  const place = (code: string, from: number, to: number, t: number): { colour: number; code?: string } => {
    if (from === to) return { colour: -1, code };
    // corner k of the new face is corner j of the painted one where they are the same corner of the original
    const a = PERMS[from], b = PERMS[to];
    const B = new Float64Array(9);
    for (let k = 0; k < 3; k++) B[k * 3 + a.indexOf(b[k])] = 1;
    const tree = decodePaint(code, colourOf);
    if (!tree) return { colour: -1 };
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) xyz[k * 3 + d] = mesh.positions[mesh.triangles[t * 3 + k] * 3 + d];
    const mine = paintPiece(tree, B, xyz);
    if (collapse(mine)) return { colour: mine.material };
    return { colour: majority(mine), code: encodePaint(mine, stateOf) };
  };
  for (let t = 0; t < n; t++) {
    const id = next.ids[t];
    const s = at.get(id);
    let colour = 0, code: string | undefined, from = next.perm[t];
    if (s !== undefined) {
      still.add(id);
      colour = paint.faceMaterial[s];
      code = paint.codes.get(s);
      from = old.perm[s];
    } else {
      const kept = stash.get(id);
      if (kept) { colour = kept.colour; code = kept.code; from = kept.perm; stash.delete(id); }
      else {
        const d = next.donor?.[t] ?? -1;
        const ds = d >= 0 ? at.get(d) : undefined;
        if (ds !== undefined) colour = paint.faceMaterial[ds];
        else if (d >= 0 && stash.has(d)) colour = stash.get(d)!.colour;
      }
    }
    if (code) {
      const r = place(code, from, next.perm[t], t);
      if (r.code) codes.set(t, r.code);
      if (r.colour >= 0) colour = r.colour;
    }
    faceMaterial[t] = colour;
  }
  // the paint of the faces that went, put aside
  for (let f = 0; f < old.ids.length; f++) {
    const id = old.ids[f];
    if (still.has(id)) continue;
    const code = paint.codes.get(f);
    stash.set(id, { colour: paint.faceMaterial[f], perm: old.perm[f], ...(code ? { code } : {}) });
  }
  return { faceMaterial, codes };
}
