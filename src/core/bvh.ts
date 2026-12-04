// A bounding volume hierarchy over a mesh's triangles, so the brush visits
// only the triangles near it and a ray finds the triangle it meets without
// drawing the scene: boxes split at the middle of their triangles' centres
// along their longest side, down to a few triangles per box, kept in flat
// typed arrays (a 2M-triangle model takes about 40 MB and well under a
// second). After the vertices move (the model turned or scaled) the boxes are
// refitted rather than built again. Pure.

import type { IndexedMesh } from './mesh.ts';

/** Where a ray meets a triangle: the triangle, the distance along the ray, and the hit point's corner weights. */
export interface RayHit { face: number; t: number; weights: [number, number, number] }

const LEAF = 6;

export class TriangleIndex {
  readonly mesh: IndexedMesh;
  /** min xyz, max xyz per box */
  private box: Float32Array;
  /** a leaf: first triangle (into `order`) and count; an inner box: its second child (the first follows it) and 0 */
  private node: Uint32Array;
  private nodes = 0;
  /** the triangles, leaf by leaf */
  readonly order: Uint32Array;
  private stack = new Uint32Array(128);
  private dist = new Float64Array(128);
  /** triangles a ray passes through (one byte a triangle, non-zero: passed), as those hidden in the view are; null for none */
  skip: ArrayLike<number> | null = null;

  constructor(mesh: IndexedMesh) {
    this.mesh = mesh;
    const n = mesh.triangles.length / 3;
    this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.order[i] = i;
    let cap = Math.max(16, Math.ceil(n / 2));
    this.box = new Float32Array(cap * 6);
    this.node = new Uint32Array(cap * 2);
    if (!n) { this.nodes = 1; this.box.set([0, 0, 0, -1, -1, -1]); return; }
    const P = mesh.positions, T = mesh.triangles;
    const cen = new Float32Array(n * 3);
    for (let f = 0; f < n; f++) {
      const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
      cen[f * 3] = (P[a] + P[b] + P[c]) / 3; cen[f * 3 + 1] = (P[a + 1] + P[b + 1] + P[c + 1]) / 3; cen[f * 3 + 2] = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    }
    const order = this.order;
    // depth first: a box's first child right after it, so the second child's index is all an inner box keeps
    const work: number[] = [0, n, -1]; // start, end, parent to tell its second child (or −1)
    while (work.length) {
      const parent = work.pop()!, end = work.pop()!, start = work.pop()!;
      if (this.nodes >= cap) {
        cap = Math.ceil(cap * 1.5);
        const box = new Float32Array(cap * 6); box.set(this.box); this.box = box;
        const node = new Uint32Array(cap * 2); node.set(this.node); this.node = node;
      }
      const id = this.nodes++;
      if (parent >= 0) this.node[parent * 2] = id;
      const count = end - start;
      if (count <= LEAF) { this.node[id * 2] = start; this.node[id * 2 + 1] = count; continue; }
      // the centres' box: split its longest side in the middle
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = start; i < end; i++) {
        const f = order[i] * 3, x = cen[f], y = cen[f + 1], z = cen[f + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      const axis = dx >= dy && dx >= dz ? 0 : dy >= dz ? 1 : 2;
      const span = axis === 0 ? dx : axis === 1 ? dy : dz;
      let mid = start;
      if (span > 0) {
        const at = (axis === 0 ? x0 : axis === 1 ? y0 : z0) + span / 2;
        let i = start, j = end - 1;
        while (i <= j) {
          if (cen[order[i] * 3 + axis] < at) i++;
          else { const t = order[i]; order[i] = order[j]; order[j] = t; j--; }
        }
        mid = i;
      }
      if (mid === start || mid === end) {
        if (span === 0 && count <= LEAF * 8) { this.node[id * 2] = start; this.node[id * 2 + 1] = count; continue; } // all in one spot
        mid = (start + end) >> 1;
      }
      this.node[id * 2 + 1] = 0;
      // the second child is built after the whole first one, so it goes on the stack first
      work.push(mid, end, id, start, mid, -1);
    }
    this.refit();
  }

  /** The boxes again from the vertices (after they moved). */
  refit(): void {
    const P = this.mesh.positions, T = this.mesh.triangles, B = this.box, N = this.node, O = this.order;
    for (let id = this.nodes - 1; id >= 0; id--) {
      const o = id * 6;
      const count = N[id * 2 + 1];
      if (count) {
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let i = N[id * 2], e = i + count; i < e; i++) {
          const f = O[i] * 3;
          for (let k = 0; k < 3; k++) {
            const v = T[f + k] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
          }
        }
        B[o] = x0; B[o + 1] = y0; B[o + 2] = z0; B[o + 3] = x1; B[o + 4] = y1; B[o + 5] = z1;
      } else {
        const a = (id + 1) * 6, b = N[id * 2] * 6;
        for (let d = 0; d < 3; d++) { B[o + d] = Math.min(B[a + d], B[b + d]); B[o + 3 + d] = Math.max(B[a + 3 + d], B[b + 3 + d]); }
      }
    }
  }

