// A screen stamp (corners, text, a picture) painted with symmetry and with
// protected colours: PaintModel.paintLabels, done again here with two
// changes. Each copy of the symmetry paints the triangles whose mirrored or
// turned place shows under the stamp, so a stamp on the left cheek lands on
// the right one too (mirrored), the same world-space operation rather than
// the screen picture flipped. And a leaf in a protected colour, or outside
// "paint only on", is never painted over. Pure.

import { MAX_DEPTH, pointTriangle2, type LabelImage, type PaintModel } from '../paint-model.ts';
import { setLeaf, splitLong, type PaintNode } from '../paint-tree.ts';
import type { V3 } from '../mesh.ts';
import { apply, applyDir, IDENTITY, type Affine } from './symmetry.ts';

export interface ScreenView {
  /** a world point → its pixel on the label image (x right, y down) */
  project(x: number, y: number, z: number): [number, number];
  /** the triangle under each pixel of the label image (−1: none) */
  ids: Int32Array;
  /** where the camera is */
  eye: V3;
}

export interface GuardedStampOptions {
  transforms?: Affine[];
  allow?: ((colour: number) => boolean) | null;
  /** only these triangles */
  faces?: ReadonlySet<number> | null;
  minPx?: number;
  minEdge?: number;
}

const dist2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * Paints the label image onto the model through every copy of the symmetry
 * (the identity first, onto `candidates`, the triangles seen under the
 * stamp). Returns how many triangles changed.
 */
