// Keep every edge touching an unselected triangle intact. Seed isolated faces
// at their centres so even a single selected triangle can carry relief.
import {
  edgeForVertexCount,
  joinTriangles,
  pickTriangles,
  surfaceArea,
  uniqueEdges,
  type Progress,
  type RMesh,
} from './rmesh.ts';
import { splitLongEdges } from './subdivide.ts';

export function refineSelected(
  base: RMesh,
  area: Uint8Array,
  target: number,
  smooth: number,
  progress?: Progress,
  needInterior = true,
) {
  if (area.length !== base.material.length) throw new Error('Select faces on the current model again.');
  const selected: number[] = [],
    outside: number[] = [];
  for (let f = 0; f < area.length; f++) (area[f] ? selected : outside).push(f);
  let patch = pickTriangles(base, selected);
  const rest = pickTriangles(base, outside);
  const initial = base.positions.length / 3;
  const spacing = edgeForVertexCount(surfaceArea(base.positions, base.triangles), Math.max(4, target));
  const { faceEdge } = uniqueEdges(base.triangles, initial);
  const locked = new Set<number>();
  for (const f of outside) for (let k = 0; k < 3; k++) locked.add(faceEdge[3 * f + k]);
  const fixedVertex = new Uint8Array(initial);
  for (const v of rest.triangles) fixedVertex[v] = 1;
  const boundary = new Set<number>();
  const edgeKey = (a: number, b: number) => Math.min(a, b) * initial + Math.max(a, b);
  const copies: number[] = [],
    sides: number[] = [];
  let centres = 0;
  for (let i = 0; i < selected.length; i++) {
    const f = selected[i];
    let fixed = 0;
    for (let k = 0; k < 3; k++)
      if (locked.has(faceEdge[3 * f + k])) {
        boundary.add(edgeKey(base.triangles[3 * f + k], base.triangles[3 * f + ((k + 1) % 3)]));
        fixed++;
      }
    if (
      (fixed === 3 && initial + centres < target) ||
      (needInterior && base.triangles.subarray(3 * f, 3 * f + 3).every((v) => fixedVertex[v]))
    ) {
      centres++;
      for (let k = 0; k < 3; k++) {
        copies.push(i);
        sides.push(k);
      }
    } else {
      copies.push(i);
      sides.push(-1);
    }
  }
  if (centres) {
    const seeded = pickTriangles(patch, copies);
    seeded.positions = new Float64Array((initial + centres) * 3);
    seeded.positions.set(base.positions);
    let v = initial - 1;
    for (let i = 0; i < copies.length; i++) {
      const k = sides[i];
      if (k < 0) continue;
      const f = copies[i],
        t = patch.triangles.subarray(3 * f, 3 * f + 3);
      if (k === 0) {
        v++;
        for (let d = 0; d < 3; d++)
          seeded.positions[3 * v + d] =
            (base.positions[3 * t[0] + d] + base.positions[3 * t[1] + d] + base.positions[3 * t[2] + d]) / 3;
      }
      seeded.triangles.set([t[k], t[(k + 1) % 3], v], 3 * i);
      for (const [key, width] of [
        ['uvs', 2],
        ['normals', 3],
        ['bary', 3],
      ] as const) {
        const src = patch[key],
          dst = seeded[key];
        if (!src || !dst) continue;
        for (let d = 0; d < width; d++) {
          const o = 3 * f * width + d,
            j = 3 * i * width + d;
          dst[j] = src[o + k * width];
          dst[j + width] = src[o + ((k + 1) % 3) * width];
          dst[j + 2 * width] = (src[o] + src[o + width] + src[o + 2 * width]) / 3;
        }
      }
    }
    patch = seeded;
  }
  const allowed = (a: number, b: number) => a >= initial || b >= initial || !boundary.has(edgeKey(a, b));
  // A long fixed edge can never meet the spacing. Stop once even the
  // original longest edge could have reached the spacing by bisection.
  let longest = spacing;
  for (let i = 0; i < patch.triangles.length; i++) {
    const a = 3 * patch.triangles[i],
      b = 3 * patch.triangles[i % 3 === 2 ? i - 2 : i + 1];
    const p = patch.positions;
    longest = Math.max(longest, Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]));
  }
  const passes = Math.ceil(Math.log2(longest / spacing)) + 2;
  for (let pass = 0; pass < passes && patch.positions.length / 3 < target; pass++) {
    const n = patch.positions.length / 3;
    const next = splitLongEdges(patch, spacing, smooth, target - n, undefined, allowed);
    if (!next.count || !next.mesh) break;
    patch = next.mesh;
    progress?.((patch.positions.length / 3 - initial) / Math.max(1, target - initial), 'Refining the selection');
  }
  return { mesh: joinTriangles([rest, patch], patch.positions), spacing, notes: [] as string[] };
}
