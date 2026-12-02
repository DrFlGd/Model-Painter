// Cleaning up paint: grow or shrink a colour's areas by a distance, smooth
// jagged borders, and remove specks smaller than an area. Growing and
// shrinking measure from the border itself (the edges where the colour meets
// another, inside triangles too), so they work at sub-triangle precision like
// the brush. Smoothing and speck removal work on the leaves made real
// (bakePaint), adapted from Gus Gus Goose's `smoothBorders` and `modeFilter`
// (desk-character.ts), which worked on whole faces: here the triangles along
// a border are first split finer than the smoothing radius, so a border
// along a coarse mesh's edges can still come out smooth. Pure.

import type { PaintModel } from '../paint-model.ts';
import { bakePaint, forEachLeaf, splitLong, walkCode, type BakedPaint, type PaintNode } from '../paint-tree.ts';
import { faceAdjacency } from '../paint-fill.ts';
import { KEEP, paintField, type Field } from './field.ts';
import { SegmentIndex } from './shapes.ts';
import { facesNear } from './geodesic.ts';

type Allow = ((colour: number) => boolean) | null | undefined;

/** Whether triangle f shows colour c anywhere. */
function hasColour(model: PaintModel, f: number, c: number): boolean {
  const code = model.codes.get(f);
  if (!code) return model.faceMaterial[f] === c;
  let found = false;
  walkCode(code, (_w, state) => { if (state - 1 === c || (state === 0 && c === 0)) found = true; });
  return found;
}

/** Triangles where colours meet (split ones, or whole ones beside another colour), those with colour `c` only when given. */
export function borderFaces(model: PaintModel, c = -1): number[] {
  const adj = model.faceAdjacency, M = model.faceMaterial, out: number[] = [];
  for (let f = 0; f < model.count; f++) {
    let border = model.codes.has(f);
    if (!border) for (let k = 0; k < 3; k++) { const g = adj[f * 3 + k]; if (g >= 0 && (model.codes.has(g) || M[g] !== M[f])) { border = true; break; } }
    if (border && (c < 0 || hasColour(model, f, c))) out.push(f);
  }
  return out;
}

/** The triangles and, one edge out, their neighbours. */
function withNeighbours(model: PaintModel, faces: Iterable<number>): number[] {
  const adj = model.faceAdjacency, seen = new Uint8Array(model.count), out: number[] = [];
  const add = (f: number) => { if (f >= 0 && !seen[f]) { seen[f] = 1; out.push(f); } };
  for (const f of faces) { add(f); for (let k = 0; k < 3; k++) add(adj[f * 3 + k]); }
  return out;
}

/** Every edge between two colours of a baked paint, as segments (six numbers each). */
function borderSegments(b: BakedPaint): Float64Array {
  const adj = faceAdjacency(b.mesh), M = b.faceMaterial, P = b.mesh.positions, T = b.mesh.triangles;
  const seg: number[] = [];
  for (let t = 0; t < M.length; t++) for (let k = 0; k < 3; k++) {
    const u = adj[t * 3 + k];
    if (u < 0 || u < t || M[u] === M[t]) continue;
    const a = T[t * 3 + k] * 3, q = T[t * 3 + ((k + 1) % 3)] * 3;
    seg.push(P[a], P[a + 1], P[a + 2], P[q], P[q + 1], P[q + 2]);
  }
  return Float64Array.from(seg);
}

/** The borders of colour `c`: segments (six numbers each) and the colour across each. */
export function colourBorders(model: PaintModel, c: number): { segments: Float64Array; other: Int16Array; faces: number[] } {
  const seeds = borderFaces(model, c);
  const faces = withNeighbours(model, seeds);
  const baked = bakePaint(model.mesh, model.faceMaterial, (f) => model.treeOf(f), faces);
  const adj = faceAdjacency(baked.mesh), M = baked.faceMaterial, P = baked.mesh.positions, T = baked.mesh.triangles;
  const seg: number[] = [], other: number[] = [];
  for (let t = 0; t < M.length; t++) {
    for (let k = 0; k < 3; k++) {
      const u = adj[t * 3 + k];
      if (u < 0 || u < t || M[u] === M[t] || (M[t] !== c && M[u] !== c)) continue;
      const a = T[t * 3 + k] * 3, b = T[t * 3 + ((k + 1) % 3)] * 3;
      seg.push(P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2]);
      other.push(M[t] === c ? M[u] : M[t]);
    }
  }
  return { segments: Float64Array.from(seg), other: Int16Array.from(other), faces: seeds };
}

