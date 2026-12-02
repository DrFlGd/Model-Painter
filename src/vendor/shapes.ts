// Vendored from DrFlGd/Print-Factory packages/shapes/src/primitives.ts (MIT, see LICENSE-print-factory in this folder): the outlines the Shape tool lays on the surface.
// Trimmed to what is used here; the heart's welding and orientation are left out (the Shape tool measures distance to the outline, which needs neither).
/** Basic outlines, centred on the origin, counter-clockwise, in millimetres, flat as [x0, y0, x1, y1, …]. */
export type Contour = number[];

/** A regular polygon with a vertex at `rotationDeg` (0 = pointing along +X). */
export function regularPolygon(sides: number, r: number, rotationDeg = 90): Contour {
  const out: number[] = [];
  const rot = (rotationDeg * Math.PI) / 180;
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    out.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return out;
}

export function star(points: number, outer: number, inner: number, rotationDeg = 90): Contour {
  const out: number[] = [];
  const rot = (rotationDeg * Math.PI) / 180;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rot + (i / (points * 2)) * Math.PI * 2;
    out.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return out;
}

/** A heart about `size` wide, point down. */
export function heart(size: number, segments = 160): Contour {
  const k = size / 32;
  const out: number[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    // the parametric heart is about 32 wide and 29 tall, centred near (0, −1.5)
    out.push(x * k, (y + 2.5) * k);
  }
  return out;
}
