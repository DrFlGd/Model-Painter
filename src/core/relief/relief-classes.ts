// Which height every piece of the paint is raised or sunk by (A2, A3): a
// palette colour's height from the Relief panel, unless a stamp lies over it
// whose layer (or sticker border) has a height of its own; the topmost stamp
// showing at a piece decides, its flush (0) layers keeping the colour's height
// off. A sticker border may be laid flat, its top square to the stamp. Pure.

import type { IndexedMesh } from '../mesh.ts';
import type { StampRecord, StampStack } from '../stamps.ts';
import type { ReliefClass, V3 } from './colour-relief.ts';

/** A palette colour's relief: mm (+ raised, − sunk), and whether its pocket gets an inlay. */
export interface ColourHeight { height: number; inlay?: boolean }

export interface ClassInput {
  /** the paint cut into whole triangles (PaintModel.baked()) */
  baked: { mesh: IndexedMesh; faceMaterial: ArrayLike<number>; source: ArrayLike<number> };
  /** the painted model's mesh (the one the stamps lie on) */
  painted: IndexedMesh;
  /** by palette colour; null or height 0 for flush */
  colours: (ColourHeight | null | undefined)[];
  stamps?: StampStack | null;
  /** sunk stamp layers get inlays too */
  stampInlays?: boolean;
}

export interface Classes {
  /** each baked triangle's class, −1 flush */
  cls: Int32Array;
  classes: ReliefClass[];
  /** baked triangles a stamp's height decided */
  byStamps: number;
}

/** The corner weights of the point of triangle `f` nearest `q`, clamped into it. */
function weightsOf(P: ArrayLike<number>, T: ArrayLike<number>, f: number, q: number[]): [number, number, number] {
  const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
  const v0 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v1 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
  const v2 = [q[0] - P[a], q[1] - P[a + 1], q[2] - P[a + 2]];
  const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1);
  const den = d00 * d11 - d01 * d01;
  if (!(Math.abs(den) > 1e-30)) return [1 / 3, 1 / 3, 1 / 3];
  let v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
  v = Math.max(0, v); w = Math.max(0, w);
  const s = v + w;
  if (s > 1) { v /= s; w /= s; }
  return [1 - v - w, v, w];
}

export function reliefClasses(input: ClassInput): Classes {
  const { baked, painted, colours } = input;
  const BP = baked.mesh.positions, BT = baked.mesh.triangles, n = BT.length / 3;
  const cls = new Int32Array(n).fill(-1);
  const classes: ReliefClass[] = [];
  const colourClass = new Map<number, number>();
  colours.forEach((c, i) => {
    if (c && c.height) { colourClass.set(i, classes.length); classes.push({ height: c.height, ...(c.inlay && c.height < 0 ? { inlay: true } : {}) }); }
  });
  // stamps, topmost first, that have any height
  const stack = input.stamps;
  const records: StampRecord[] = stack ? stack.records.filter((r) => !r.hidden && (r.relief?.some((h) => h) || r.border?.relief)).reverse() : [];
  const all = stack ? stack.records.filter((r) => !r.hidden).reverse() : [];
  const stampClass = new Map<string, number>();
  const classOf = (r: StampRecord, layer: number): number => {
    const isBorder = layer === r.layers.length;
    const h = isBorder ? r.border?.relief ?? 0 : r.relief?.[layer] ?? 0;
    if (!h) return -1;
    const key = `${r.id}:${layer}`;
    let k = stampClass.get(key);
    if (k === undefined) {
      const flat: V3 | null = isBorder && r.border?.flat ? stack!.place(r).normal.slice(0, 3) as V3 : null;
      k = classes.length;
      classes.push({ height: h, ...(flat ? { flat } : {}), ...(h < 0 && input.stampInlays ? { inlay: true } : {}) });
      stampClass.set(key, k);
    }
    return k;
  };
  const footprints = new Map<StampRecord, Set<number>>();
  if (records.length) for (const r of all) footprints.set(r, new Set(stack!.footprint(r)));
  let byStamps = 0;
  const q = [0, 0, 0];
  for (let t = 0; t < n; t++) {
    const s = baked.source[t];
    let decided = false;
    if (records.length) {
      q[0] = q[1] = q[2] = 0;
      for (let c = 0; c < 3; c++) for (let d = 0; d < 3; d++) q[d] += BP[BT[t * 3 + c] * 3 + d] / 3;
      let w: [number, number, number] | null = null;
      for (const r of all) {
        if (!footprints.get(r)!.has(s)) continue;
        w ??= weightsOf(painted.positions, painted.triangles, s, q);
        const layer = stack!.layerAt(r, s, w);
        if (layer < 0) continue;
        // the topmost stamp showing here decides, a flush layer too
        const k = classOf(r, layer);
        cls[t] = k;
        decided = true;
        if (k >= 0) byStamps++;
        break;
      }
    }
    if (!decided) cls[t] = colourClass.get(baked.faceMaterial[t]) ?? -1;
  }
  return { cls, classes, byStamps };
}