export interface CleanOptions { allow?: Allow; minEdge?: number; faces?: Iterable<number> | null }

/**
 * Grows colour `c`'s areas by `mm` over the surface next to them (never over
 * a protected colour), or with a negative `mm` shrinks them, giving the strip
 * given up to the colour across the border. Returns how many triangles changed.
 */
export function growColour(model: PaintModel, c: number, mm: number, opts: CleanOptions = {}): number {
  if (!mm) return 0;
  const { segments, other, faces: seeds } = colourBorders(model, c);
  if (!segments.length) return 0;
  const index = new SegmentIndex(segments);
  const reach = Math.abs(mm);
  const allow = opts.allow ?? null;
  const field: Field = mm > 0 ? {
    at: (x, y, z) => (index.nearest(x, y, z, reach).dist <= reach ? c : KEEP),
    ball(x, y, z, r) {
      const d = index.nearest(x, y, z, reach + r).dist;
      return d + r <= reach ? c : d - r > reach ? KEEP : undefined;
    },
  } : {
    at(x, y, z) { const n = index.nearest(x, y, z, reach); return n.index >= 0 ? other[n.index] : KEEP; },
    ball(x, y, z, r) {
      const d = index.nearest(x, y, z, reach + r).dist;
      if (d - r > reach) return KEEP;
      if (d + r > reach) return undefined;
      // all of it within reach: one colour if every border that could be nearest has the same across it
      let colour = -2;
      index.each(x, y, z, d + 2 * r, (i) => { colour = colour === -2 || colour === other[i] ? other[i] : -3; });
      return colour >= 0 ? colour : undefined;
    },
  };
  const near = (x: number, y: number, z: number, within: number) => index.nearest(x, y, z, within).dist;
  let faces = facesNear(model, seeds, reach, near);
  if (opts.faces) { const keep = new Set(opts.faces); faces = faces.filter((f) => keep.has(f)); }
  return paintField(model, field, {
    faces,
    minEdge: opts.minEdge ?? Math.max(0.03, Math.min(0.2, reach / 8)),
    // growing paints over other colours; shrinking only over its own
    allow: mm > 0 ? allow : (m) => m === c && (!allow || allow(m)),
  });
}

/** Area and centre of every baked triangle. */
function measure(b: BakedPaint) {
  const P = b.mesh.positions, T = b.mesh.triangles, n = T.length / 3;
  const area = new Float64Array(n), centre = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) {
    const a = T[t * 3] * 3, q = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    const ux = P[q] - P[a], uy = P[q + 1] - P[a + 1], uz = P[q + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    area[t] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    for (let d = 0; d < 3; d++) centre[t * 3 + d] = (P[a + d] + P[q + d] + P[c + d]) / 3;
  }
  return { area, centre };
}

/**
 * Puts the baked triangles' new colours back on the model: each leaf (or
 * whole triangle) takes the colour covering most of its baked pieces, unless
 * its own colour is protected. `trees` are trees already open for editing
 * (from `editFace`), which are then closed. Returns how many triangles changed.
 */