export function paintLabelsGuarded(model: PaintModel, img: LabelImage, view: ScreenView, candidates: Iterable<number>, opts: GuardedStampOptions = {}): number {
  const { labels: L, width: W, height: H } = img;
  const minPx = opts.minPx ?? 1.5, minEdge = opts.minEdge ?? 0.05;
  const allow = opts.allow ?? null, mask = opts.faces ?? null;
  const SW = W + 1;
  const sh = new Int32Array(SW * (H + 1)), sv = new Int32Array(SW * (H + 1));
  let lx0 = W, ly0 = H, lx1 = -1, ly1 = -1;
  for (let y = 0; y < H; y++) {
    let rowH = 0, rowV = 0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (L[i] >= 0) { if (x < lx0) lx0 = x; if (x > lx1) lx1 = x; if (y < ly0) ly0 = y; if (y > ly1) ly1 = y; }
      rowH += x + 1 < W && L[i] !== L[i + 1] ? 1 : 0;
      rowV += y + 1 < H && L[i] !== L[i + W] ? 1 : 0;
      sh[(y + 1) * SW + x + 1] = sh[y * SW + x + 1] + rowH;
      sv[(y + 1) * SW + x + 1] = sv[y * SW + x + 1] + rowV;
    }
  }
  if (lx1 < 0) return 0;
  const sum = (s: Int32Array, x0: number, y0: number, x1: number, y1: number) => s[(y1 + 1) * SW + x1 + 1] - s[y0 * SW + x1 + 1] - s[(y1 + 1) * SW + x0] + s[y0 * SW + x0];
  const uniform = (x0: number, y0: number, x1: number, y1: number): number | null => {
    if (x1 > x0 && sum(sh, x0, y0, x1 - 1, y1) > 0) return null;
    if (y1 > y0 && sum(sv, x0, y0, x1, y1 - 1) > 0) return null;
    return L[y0 * W + x0];
  };
  const clampX = (v: number) => Math.max(0, Math.min(W - 1, Math.floor(v)));
  const clampY = (v: number) => Math.max(0, Math.min(H - 1, Math.floor(v)));
  const onImage = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const P = model.mesh.positions, T = model.mesh.triangles;
  const ids = view.ids;

  let transform: Affine = IDENTITY, mirrored = false;
  /** whether the point `p` (in the stamp's own place) is what shows at pixel (x, y) */
  const visible = (f: number, p: number[], x: number, y: number): boolean => {
    const g = ids[Math.floor(y) * W + Math.floor(x)];
    if (g < 0) return false;
    if (!mirrored) return g === f || model.touches(f, g);
    // a copy: close enough to the surface seen there
    const a = T[g * 3] * 3, b = T[g * 3 + 1] * 3, c = T[g * 3 + 2] * 3;
    const tol = 0.15 + model.radii[g] * 0.1;
    return pointTriangle2(p[0], p[1], p[2], P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]) <= tol * tol;
  };
  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0], tA = [0, 0, 0], tB = [0, 0, 0], tC = [0, 0, 0], m = [0, 0, 0];
  const fill = (n: PaintNode, q: number): boolean => {
    if (!allow) { if (!n.children && n.material === q) return false; setLeaf(n, q); return true; }
    if (n.children) { let any = false; for (const c of n.children) if (fill(c, q)) any = true; return any; }
    if (n.material === q || !allow(n.material)) return false;
    n.material = q;
    return true;
  };
  const visit = (f: number, n: PaintNode, depth: number): boolean => {
    model.point(f, n.v[0], A); model.point(f, n.v[1], B); model.point(f, n.v[2], C);
    apply(transform, A[0], A[1], A[2], tA); apply(transform, B[0], B[1], B[2], tB); apply(transform, C[0], C[1], C[2], tC);
    const a = view.project(tA[0], tA[1], tA[2]), b = view.project(tB[0], tB[1], tB[2]), c = view.project(tC[0], tC[1], tC[2]);
    const minx = Math.min(a[0], b[0], c[0]), maxx = Math.max(a[0], b[0], c[0]);
    const miny = Math.min(a[1], b[1], c[1]), maxy = Math.max(a[1], b[1], c[1]);
    if (maxx < lx0 || minx >= lx1 + 1 || maxy < ly0 || miny >= ly1 + 1) return false;
    const u = uniform(clampX(minx), clampY(miny), clampX(maxx), clampY(maxy));
    if (u !== null && u < 0) return false;
    const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
    for (let d = 0; d < 3; d++) m[d] = (tA[d] + tB[d] + tC[d]) / 3;
    const inView = minx >= 0 && miny >= 0 && maxx < W && maxy < H;
    let seen = 0;
    if (onImage(a[0], a[1]) && visible(f, tA, a[0], a[1])) seen++;
    if (onImage(b[0], b[1]) && visible(f, tB, b[0], b[1])) seen++;
    if (onImage(c[0], c[1]) && visible(f, tC, c[0], c[1])) seen++;
    if (onImage(cx, cy) && visible(f, m, cx, cy)) seen++;
    if (u !== null && seen === 4 && inView) return fill(n, u);
    const pxLong = (p: number[], q: number[]) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 > minPx * minPx;
    const long: [boolean, boolean, boolean] = [pxLong(a, b) && dist2(A, B) > minEdge * minEdge, pxLong(b, c) && dist2(B, C) > minEdge * minEdge, pxLong(c, a) && dist2(C, A) > minEdge * minEdge];
    const px = Math.sqrt(Math.max((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, (b[0] - c[0]) ** 2 + (b[1] - c[1]) ** 2, (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2));
    if (!(long[0] || long[1] || long[2]) || depth >= MAX_DEPTH) {
      if (!onImage(cx, cy) || !visible(f, m, cx, cy)) return false;
      const label = L[Math.floor(cy) * W + Math.floor(cx)];
      return label >= 0 && fill(n, label);
    }
    if (seen === 0 && px < 6) return false;
    if (!n.children) {
      if (allow && !allow(n.material)) return false;
      splitLong(n, long);
    }
    let any = false;
    for (const ch of n.children!) if (visit(f, ch, depth + 1)) any = true;
    return any;
  };

  let changed = 0;
  const run = (faces: Iterable<number>) => {
    for (const f of faces) {
      if (mask && !mask.has(f)) continue;
      if (!model.codes.has(f) && allow && !allow(model.faceMaterial[f])) continue;
      const tree = model.editFace(f);
      const hit = visit(f, tree, 0);
      if (hit) changed++;
      model.editDone(f, hit);
    }
  };
  const transforms = opts.transforms?.length ? opts.transforms : [IDENTITY];
  // the first is the identity (symmetryTransforms puts it first): the stamp itself, on the triangles seen under it
  transforms.forEach((t, i) => {
    transform = t;
    mirrored = i > 0;
    run(mirrored ? copyCandidates(model, t, view, W, H, [lx0, ly0, lx1, ly1]) : candidates);
  });
  if (changed) model.touched();
  return changed;
}

/** The triangles whose copy (under `t`) lies over the stamp's box and faces the camera. */
function copyCandidates(model: PaintModel, t: Affine, view: ScreenView, W: number, H: number, box: number[]): number[] {
  const C = model.centroids, N = model.faceNormals, R = model.radii, e = view.eye;
  const p = [0, 0, 0], n = [0, 0, 0], q = [0, 0, 0];
  const out: number[] = [];
  for (let f = 0; f < model.count; f++) {
    apply(t, C[f * 3], C[f * 3 + 1], C[f * 3 + 2], p);
    applyDir(t, N[f * 3], N[f * 3 + 1], N[f * 3 + 2], n);
    if (n[0] * (p[0] - e[0]) + n[1] * (p[1] - e[1]) + n[2] * (p[2] - e[2]) > 0) continue;
    const [x, y] = view.project(p[0], p[1], p[2]);
    // how many pixels the triangle's reach is, roughly: one corner's distance on screen
    apply(t, C[f * 3] + R[f], C[f * 3 + 1], C[f * 3 + 2], q);
    const [x2, y2] = view.project(q[0], q[1], q[2]);
    const r = Math.hypot(x2 - x, y2 - y) + 2;
    if (x + r < box[0] || x - r > box[2] + 1 || y + r < box[1] || y - r > box[3] + 1) continue;
    if (x + r < 0 || y + r < 0 || x - r > W || y - r > H) continue;
    out.push(f);
  }
  return out;
}
