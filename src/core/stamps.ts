// Stamps that stay what they are until baked: a picture, an icon, an emoji or
// text placed on the model, kept as a record (its shapes in their colours, its
// size, angle and place) above the paint. The paint shown is the paint under
// the stamps with each stamp painted over it in order; moving, turning,
// sizing, recolouring, hiding, reordering or removing one paints again only
// the triangles it covered and covers now. Baking keeps the paint as it is and
// forgets the records. A stamp is laid on in one of two ways:
//
// - projection: seen from the direction it was placed from, flat, as a slide
//   projector would throw it (orthographic, so it no longer depends on the
//   camera afterwards); what is hidden from that direction is left alone;
// - wrap: laid over the surface from its point like a decal (surface-map.ts),
//   following the curves without stretching, over the joined surface only.
//
// Either way the stamp's shapes are drawn into a picture of labels in its own
// frame (mm), and PaintModel.paintLabels splits the triangles under it where
// its colours change, as the screen stamps always did. Paint added by hand
// over a stamp's triangles since the stamps were last put on is kept under
// them (where it differs from what the stamps had painted).
//
// The records keep, per layer, its palette colour and an optional relief
// (mm: + raised, − imprinted, 0 flush) for a later raise/imprint step, and a
// border (sticker outline) with its own contours. Pure: the page draws and
// edits them, the tests drive them.

import type { Contour } from '../vendor/contour.ts';
import { bounds, signedArea } from '../vendor/contour.ts';
import { PaintModel, MAX_DEPTH, MAX_PAINT, type FaceState, type LabelImage, type StampView, type UndoState } from './paint-model.ts';
import { surfaceMap, stampFrame, mapPoint, faceNormal, vertexFaces, MapLocator, type Vec3, type VertexFaces, type SurfaceMap } from './surface-map.ts';
import { decodePaint, encodePaint, collapse, majority, splitLong, setLeaf, CORNERS, type PaintNode, type Bary } from './paint-tree.ts';
import { manifold } from './solid.ts';
import { closestPoint } from './paint-ops/geodesic.ts';

export type StampMode = 'projection' | 'wrap';
export type StampKind = 'picture' | 'icon' | 'emoji' | 'text';
export type StampRule = 'nonzero' | 'evenodd';

/** One colour of a stamp: its shapes (in the stamp's own units, Y up) and the palette colour they paint. */
export interface StampLayer { contours: Contour[]; rule: StampRule; colour: number }

/**
 * A sticker outline round the stamp: its silhouette grown by `width` mm,
 * corners rounded by `round` mm, painted under it in `colour`. `contours` are
 * the outline in the stamp's own units (outer edges only), ready for a later
 * raise/imprint; `relief` as a layer's.
 */
export interface StampBorder {
  width: number; round: number; colour: number; contours: Contour[]; relief?: number;
  /** raised or sunk as one flat patch (its top in the stamp's plane) rather than following the surface */
  flat?: boolean;
}

export interface StampRecord {
  id: string;
  name: string;
  kind: StampKind;
  /** bottom first */
  layers: StampLayer[];
  /** per layer, mm: + raised, − imprinted, 0 flush (for a later relief step; not painted) */
  relief?: number[];
  border?: StampBorder | null;
  /** the layers' box, in their own units */
  box: { minX: number; minY: number; maxX: number; maxY: number };
  /** how wide the layers' box is on the model, mm */
  width: number;
  /** degrees, anticlockwise as seen from outside */
  angle: number;
  mode: StampMode;
  /** where its middle is: a triangle and the corner weights of the point on it */
  at: { face: number; weights: [number, number, number] };
  /** its up, in the frame of that triangle (`toFaceLocal`), so it turns and scales with the model */
  up: Vec3;
  /** for a projection: the direction it is thrown along (into the surface), in the same frame */
  look?: Vec3;
  hidden?: boolean;
}