function writeBack(model: PaintModel, b: BakedPaint, colours: Uint8Array, area: Float64Array, allow: Allow, trees: Map<number, PaintNode>): number {
  // the triangles with a piece that changed, and those open anyway
  const involved = new Set<number>(trees.keys());
  for (let t = 0; t < colours.length; t++) if (colours[t] !== b.faceMaterial[t]) involved.add(b.source[t]);
  // per triangle: per leaf (−1 for a whole one): area per colour
  const tally = new Map<number, Map<number, Map<number, number>>>();
  for (let t = 0; t < colours.length; t++) {
    const f = b.source[t];
    if (!involved.has(f)) continue;
    let leaves = tally.get(f);
    if (!leaves) tally.set(f, (leaves = new Map()));
    let byColour = leaves.get(b.leafIndex[t]);
    if (!byColour) leaves.set(b.leafIndex[t], (byColour = new Map()));
    byColour.set(colours[t], (byColour.get(colours[t]) ?? 0) + area[t]);
  }
  const most = (m: Map<number, number>) => { let best = -1, a = -1; for (const [c, x] of m) if (x > a) { a = x; best = c; } return best; };
  let changed = 0;
  const done = new Set<number>();
  for (const [f, leaves] of tally) {
    done.add(f);
    const open = trees.get(f);
    if (!open && !model.codes.has(f)) {
      const m = most(leaves.get(-1) ?? new Map());
      if (m >= 0 && (!allow || allow(model.faceMaterial[f])) && model.paintFace(f, m)) changed++;
      continue;
    }
    const tree = open ?? model.editFace(f);
    let k = 0, any = false;
    forEachLeaf(tree, (l) => {
      const m = leaves.get(k++);
      if (!m) return;
      const c = most(m);
      if (c >= 0 && c !== l.material && (!allow || allow(l.material))) { l.material = c; any = true; }
    });
    if (any) changed++;
    model.editDone(f, any);
  }
  for (const f of trees.keys()) if (!done.has(f)) model.editDone(f, false);
  if (changed) model.touched();
  return changed;
}

/**
 * Removes specks: every connected area of one colour smaller than `area`
 * mm² takes the colour it shares the longest border with (protected colours
 * stay). Returns how many triangles changed.
 */
export function removeSpecks(model: PaintModel, minArea: number, opts: { allow?: Allow } = {}): number {
  const b = model.baked();
  const { area } = measure(b);
  const adj = faceAdjacency(b.mesh), M = b.faceMaterial, n = M.length, P = b.mesh.positions, T = b.mesh.triangles;
  const label = new Int32Array(n).fill(-1);
  const colours = Uint8Array.from(M);
  const stack: number[] = [];
  let changedAny = false;
  for (let s = 0; s < n; s++) {
    if (label[s] >= 0) continue;
    const members: number[] = [];
    let total = 0;
    label[s] = s; stack.push(s);
    while (stack.length) {
      const t = stack.pop()!;
      members.push(t); total += area[t];
      for (let k = 0; k < 3; k++) { const u = adj[t * 3 + k]; if (u >= 0 && label[u] < 0 && M[u] === M[s]) { label[u] = s; stack.push(u); } }
    }
    if (total >= minArea || (opts.allow && !opts.allow(M[s]))) continue;
    // the colour across most of its border
    const border = new Map<number, number>();
    for (const t of members) for (let k = 0; k < 3; k++) {
      const u = adj[t * 3 + k];
      if (u < 0 || M[u] === M[s]) continue;
      const a = T[t * 3 + k] * 3, c = T[t * 3 + ((k + 1) % 3)] * 3;
      border.set(M[u], (border.get(M[u]) ?? 0) + Math.hypot(P[a] - P[c], P[a + 1] - P[c + 1], P[a + 2] - P[c + 2]));
    }
    let into = -1, longest = 0;
    for (const [c, l] of border) if (l > longest) { longest = l; into = c; }
    if (into < 0) continue; // a whole part on its own
    for (const t of members) colours[t] = into;
    changedAny = true;
  }
  if (!changedAny) return 0;
  return writeBack(model, b, colours, area, opts.allow, new Map());
}

/**
 * Smooths the borders between colours at the scale `radius` (mm): each
 * piece near a border takes the colour covering most of the surface within
 * `radius` of it (Gus Gus Goose's smoothBorders), then a piece whose three
 * neighbours mostly have another colour takes it (its modeFilter), so
 * notches and teeth narrower than about the radius go. Triangles along a
 * border are split to a third of the radius first. Returns how many
 * triangles changed.
 */