  private grow(sp: number) {
    if (sp + 2 < this.stack.length) return;
    const s = new Uint32Array(this.stack.length * 2); s.set(this.stack); this.stack = s;
    const d = new Float64Array(this.stack.length); d.set(this.dist); this.dist = d;
  }

  /** Calls `visit` with every triangle whose box comes within `r` of (x, y, z): a superset of those the sphere meets. */
  sphere(x: number, y: number, z: number, r: number, visit: (f: number) => void): void {
    const B = this.box, N = this.node, O = this.order, r2 = r * r;
    let sp = 0;
    this.stack[sp++] = 0;
    while (sp) {
      const id = this.stack[--sp], o = id * 6;
      const ex = x < B[o] ? B[o] - x : x > B[o + 3] ? x - B[o + 3] : 0;
      const ey = y < B[o + 1] ? B[o + 1] - y : y > B[o + 4] ? y - B[o + 4] : 0;
      const ez = z < B[o + 2] ? B[o + 2] - z : z > B[o + 5] ? z - B[o + 5] : 0;
      if (ex * ex + ey * ey + ez * ez > r2) continue;
      const count = N[id * 2 + 1];
      if (count) { for (let i = N[id * 2], e = i + count; i < e; i++) visit(O[i]); continue; }
      this.grow(sp);
      this.stack[sp++] = N[id * 2];
      this.stack[sp++] = id + 1;
    }
  }

  /** Calls `visit` with every triangle whose box meets the box (x0, y0, z0)–(x1, y1, z1). */
  boxed(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, visit: (f: number) => void): void {
    const B = this.box, N = this.node, O = this.order;
    let sp = 0;
    this.stack[sp++] = 0;
    while (sp) {
      const id = this.stack[--sp], o = id * 6;
      if (B[o] > x1 || B[o + 3] < x0 || B[o + 1] > y1 || B[o + 4] < y0 || B[o + 2] > z1 || B[o + 5] < z0) continue;
      const count = N[id * 2 + 1];
      if (count) { for (let i = N[id * 2], e = i + count; i < e; i++) visit(O[i]); continue; }
      this.grow(sp);
      this.stack[sp++] = N[id * 2];
      this.stack[sp++] = id + 1;
    }
  }