let counter = 0;
export const newStampId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`;

// ---------- small vector help ----------

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: ArrayLike<number>): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Triangle `f`'s own frame: along its first side, across it, and its normal. */
function faceBasis(mesh: PaintModel['mesh'], f: number): [Vec3, Vec3, Vec3] {
  const P = mesh.positions, T = mesh.triangles;
  const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3;
  const t1 = unit([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]]);
  const n = faceNormal(mesh, f);
  return [t1, cross(n, t1), n];
}
/** A direction in triangle `f`'s own frame. */
export function toFaceLocal(mesh: PaintModel['mesh'], f: number, v: ArrayLike<number>): Vec3 {
  const [t1, t2, n] = faceBasis(mesh, f);
  return [dot(v, t1), dot(v, t2), dot(v, n)];
}
/** A direction given in triangle `f`'s own frame, in the world. */
export function fromFaceLocal(mesh: PaintModel['mesh'], f: number, l: ArrayLike<number>): Vec3 {
  const [t1, t2, n] = faceBasis(mesh, f);
  return unit([0, 1, 2].map((d) => t1[d] * l[0] + t2[d] * l[1] + n[d] * l[2]));
}

/** The layers' box of some layers. */
export function layersBox(layers: { contours: Contour[] }[]): StampRecord['box'] {
  const all = layers.flatMap((l) => l.contours);
  if (!all.length) return { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 };
  const b = bounds(all);
  return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
}

// ---------- the stamp's frame ----------

/** Millimetres on the model per unit of the stamp's shapes. */
export const stampScale = (r: Pick<StampRecord, 'box' | 'width'>) => r.width / Math.max(1e-9, r.box.maxX - r.box.minX);

/** Everything the stamp paints (its layers and border), in mm from its middle (the layers' box centre), before it is turned. */
export function stampExtent(r: Pick<StampRecord, 'box' | 'width' | 'border'>): { minX: number; minY: number; maxX: number; maxY: number } {
  const s = stampScale(r), cx = (r.box.minX + r.box.maxX) / 2, cy = (r.box.minY + r.box.maxY) / 2;
  let { minX, minY, maxX, maxY } = r.box;
  if (r.border?.contours.length) {
    const b = bounds(r.border.contours);
    minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
  }
  return { minX: (minX - cx) * s, minY: (minY - cy) * s, maxX: (maxX - cx) * s, maxY: (maxY - cy) * s };
}

export interface StampPlace {
  /** the stamp's middle on the model */
  origin: Vec3;
  right: Vec3;
  up: Vec3;
  /** towards the viewer for a projection, out of the surface for a wrap */
  normal: Vec3;
  /** the wrap's map of the surface */
  map?: SurfaceMap;
  locator?: MapLocator;
  /** a point of the stamp (mm from its middle, turned with it) on the model: on its plane for a projection, on the surface for a wrap (null off the map) */
  toWorld(sx: number, sy: number): Vec3 | null;
}

/** Where a stamp lies on the model. `tables` keeps the mesh's vertex → triangle table between calls. */
export function stampPlace(paint: PaintModel, r: StampRecord, tables: { vertexFaces?: VertexFaces } = {}): StampPlace {
  const mesh = paint.mesh;
  const origin = paint.point(r.at.face, r.at.weights) as Vec3;
  const upWorld = fromFaceLocal(mesh, r.at.face, r.up);
  if (r.mode === 'projection') {
    const look = r.look ? fromFaceLocal(mesh, r.at.face, r.look) : (faceNormal(mesh, r.at.face).map((x) => -x) as Vec3);
    const f = stampFrame([-look[0], -look[1], -look[2]], upWorld, r.angle);
    return {
      origin, right: f.right, up: f.up, normal: f.normal,
      toWorld: (sx, sy) => [0, 1, 2].map((d) => origin[d] + f.right[d] * sx + f.up[d] * sy) as Vec3,
    };
  }
  const e = stampExtent(r);
  const reach = Math.max(Math.hypot(e.minX, e.minY), Math.hypot(e.maxX, e.minY), Math.hypot(e.minX, e.maxY), Math.hypot(e.maxX, e.maxY));
  tables.vertexFaces ??= vertexFaces(mesh);
  const map = surfaceMap(mesh, r.at.face, r.at.weights, { radius: reach * 1.1 + 1, upHint: upWorld, angle: r.angle, vertexFaces: tables.vertexFaces, adjacency: paint.faceAdjacency });
  let locator: MapLocator | undefined;
  return {
    origin, right: map.right, up: map.up, normal: map.normal, map,
    get locator() { return (locator ??= new MapLocator(map, mesh)); },
    toWorld(sx, sy) { return (locator ??= new MapLocator(map, mesh)).point(sx, sy); },
  };
}

// ---------- drawing the stamp into labels ----------

/** Fills contours (non-zero or even-odd) into a label picture, through the affine map x' = a x + c y + e, y' = b x + d y + f, at pixel centres. */
export function fillContours(img: LabelImage, contours: Contour[], rule: StampRule, label: number, m: readonly number[]): void {
  const { labels, width: W, height: H } = img;
  const [a, b, c, d, e, f] = m;
  // the crossings of each pixel row's centre line: x and which way the edge runs
  const rowCount = new Int32Array(H + 1);
  const edges: number[] = [];
  for (const ct of contours) {
    const n = ct.length / 2;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = a * ct[i * 2] + c * ct[i * 2 + 1] + e, y0 = b * ct[i * 2] + d * ct[i * 2 + 1] + f;
      const x1 = a * ct[j * 2] + c * ct[j * 2 + 1] + e, y1 = b * ct[j * 2] + d * ct[j * 2 + 1] + f;
      if (y0 === y1) continue;
      const lo = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.5)), hi = Math.min(H - 1, Math.ceil(Math.max(y0, y1) - 0.5) - 1);
      if (hi < lo) continue;
      edges.push(x0, y0, x1, y1, lo, hi);
      for (let r = lo; r <= hi; r++) rowCount[r + 1]++;
    }
  }
  for (let r = 0; r < H; r++) rowCount[r + 1] += rowCount[r];
  const xs = new Float64Array(rowCount[H]), dirs = new Int8Array(rowCount[H]);
  const at = rowCount.slice(0, H);
  for (let k = 0; k < edges.length; k += 6) {
    const x0 = edges[k], y0 = edges[k + 1], x1 = edges[k + 2], y1 = edges[k + 3];
    const dir = y1 > y0 ? 1 : -1;
    for (let r = edges[k + 4]; r <= edges[k + 5]; r++) {
      const yc = r + 0.5;
      xs[at[r]] = x0 + ((yc - y0) * (x1 - x0)) / (y1 - y0);
      dirs[at[r]++] = dir;
    }
  }
  const order: number[] = [];
  for (let r = 0; r < H; r++) {
    const s = rowCount[r], t = rowCount[r + 1];
    if (t - s < 2) continue;
    order.length = 0;
    for (let i = s; i < t; i++) order.push(i);
    order.sort((p, q) => xs[p] - xs[q]);
    let wind = 0;
    for (let k = 0; k < order.length - 1; k++) {
      wind += rule === 'evenodd' ? 1 : dirs[order[k]];
      const inside = rule === 'evenodd' ? (wind & 1) === 1 : wind !== 0;
      if (!inside) continue;
      const from = Math.max(0, Math.ceil(xs[order[k]] - 0.5)), to = Math.min(W - 1, Math.ceil(xs[order[k + 1]] - 0.5) - 1);
      for (let x = from; x <= to; x++) labels[r * W + x] = label;
    }
  }
}

/** The stamp drawn into labels: its border, then its layers, each in its colour; and how a stamp point (mm) finds its pixel. */
export interface StampPicture { img: LabelImage; pxPerMm: number; toPixel(sx: number, sy: number, out?: [number, number]): [number, number] }

/** Pixels per mm the stamp is drawn at: fine (0.05 mm) for a small stamp, at most `maxPx` across for a big one. */
export function stampPicture(r: StampRecord, maxPx = 1600, finest = 20, byLayer = false): StampPicture {
  const s = stampScale(r), cx = (r.box.minX + r.box.maxX) / 2, cy = (r.box.minY + r.box.maxY) / 2;
  const e = stampExtent(r);
  const ppm = Math.max(0.5, Math.min(finest, maxPx / Math.max(e.maxX - e.minX, e.maxY - e.minY, 1e-6)));
  const pad = 2;
  const W = Math.max(1, Math.ceil((e.maxX - e.minX) * ppm) + pad * 2), H = Math.max(1, Math.ceil((e.maxY - e.minY) * ppm) + pad * 2);
  const img: LabelImage = { labels: new Int16Array(W * H).fill(-1), width: W, height: H };
  // a unit of the shapes → its pixel (Y down)
  const ppu = ppm * s;
  const ox = pad - (e.minX / s + cx) * ppu, oy = pad + (e.maxY / s + cy) * ppu;
  const m = [ppu, 0, 0, -ppu, ox, oy];
  // `byLayer`: each layer drawn as its number, the border as the number after the last layer's
  if (r.border?.contours.length) fillContours(img, r.border.contours, 'nonzero', byLayer ? r.layers.length : r.border.colour, m);
  r.layers.forEach((l, i) => fillContours(img, l.contours, l.rule, byLayer ? i : l.colour, m));
  const px0 = pad - e.minX * ppm, py0 = pad + e.maxY * ppm;
  return {
    img, pxPerMm: ppm,
    toPixel: (sx, sy, out = [0, 0]) => { out[0] = px0 + sx * ppm; out[1] = py0 - sy * ppm; return out; },
  };
}

// ---------- the stamp's view of the model ----------

interface Prepared { picture: StampPicture; place: StampPlace; view: StampView; faces: Int32Array }

/**
 * How the stamp sees the model: for a projection, the triangles nearest the
 * viewer along its direction (a depth buffer at up to 1024 pixels across);
 * for a wrap, the triangles of its map, each corner where the map puts it.
 */
function prepare(paint: PaintModel, r: StampRecord, picture: StampPicture, place: StampPlace): Prepared {
  const { img, toPixel } = picture;
  const W = img.width, H = img.height;
  if (place.map) {
    const map = place.map, mesh = paint.mesh, uv: [number, number] = [0, 0];
    const view: StampView = {
      project: () => [-1, -1],
      projectFace: (f, w) => { mapPoint(map, mesh, f, w, uv); return toPixel(uv[0], uv[1]); },
      visible: (f) => map.inMap[f] === 1,
    };
    return { picture, place, view, faces: map.faces };
  }
  const k = Math.min(1, 1024 / Math.max(W, H));
  const zw = Math.max(1, Math.ceil(W * k)), zh = Math.max(1, Math.ceil(H * k));
  const depth = new Float32Array(zw * zh).fill(-Infinity), ids = new Int32Array(zw * zh).fill(-1);
  const { origin: o, right: R, up: U, normal: N } = place;
  const e = stampExtent(r);
  const reach = Math.max(Math.hypot(e.minX, e.minY), Math.hypot(e.maxX, e.minY), Math.hypot(e.minX, e.maxY), Math.hypot(e.maxX, e.maxY));
  const C = paint.centroids, rad = paint.radii, P = paint.mesh.positions, T = paint.mesh.triangles;
  const px: number[] = [0, 0, 0], py: number[] = [0, 0, 0], pz: number[] = [0, 0, 0];
  const tmp: [number, number] = [0, 0];
  for (let f = 0; f < paint.count; f++) {
    const dx = C[f * 3] - o[0], dy = C[f * 3 + 1] - o[1], dz = C[f * 3 + 2] - o[2];
    const sx = dx * R[0] + dy * R[1] + dz * R[2], sy = dx * U[0] + dy * U[1] + dz * U[2];
    if (Math.hypot(sx, sy) > reach + rad[f] + 1) continue;
    for (let c = 0; c < 3; c++) {
      const v = T[f * 3 + c] * 3;
      const qx = P[v] - o[0], qy = P[v + 1] - o[1], qz = P[v + 2] - o[2];
      toPixel(qx * R[0] + qy * R[1] + qz * R[2], qx * U[0] + qy * U[1] + qz * U[2], tmp);
      px[c] = tmp[0] * k; py[c] = tmp[1] * k; pz[c] = qx * N[0] + qy * N[1] + qz * N[2];
    }
    const x0 = Math.max(0, Math.floor(Math.min(px[0], px[1], px[2]))), x1 = Math.min(zw - 1, Math.ceil(Math.max(px[0], px[1], px[2])));
    const y0 = Math.max(0, Math.floor(Math.min(py[0], py[1], py[2]))), y1 = Math.min(zh - 1, Math.ceil(Math.max(py[0], py[1], py[2])));
    if (x1 < x0 || y1 < y0) continue;
    const det = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0]);
    if (Math.abs(det) < 1e-12) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5 - px[0], cy = y + 0.5 - py[0];
      const l1 = (cx * (py[2] - py[0]) - (px[2] - px[0]) * cy) / det;
      const l2 = ((px[1] - px[0]) * cy - cx * (py[1] - py[0])) / det;
      if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
      const z = pz[0] + (pz[1] - pz[0]) * l1 + (pz[2] - pz[0]) * l2;
      const i = y * zw + x;
      if (z > depth[i]) { depth[i] = z; ids[i] = f; }
    }
  }
  const seen = new Set<number>();
  for (let i = 0; i < ids.length; i++) if (ids[i] >= 0) seen.add(ids[i]);
  // and their neighbours facing the same way, so triangles too small to own a pixel come along
  const Nf = paint.faceNormals, adj = paint.faceAdjacency;
  const side = (f: number) => Math.sign(Nf[f * 3] * N[0] + Nf[f * 3 + 1] * N[1] + Nf[f * 3 + 2] * N[2]);
  const faces = new Set(seen);
  for (const f of seen) {
    const s = side(f);
    for (let j = 0; j < 3; j++) { const g = adj[f * 3 + j]; if (g >= 0 && !seen.has(g) && side(g) === s) faces.add(g); }
  }
  const project = (x: number, y: number, z: number): [number, number] => {
    const qx = x - o[0], qy = y - o[1], qz = z - o[2];
    return toPixel(qx * R[0] + qy * R[1] + qz * R[2], qx * U[0] + qy * U[1] + qz * U[2]);
  };
  const view: StampView = {
    project,
    visible: (f, x, y) => {
      const zx = Math.floor(x * k), zy = Math.floor(y * k);
      if (zx < 0 || zy < 0 || zx >= zw || zy >= zh) return false;
      const g = ids[zy * zw + zx];
      return g === f || (g >= 0 && paint.touches(f, g));
    },
  };
  return { picture, place, view, faces: Int32Array.from(faces) };
}

// ---------- paint added by hand under the stamps ----------

/** Two triangles in corner weights overlap by more than a hair (touching sides do not count). */
function overlaps(a: Bary[], b: Bary[]): boolean {
  const eps = 1e-12;
  for (const tri of [a, b]) for (let i = 0; i < 3; i++) {
    const p = tri[i], q = tri[(i + 1) % 3];
    const nx = -(q[2] - p[2]), ny = q[1] - p[1];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of a) { const t = v[1] * nx + v[2] * ny; a0 = Math.min(a0, t); a1 = Math.max(a1, t); }
    for (const v of b) { const t = v[1] * nx + v[2] * ny; b0 = Math.min(b0, t); b1 = Math.max(b1, t); }
    if (a1 <= b0 + eps || b1 <= a0 + eps) return false;
  }
  return true;
}

/** The one colour of a tree over a region: −2 nowhere in it, −1 more than one. */
function colourOver(n: PaintNode, region: Bary[]): number {
  if (!overlaps(n.v, region)) return -2;
  if (!n.children) return n.material;
  let found = -2;
  for (const c of n.children) {
    const k = colourOver(c, region);
    if (k === -2) continue;
    if (k === -1) return -1;
    if (found === -2) found = k; else if (found !== k) return -1;
  }
  return found;
}

/** A tree's colour at a point (corner weights). */
function colourAtPoint(n: PaintNode, p: Bary): number {
  if (!n.children) return n.material;
  let best: PaintNode = n.children[0], bestIn = -Infinity;
  for (const c of n.children) {
    const [a, b, d] = c.v;
    const det = (b[1] - a[1]) * (d[2] - a[2]) - (d[1] - a[1]) * (b[2] - a[2]);
    if (Math.abs(det) < 1e-18) continue;
    const l1 = ((p[1] - a[1]) * (d[2] - a[2]) - (d[1] - a[1]) * (p[2] - a[2])) / det;
    const l2 = ((b[1] - a[1]) * (p[2] - a[2]) - (p[1] - a[1]) * (b[2] - a[2])) / det;
    const inside = Math.min(1 - l1 - l2, l1, l2);
    if (inside > bestIn) { bestIn = inside; best = c; }
  }
  return colourAtPoint(best, p);
}

const treeOfState = (s: FaceState): PaintNode => (s.code && decodePaint(s.code, (k) => Math.max(0, k - 1))) || { v: CORNERS, material: s.m };
const sameState = (a: FaceState, b: FaceState) => a.m === b.m && (a.code ?? '') === (b.code ?? '');

/**
 * Triangle `f`'s paint under the stamps after a change by hand: where the
 * paint now differs from what the stamps last left, the paint now; elsewhere
 * the paint that was under them.
 */
export function paintUnder(paint: PaintModel, f: number, under: FaceState, stamped: FaceState, now: FaceState, minEdge = 0.05): FaceState {
  if (!stamped.code && !now.code) return stamped.m !== now.m ? now : under;
  const tb = treeOfState(under), tw = treeOfState(stamped), tn = treeOfState(now);
  const out: PaintNode = { v: CORNERS, material: 0 };
  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  const e2 = minEdge * minEdge;
  const d2 = (p: number[], q: number[]) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  const build = (n: PaintNode, depth: number) => {
    const ub = colourOver(tb, n.v), uw = colourOver(tw, n.v), un = colourOver(tn, n.v);
    if (ub >= 0 && uw >= 0 && un >= 0) { setLeaf(n, un !== uw ? un : ub); return; }
    paint.point(f, n.v[0], A); paint.point(f, n.v[1], B); paint.point(f, n.v[2], C);
    const long: [boolean, boolean, boolean] = [d2(A, B) > e2, d2(B, C) > e2, d2(C, A) > e2];
    if (!(long[0] || long[1] || long[2]) || depth >= MAX_DEPTH) {
      const m: Bary = [(n.v[0][0] + n.v[1][0] + n.v[2][0]) / 3, (n.v[0][1] + n.v[1][1] + n.v[2][1]) / 3, (n.v[0][2] + n.v[1][2] + n.v[2][2]) / 3];
      const cn = colourAtPoint(tn, m), cw = colourAtPoint(tw, m);
      setLeaf(n, cn !== cw ? cn : colourAtPoint(tb, m));
      return;
    }
    splitLong(n, long);
    for (const c of n.children!) build(c, depth + 1);
  };
  build(out, 0);
  if (collapse(out)) return { m: out.material, code: undefined };
  return { m: majority(out), code: encodePaint(out, (m) => m + 1) };
}

// ---------- the stack ----------

export interface StampStackState { records: StampRecord[]; base: Map<number, FaceState>; written: Map<number, FaceState> }

/**
 * The stamps on one model's paint, in order (the last on top). It is the
 * paint's extra undo state: a step that changes the stamps keeps them, and
 * the paint under them, as they were.
 */
export class StampStack implements UndoState {
  records: StampRecord[] = [];
  /** each triangle under a stamp: its paint under the stamps */
  private base = new Map<number, FaceState>();
  /** and its paint as the stamps last left it */
  private written = new Map<number, FaceState>();
  private cache = new WeakMap<StampRecord, Prepared>();
  private pictures = new WeakMap<StampLayer[], { width: number; border: StampBorder | null | undefined; box: StampRecord['box']; picture: StampPicture }>();
  private tables: { vertexFaces?: VertexFaces } = {};
  /** called after undo or redo put other stamps back */
  onChange: (() => void) | null = null;

  readonly paint: PaintModel;

  constructor(paint: PaintModel) {
    this.paint = paint;
    paint.extra = this;
  }

  save(): StampStackState { return { records: this.records.slice(), base: new Map(this.base), written: new Map(this.written) }; }

  load(state: unknown): void {
    const s = state as StampStackState;
    this.records = s.records.slice();
    this.base = new Map(s.base);
    this.written = new Map(s.written);
    this.onChange?.();
  }

  /** After the model's vertices moved (turned or sized): every stamp is laid on again when next painted. */
  moved(): void { this.cache = new WeakMap(); this.tables = {}; }

  /** The paint under the stamps, for a project (each triangle under one). */
  get under(): Map<number, FaceState> { return new Map(this.base); }

  /** Puts stamps back as a project kept them, on the paint as it is (no undo). */
  restore(records: StampRecord[], under: Map<number, FaceState>): void {
    this.records = records.slice();
    this.base = new Map();
    this.written = new Map();
    for (const [f, s] of under) {
      if (f < 0 || f >= this.paint.count) continue;
      this.base.set(f, s);
      this.written.set(f, this.paint.faceState(f));
    }
  }

  /**
   * Lays `records` on the paint as it is, with no step of undo (on a model
   * made again from another): `under(f)` is the paint under them on a
   * triangle they cover (null: the paint there now), and they are painted
   * over it.
   */
  relay(records: StampRecord[], under: (f: number) => FaceState | null): void {
    this.records = records.slice();
    this.base = new Map();
    this.written = new Map();
    this.moved();
    const faces = new Set<number>();
    for (const r of this.records) if (!r.hidden) for (const f of this.footprint(r)) faces.add(f);
    for (const f of faces) { const s = under(f); if (s) this.base.set(f, s); }
    if (faces.size) this.repaint(faces);
  }

  /** Where a stamp lies (for the page's outline and handles). */
  place(r: StampRecord): StampPlace {
    return this.cache.get(r)?.place ?? stampPlace(this.paint, r, this.tables);
  }

  /** The stamp drawn into labels at its size (kept while its shapes, size and border stay). */
  picture(r: StampRecord): StampPicture {
    const c = this.pictures.get(r.layers);
    if (c && c.width === r.width && c.border === r.border && c.box === r.box) return c.picture;
    const picture = stampPicture(r);
    this.pictures.set(r.layers, { width: r.width, border: r.border, box: r.box, picture });
    return picture;
  }

  private prepared(r: StampRecord): Prepared {
    let p = this.cache.get(r);
    if (!p) { p = prepare(this.paint, r, this.picture(r), stampPlace(this.paint, r, this.tables)); this.cache.set(r, p); }
    return p;
  }

  /** The triangles a stamp may paint. */
  footprint(r: StampRecord): Int32Array { return this.prepared(r).faces; }

  private layered = new WeakMap<StampRecord, { faces: Set<number>; picture: StampPicture }>();

  /**
   * Which of a stamp's layers shows at a point of triangle `f` (its corner
   * weights): the layer's index, `layers.length` for the border, −1 for none.
   */
  layerAt(r: StampRecord, f: number, w: ArrayLike<number>): number {
    const p = this.prepared(r);
    let l = this.layered.get(r);
    if (!l) { l = { faces: new Set(p.faces), picture: stampPicture(r, 1600, 20, true) }; this.layered.set(r, l); }
    if (!l.faces.has(f)) return -1;
    let x: number, y: number;
    if (p.view.projectFace) [x, y] = p.view.projectFace(f, w);
    else {
      const P = this.paint.mesh.positions, T = this.paint.mesh.triangles, q = [0, 0, 0];
      for (let c = 0; c < 3; c++) for (let d = 0; d < 3; d++) q[d] += w[c] * P[T[f * 3 + c] * 3 + d];
      [x, y] = p.view.project(q[0], q[1], q[2]);
      if (!p.view.visible(f, x, y)) return -1;
    }
    const img = l.picture.img, ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= img.width || iy >= img.height) return -1;
    return img.labels[iy * img.width + ix];
  }

  /**
   * Makes the stamps `next` (new records for changed ones; the same records
   * for those kept), painting again the triangles of every stamp added,
   * removed, changed or moved in the order. One step of undo. Returns how
   * many triangles' paint changed.
   */
  set(next: StampRecord[]): number {
    const prev = this.records;
    const before = new Set(prev), after = new Set(next);
    const affected = new Set<number>();
    const cover = (r: StampRecord) => { if (!r.hidden) for (const f of this.footprint(r)) affected.add(f); };
    for (const r of prev) if (!after.has(r)) cover(r);
    for (const r of next) if (!before.has(r)) cover(r);
    const kept = next.filter((r) => before.has(r)), keptBefore = prev.filter((r) => after.has(r));
    for (let i = 0; i < kept.length; i++) if (kept[i] !== keptBefore[i]) cover(kept[i]);
    this.paint.snapshot();
    this.paint.rememberExtra();
    this.records = next.slice();
    return this.repaint(affected);
  }

  add(r: StampRecord): number { return this.set([...this.records, r]); }
  update(r: StampRecord): number { return this.set(this.records.map((x) => (x.id === r.id ? r : x))); }
  remove(id: string): number { return this.set(this.records.filter((x) => x.id !== id)); }
  byId(id: string): StampRecord | undefined { return this.records.find((r) => r.id === id); }

  /** Moves a stamp `by` places up (towards the top) or down the order. */
  reorder(id: string, by: number): number {
    const i = this.records.findIndex((r) => r.id === id);
    const j = Math.max(0, Math.min(this.records.length - 1, i + by));
    if (i < 0 || i === j) return 0;
    const next = this.records.slice();
    const [r] = next.splice(i, 1);
    next.splice(j, 0, r);
    return this.set(next);
  }

  /** Keeps the paint as it is and forgets the stamps (one step of undo). */
  bake(): void {
    if (!this.records.length) return;
    this.paint.snapshot();
    this.drop();
  }

  /** Forgets the stamps in the step under way, the paint left as it is (after a change to the whole paint). */
  drop(): void {
    if (!this.records.length && !this.base.size) return;
    this.paint.rememberExtra();
    this.records = [];
    this.base.clear();
    this.written.clear();
  }

  /**
   * Forgets, in the step under way, the stamps lying on any triangle `faces`
   * marks with 1 (shown or hidden), the paint left as it is: what drop()
   * does for a change to the whole paint, for a change to those triangles
   * alone (one material painted again from its texture). The other stamps
   * stay stamps, with the paint under them. Returns how many were forgotten.
   */
  dropOn(faces: ArrayLike<number>): number {
    const gone = this.records.filter((r) => Array.prototype.some.call(this.footprint(r), (f: number) => !!faces[f]));
    if (!gone.length) return 0;
    this.paint.rememberExtra();
    this.records = this.records.filter((r) => !gone.includes(r));
    // the paint under the stamps kept only where a stamp kept lies
    const still = new Set<number>();
    for (const r of this.records) for (const f of this.footprint(r)) still.add(f);
    for (const f of [...this.base.keys()]) if (!still.has(f)) { this.base.delete(f); this.written.delete(f); }
    return gone.length;
  }

  /** Gives every colour another (`map[old] = new`), after the paint's own remap in the same step. */
  remap(map: ArrayLike<number>): void {
    if (!this.records.length && !this.base.size) return;
    this.paint.rememberExtra();
    const to = (c: number) => map[c] ?? 0;
    this.records = this.records.map((r) => ({ ...r, layers: r.layers.map((l) => ({ ...l, colour: to(l.colour) })), border: r.border ? { ...r.border, colour: to(r.border.colour) } : r.border }));
    for (const [f, s] of this.base) {
      const t = treeOfState(s);
      const walk = (n: PaintNode) => { if (n.children) n.children.forEach(walk); else n.material = to(n.material); };
      walk(t);
      this.base.set(f, collapse(t) ? { m: t.material, code: undefined } : { m: majority(t), code: encodePaint(t, (m) => m + 1) });
    }
    for (const f of this.written.keys()) this.written.set(f, this.paint.faceState(f));
  }

  /** Paints the triangles `faces` again: their paint under the stamps, then every stamp shown, in order. */
  private repaint(faces: Set<number>): number {
    const P = this.paint;
    const was = new Map<number, FaceState>();
    for (const f of faces) {
      const now = P.faceState(f);
      was.set(f, now);
      const b = this.base.get(f), w = this.written.get(f);
      if (!b) this.base.set(f, now);
      else if (w && !sameState(now, w)) this.base.set(f, paintUnder(P, f, b, w, now));
    }
    P.writeFaces([...faces].map((f) => [f, this.base.get(f)!] as [number, FaceState]));
    const under = new Set<number>();
    for (const r of this.records) {
      if (r.hidden) continue;
      const p = this.prepared(r);
      const mine: number[] = [];
      for (const f of p.faces) if (faces.has(f)) { mine.push(f); under.add(f); }
      if (mine.length) P.paintLabels(p.picture.img, p.view, mine);
    }
    let changed = 0;
    for (const f of faces) {
      const now = P.faceState(f);
      if (!sameState(now, was.get(f)!)) changed++;
      if (under.has(f)) this.written.set(f, now);
      else { this.base.delete(f); this.written.delete(f); }
    }
    return changed;
  }
}

// ---------- the sticker border ----------

/**
 * A sticker outline round shapes (in their own units): their silhouette grown
 * by `width`, its corners rounded by `round` (grown by `round` more and shrunk
 * back, which also bridges gaps narrower than twice that), holes filled. As
 * Print Factory's clicker and fridge magnet grow their outline round a traced
 * picture (modules/clicker/src/build.ts, modules/magnet/src/build.ts
 * `filled()`), with manifold-3d's CrossSection offset.
 */
export async function borderContours(layers: { contours: Contour[]; rule: StampRule }[], width: number, round = 0): Promise<Contour[]> {
  if (!(width > 0)) return [];
  const { CrossSection } = await manifold();
  const made: { delete(): void }[] = [];
  const steps = (r: number) => Math.max(24, Math.min(96, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.01 / Math.max(r, 0.01))))));
  try {
    const parts = layers.map((l) => {
      const polys = l.contours.filter((c) => c.length >= 6).map((c) => {
        const p: [number, number][] = [];
        for (let i = 0; i < c.length; i += 2) p.push([c[i], c[i + 1]]);
        return p;
      });
      const cs = new CrossSection(polys, l.rule === 'evenodd' ? 'EvenOdd' : 'NonZero');
      made.push(cs);
      return cs;
    });
    if (!parts.length) return [];
    const all = CrossSection.union(parts);
    made.push(all);
    const r = Math.max(0, round);
    let grown = all.offset(width + r, r > 0 ? 'Round' : 'Miter', 2, steps(width + r));
    made.push(grown);
    if (r > 0) { grown = grown.offset(-r, 'Round', 2, steps(r)); made.push(grown); }
    const simple = grown.simplify(1e-4 * Math.max(width, 1));
    made.push(simple);
    return simple.toPolygons().map((p) => p.flatMap(([x, y]) => [x, y])).filter((c) => signedArea(c) > 0);
  } finally {
    for (const m of made) m.delete();
  }
}

/** A stamp with a border `width` mm wide, corners rounded `round` mm, in `colour` (or none for width 0). */
export async function withBorder(r: StampRecord, width: number, round: number, colour: number): Promise<StampRecord> {
  if (!(width > 0)) return { ...r, border: null };
  const s = stampScale(r);
  const contours = await borderContours(r.layers, width / s, round / s);
  return { ...r, border: { width, round, colour, contours, ...(r.border?.relief !== undefined ? { relief: r.border.relief } : {}), ...(r.border?.flat ? { flat: true } : {}) } };
}

// ---------- making one ----------

export interface NewStamp {
  name: string;
  kind: StampKind;
  layers: StampLayer[];
  width: number;
  angle: number;
  mode: StampMode;
  /** where: a triangle and the corner weights of the point on it */
  face: number;
  weights: [number, number, number];
  /** the up of the view it was placed from */
  up: Vec3;
  /** the direction it was seen along (into the model), for a projection */
  look?: Vec3;
}

export function makeStamp(paint: PaintModel, s: NewStamp): StampRecord {
  const mesh = paint.mesh;
  const look = s.look ?? (faceNormal(mesh, s.face).map((x) => -x) as Vec3);
  return {
    id: newStampId(), name: s.name, kind: s.kind, layers: s.layers, box: layersBox(s.layers),
    width: s.width, angle: s.angle, mode: s.mode,
    at: { face: s.face, weights: s.weights },
    up: toFaceLocal(mesh, s.face, s.up),
    ...(s.mode === 'projection' ? { look: toFaceLocal(mesh, s.face, look) } : {}),
  };
}

/** The paint under a stamp as one colour (its finer paint follows triangles that are not there on another model). */
const plainly = (s: FaceState | undefined): FaceState | null => (s ? { m: s.m, code: undefined } : null);

/**
 * The stamps of `from` laid on `to`, a model made from it (made watertight,
 * given relief): each at the nearest point of `to` facing its way. The paint
 * under them is taken from `from` (one colour a triangle), or with
 * `painted: 'under'` is `to`'s own (made from the paint under the stamps). A
 * stamp `keep` turns down stays only as paint. Returns how many did.
 */
export function carryStamps(from: StampStack, to: StampStack, o: { keep?: (r: StampRecord) => boolean; painted?: 'stamped' | 'under' } = {}): number {
  const a = from.paint, b = to.paint;
  const out: StampRecord[] = [];
  for (const r of from.records) {
    if (o.keep && !o.keep(r)) continue;
    const p = a.point(r.at.face, r.at.weights);
    const hit = closestPoint(b, p, faceNormal(a.mesh, r.at.face)) ?? closestPoint(b, p);
    if (!hit) continue;
    const up = fromFaceLocal(a.mesh, r.at.face, r.up);
    const look = r.look ? fromFaceLocal(a.mesh, r.at.face, r.look) : null;
    out.push({ ...r, at: { face: hit.face, weights: hit.weights }, up: toFaceLocal(b.mesh, hit.face, up), ...(look ? { look: toFaceLocal(b.mesh, hit.face, look) } : {}) });
  }
  if (o.painted === 'under') { to.relay(out, () => null); return from.records.length - out.length; }
  const under = from.under;
  const C = b.centroids, N = b.faceNormals;
  to.relay(out, (f) => {
    const hit = closestPoint(a, [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]], [N[f * 3], N[f * 3 + 1], N[f * 3 + 2]]);
    return hit ? plainly(under.get(hit.face)) : null;
  });
  return from.records.length - out.length;
}

/**
 * The stamps of a mirrored model on it (the same triangles, their second and
 * third corners swapped; `flip` mirrors a direction), its paint mirrored from
 * the paint under them: each where it was, still reading the right way round.
 */
export function mirrorStamps(records: StampRecord[], before: PaintModel['mesh'], to: StampStack, flip: (v: Vec3) => Vec3): void {
  const after = to.paint.mesh;
  const out = records.map((r) => {
    const f = r.at.face, w = r.at.weights;
    const up = flip(fromFaceLocal(before, f, r.up));
    const look = r.look ? flip(fromFaceLocal(before, f, r.look)) : null;
    return { ...r, at: { face: f, weights: [w[0], w[2], w[1]] as [number, number, number] }, up: toFaceLocal(after, f, up), ...(look ? { look: toFaceLocal(after, f, look) } : {}) };
  });
  to.relay(out, () => null);
}

/** The same stamp at another place (a triangle, weights, and the view's up and direction there). */
export function movedStamp(paint: PaintModel, r: StampRecord, face: number, weights: [number, number, number], up: Vec3, look?: Vec3): StampRecord {
  const mesh = paint.mesh;
  const l = look ?? (r.look ? fromFaceLocal(mesh, r.at.face, r.look) : (faceNormal(mesh, face).map((x) => -x) as Vec3));
  return { ...r, at: { face, weights }, up: toFaceLocal(mesh, face, up), ...(r.mode === 'projection' ? { look: toFaceLocal(mesh, face, l) } : { look: undefined }) };
}

/** A record read from a project: the fields checked, so a damaged file gives no stamp rather than a broken one. */
export function readStamp(x: unknown, faces: number): StampRecord | null {
  const r = x as StampRecord;
  if (!r || typeof r !== 'object' || !Array.isArray(r.layers) || !r.at || !(r.at.face >= 0 && r.at.face < faces)) return null;
  if (!Array.isArray(r.at.weights) || r.at.weights.length !== 3 || !Array.isArray(r.up) || r.up.length !== 3) return null;
  if (!(r.width > 0) || (r.mode !== 'projection' && r.mode !== 'wrap')) return null;
  const layers = r.layers.filter((l) => l && Array.isArray(l.contours)).map((l) => ({ contours: l.contours, rule: (l.rule === 'evenodd' ? 'evenodd' : 'nonzero') as StampRule, colour: Math.max(0, Math.min(MAX_PAINT - 1, l.colour | 0)) }));
  if (!layers.length) return null;
  return {
    id: String(r.id || newStampId()), name: String(r.name ?? 'Stamp'), kind: (['picture', 'icon', 'emoji', 'text'] as const).includes(r.kind) ? r.kind : 'picture',
    layers, ...(Array.isArray(r.relief) ? { relief: r.relief.map(Number) } : {}),
    border: r.border && Array.isArray(r.border.contours) ? { width: Number(r.border.width) || 0, round: Number(r.border.round) || 0, colour: Math.max(0, Math.min(MAX_PAINT - 1, r.border.colour | 0)), contours: r.border.contours, ...(r.border.relief !== undefined ? { relief: Number(r.border.relief) } : {}), ...(r.border.flat ? { flat: true } : {}) } : null,
    box: r.box ?? layersBox(layers), width: r.width, angle: Number(r.angle) || 0, mode: r.mode,
    at: { face: r.at.face, weights: [Number(r.at.weights[0]), Number(r.at.weights[1]), Number(r.at.weights[2])] },
    up: [Number(r.up[0]), Number(r.up[1]), Number(r.up[2])],
    ...(Array.isArray(r.look) && r.look.length === 3 ? { look: [Number(r.look[0]), Number(r.look[1]), Number(r.look[2])] as Vec3 } : {}),
    ...(r.hidden ? { hidden: true } : {}),
  };
}