export function smoothBorders(model: PaintModel, radius: number, opts: { allow?: Allow; passes?: number; faces?: Iterable<number> | null; maxPieces?: number } = {}): number {
  const passes = opts.passes ?? 2, allow = opts.allow ?? null;
  let seeds = borderFaces(model);
  if (opts.faces) { const keep = new Set(opts.faces); seeds = seeds.filter((f) => keep.has(f)); }
  if (!seeds.length) return 0;
  const seedSet = new Set(seeds);
  const all = withNeighbours(model, seedSet);
  // where the borders are now, so only the pieces near them are split finer
  const index = new SegmentIndex(borderSegments(bakePaint(model.mesh, model.faceMaterial, (f) => model.treeOf(f), all)));
  const reach = radius * 2;
  // split the border triangles finer than the radius near the borders, in their open trees
  const piece = Math.max(0.02, radius / 3), p2 = piece * piece;
  const trees = new Map<number, PaintNode>();
  const A = [0, 0, 0], B = [0, 0, 0], D = [0, 0, 0];
  const d2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  let leaves = 0;
  const cap = opts.maxPieces ?? 3_000_000;
  const refine = (f: number, n: PaintNode, depth: number) => {
    if (n.children) { for (const c of n.children) refine(f, c, depth + 1); return; }
    model.point(f, n.v[0], A); model.point(f, n.v[1], B); model.point(f, n.v[2], D);
    const long: [boolean, boolean, boolean] = [d2(A, B) > p2, d2(B, D) > p2, d2(D, A) > p2];
    if (depth >= 16 || leaves > cap || !(long[0] || long[1] || long[2])) { leaves++; return; }
    const cx = (A[0] + B[0] + D[0]) / 3, cy = (A[1] + B[1] + D[1]) / 3, cz = (A[2] + B[2] + D[2]) / 3;
    const r = Math.sqrt(Math.max(d2(A, [cx, cy, cz]), d2(B, [cx, cy, cz]), d2(D, [cx, cy, cz])));
    if (index.nearest(cx, cy, cz, reach + r).index < 0) { leaves++; return; } // nowhere near a border
    splitLong(n, long);
    for (const c of n.children!) refine(f, c, depth + 1);
  };
  for (const f of seeds) { const t = model.editFace(f); trees.set(f, t); refine(f, t, 0); }
  const b = bakePaint(model.mesh, model.faceMaterial, (f) => trees.get(f) ?? model.treeOf(f), all);
  const { area, centre } = measure(b);
  const adj = faceAdjacency(b.mesh), n = b.faceMaterial.length, r2 = radius * radius;
  const paint = Uint8Array.from(b.faceMaterial);
  const locked = (m: number) => !!allow && !allow(m);
  // GGG smoothBorders, on the pieces
  const stamp = new Int32Array(n).fill(-1);
  let mark = 0;
  const near = (t: number, visit: (o: number) => void) => {
    mark++;
    const stack = [t];
    stamp[t] = mark;
    while (stack.length) {
      const f = stack.pop()!;
      visit(f);
      for (let k = 0; k < 3; k++) {
        const o = adj[f * 3 + k];
        if (o < 0 || stamp[o] === mark) continue;
        stamp[o] = mark;
        if ((centre[o * 3] - centre[t * 3]) ** 2 + (centre[o * 3 + 1] - centre[t * 3 + 1]) ** 2 + (centre[o * 3 + 2] - centre[t * 3 + 2]) ** 2 <= r2) stack.push(o);
      }
    }
  };
  const tally = new Float64Array(256);
  for (let pass = 0; pass < passes; pass++) {
    const prev = paint.slice();
    const todo = new Set<number>();
    for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) { const o = adj[t * 3 + k]; if (o >= 0 && prev[o] !== prev[t]) { near(t, (x) => todo.add(x)); break; } }
    for (const t of todo) {
      if (locked(prev[t]) || !trees.has(b.source[t])) continue; // only the split triangles change; their neighbours only vote
      tally.fill(0);
      near(t, (o) => { tally[prev[o]] += area[o]; });
      let best = prev[t];
      for (let l = 0; l < 256; l++) if (tally[l] > tally[best]) best = l;
      paint[t] = best;
    }
    // GGG modeFilter: a piece whose neighbours mostly agree on another colour takes it
    const after = paint.slice();
    for (let t = 0; t < n; t++) {
      if (locked(after[t]) || !trees.has(b.source[t])) continue;
      const a = adj[t * 3], q = adj[t * 3 + 1], c = adj[t * 3 + 2];
      if (a < 0 || q < 0 || c < 0) continue;
      const la = after[a], lb = after[q], lc = after[c];
      const major = la === lb || la === lc ? la : lb === lc ? lb : after[t];
      if (major !== after[t]) paint[t] = major;
    }
  }
  return writeBack(model, b, paint, area, allow, trees);
}

export { KEEP };