  /** The nearest triangle a ray from (ox, oy, oz) along (dx, dy, dz) meets, from either side, beyond `near` and before `far`; null for none. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, near = 0, far = Infinity): RayHit | null {
    const B = this.box, N = this.node, O = this.order, P = this.mesh.positions, T = this.mesh.triangles;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = far, face = -1, bu = 0, bv = 0;
    const skip = this.skip;
    const enter = (id: number): number => {
      const o = id * 6;
      let t0 = (B[o] - ox) * ix, t1 = (B[o + 3] - ox) * ix;
      if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
      let u0 = (B[o + 1] - oy) * iy, u1 = (B[o + 4] - oy) * iy;
      if (u0 > u1) { const t = u0; u0 = u1; u1 = t; }
      let w0 = (B[o + 2] - oz) * iz, w1 = (B[o + 5] - oz) * iz;
      if (w0 > w1) { const t = w0; w0 = w1; w1 = t; }
      // NaN (a ray along a box's face) counts as inside
      const lo = Math.max(t0 || -Infinity, u0 || -Infinity, w0 || -Infinity, near), hi = Math.min(t1 || Infinity, u1 || Infinity, w1 || Infinity, best);
      return lo <= hi ? lo : Infinity;
    };
    if (enter(0) === Infinity) return null;
    let sp = 0;
    this.stack[0] = 0; this.dist[0] = 0; sp = 1;
    while (sp) {
      sp--;
      const id = this.stack[sp];
      if (this.dist[sp] > best) continue;
      const count = N[id * 2 + 1];
      if (count) {
        for (let i = N[id * 2], e = i + count; i < e; i++) {
          const f = O[i];
          if (skip && skip[f]) continue;
          const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
          // Möller–Trumbore, both sides
          const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
          const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (det === 0) continue;
          const inv = 1 / det;
          const sx = ox - P[a], sy = oy - P[a + 1], sz = oz - P[a + 2];
          const u = (sx * px + sy * py + sz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t < near || t >= best) continue;
          best = t; face = f; bu = u; bv = v;
        }
        continue;
      }
      // the nearer child pushed last, so it comes off the stack first
      const a = id + 1, b = N[id * 2];
      const ta = enter(a), tb = enter(b);
      this.grow(sp);
      const S = this.stack, D = this.dist;
      if (ta <= tb) {
        if (tb !== Infinity) { S[sp] = b; D[sp++] = tb; }
        if (ta !== Infinity) { S[sp] = a; D[sp++] = ta; }
      } else {
        if (ta !== Infinity) { S[sp] = a; D[sp++] = ta; }
        if (tb !== Infinity) { S[sp] = b; D[sp++] = tb; }
      }
    }
    return face < 0 ? null : { face, t: best, weights: [1 - bu - bv, bu, bv] };
  }

  /** The triangle nearest a point (within `within`), and the squared distance to it; null for none. */
  closest(x: number, y: number, z: number, within = Infinity): { face: number; d2: number } | null {
    const B = this.box, N = this.node, O = this.order, P = this.mesh.positions, T = this.mesh.triangles;
    let best = within * within, face = -1;
    let sp = 0;
    this.stack[sp++] = 0;
    while (sp) {
      const id = this.stack[--sp], o = id * 6;
      const ex = x < B[o] ? B[o] - x : x > B[o + 3] ? x - B[o + 3] : 0;
      const ey = y < B[o + 1] ? B[o + 1] - y : y > B[o + 4] ? y - B[o + 4] : 0;
      const ez = z < B[o + 2] ? B[o + 2] - z : z > B[o + 5] ? z - B[o + 5] : 0;
      if (ex * ex + ey * ey + ez * ez > best) continue;
      const count = N[id * 2 + 1];
      if (count) {
        for (let i = N[id * 2], e = i + count; i < e; i++) {
          const f = O[i], a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
          const d2 = pointTriangle2(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]);
          if (d2 < best) { best = d2; face = f; }
        }
        continue;
      }
      this.grow(sp);
      this.stack[sp++] = N[id * 2];
      this.stack[sp++] = id + 1;
    }
    return face < 0 ? null : { face, d2: best };
  }

  /**
   * As `closest`, with a squared distance of the caller's own (`dist2`, which
   * must be no less than the squared distance to the triangle's box, and
   * Infinity to pass a triangle over): the triangle it gives least, within
   * `within`; null for none.
   */
  nearest(x: number, y: number, z: number, dist2: (f: number) => number, within = Infinity): { face: number; d2: number } | null {
    const B = this.box, N = this.node, O = this.order;
    let best = within * within, face = -1;
    let sp = 0;
    this.stack[sp++] = 0;
    while (sp) {
      const id = this.stack[--sp], o = id * 6;
      const ex = x < B[o] ? B[o] - x : x > B[o + 3] ? x - B[o + 3] : 0;
      const ey = y < B[o + 1] ? B[o + 1] - y : y > B[o + 4] ? y - B[o + 4] : 0;
      const ez = z < B[o + 2] ? B[o + 2] - z : z > B[o + 5] ? z - B[o + 5] : 0;
      if (ex * ex + ey * ey + ez * ez > best) continue;
      const count = N[id * 2 + 1];
      if (count) {
        for (let i = N[id * 2], e = i + count; i < e; i++) {
          const f = O[i], d2 = dist2(f);
          if (d2 < best) { best = d2; face = f; }
        }
        continue;
      }
      // the nearer child on top, so the best found early prunes the rest
      const a = id + 1, b = N[id * 2];
      this.grow(sp);
      if (this.boxDist2(a, x, y, z) <= this.boxDist2(b, x, y, z)) { this.stack[sp++] = b; this.stack[sp++] = a; } else { this.stack[sp++] = a; this.stack[sp++] = b; }
    }
    return face < 0 ? null : { face, d2: best };
  }

  private boxDist2(id: number, x: number, y: number, z: number): number {
    const B = this.box, o = id * 6;
    const ex = x < B[o] ? B[o] - x : x > B[o + 3] ? x - B[o + 3] : 0;
    const ey = y < B[o + 1] ? B[o + 1] - y : y > B[o + 4] ? y - B[o + 4] : 0;
    const ez = z < B[o + 2] ? B[o + 2] - z : z > B[o + 5] ? z - B[o + 5] : 0;
    return ex * ex + ey * ey + ez * ez;
  }

  /** Bytes the index holds. */
  get bytes(): number { return this.order.byteLength + this.nodes * 32; }
}

/** Squared distance from a point to the triangle abc, on plain numbers (Ericson, Real-Time Collision Detection 5.1.5). */
export function pointTriangle2(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let s = 0, t = 0;
  if (d1 <= 0 && d2 <= 0) { s = 0; t = 0; } else {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { s = 1; t = 0; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { s = d1 / (d1 - d3); t = 0; }
    else if (d6 >= 0 && d5 <= d6) { s = 0; t = 1; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { s = 0; t = d2 / (d2 - d6); }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); s = 1 - w; t = w; }
    else { const denom = 1 / (va + vb + vc); s = vb * denom; t = vc * denom; }
  }
  const qx = ax + abx * s + acx * t - px, qy = ay + aby * s + acy * t - py, qz = az + abz * s + acz * t - pz;
  return qx * qx + qy * qy + qz * qz;
}
