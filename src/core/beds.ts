// Printer beds, whether a model fits on one, and laying several models out on
// one. From Print Factory's packages/plate (MIT, src/vendor/LICENSE-print-factory),
// printers only, with more of them. Pure.

export interface Bed {
  id: string;
  name: string;
  /** usable X × Y, mm */
  size: [number, number];
  /** build height, mm */
  height: number;
  maker?: string;
}

export const BEDS: readonly Bed[] = [
  { id: 'bambu-a1', name: 'Bambu Lab A1', maker: 'Bambu Lab', size: [256, 256], height: 256 },
  { id: 'bambu-a1-mini', name: 'Bambu Lab A1 mini', maker: 'Bambu Lab', size: [180, 180], height: 180 },
  { id: 'bambu-p1s', name: 'Bambu Lab P1S / P1P', maker: 'Bambu Lab', size: [256, 256], height: 256 },
  { id: 'bambu-x1', name: 'Bambu Lab X1 / X1C / X1E', maker: 'Bambu Lab', size: [256, 256], height: 256 },
  { id: 'bambu-h2d', name: 'Bambu Lab H2D (one nozzle)', maker: 'Bambu Lab', size: [325, 320], height: 325 },
  { id: 'prusa-mk4', name: 'Prusa MK4 / MK4S', maker: 'Prusa', size: [250, 210], height: 220 },
  { id: 'prusa-mk3', name: 'Prusa MK3S+', maker: 'Prusa', size: [250, 210], height: 210 },
  { id: 'prusa-core-one', name: 'Prusa Core One', maker: 'Prusa', size: [250, 220], height: 270 },
  { id: 'prusa-mini', name: 'Prusa MINI+', maker: 'Prusa', size: [180, 180], height: 180 },
  { id: 'prusa-xl', name: 'Prusa XL', maker: 'Prusa', size: [360, 360], height: 360 },
  { id: 'voron-250', name: 'Voron 2.4 250', maker: 'Voron', size: [250, 250], height: 230 },
  { id: 'voron-300', name: 'Voron 2.4 300', maker: 'Voron', size: [300, 300], height: 280 },
  { id: 'voron-350', name: 'Voron 2.4 350', maker: 'Voron', size: [350, 350], height: 340 },
  { id: 'creality-k1', name: 'Creality K1 / K1C', maker: 'Creality', size: [220, 220], height: 250 },
  { id: 'creality-k1-max', name: 'Creality K1 Max', maker: 'Creality', size: [300, 300], height: 300 },
  { id: 'ender-3', name: 'Creality Ender-3 (V2, V3, S1)', maker: 'Creality', size: [220, 220], height: 250 },
  { id: 'ender-5', name: 'Creality Ender-5 S1', maker: 'Creality', size: [220, 220], height: 280 },
  { id: 'generic-200', name: 'Any 200 × 200 printer', size: [200, 200], height: 200 },
];

export const DEFAULT_BED = 'bambu-a1';

export function bedById(id: string | undefined | null): Bed {
  return BEDS.find((b) => b.id === id) ?? BEDS.find((b) => b.id === DEFAULT_BED)!;
}

export function customBed(w: number, d: number, height = 250): Bed {
  return { id: `custom-${w}x${d}x${height}`, name: `My printer ${w} × ${d} × ${height}`, size: [w, d], height };
}

/** A bed from its id: one of BEDS, or "custom-WxDxH". */
export function bedFromId(id: string | undefined | null): Bed {
  const m = /^custom-(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(id ?? '');
  if (m) return customBed(Number(m[1]), Number(m[2]), Number(m[3]));
  return bedById(id);
}

export interface Fit {
  fits: boolean;
  /** it fits only turned a quarter round Z */
  turned: boolean;
  /** what is too big, in words, when it doesn't fit */
  why: string;
}

/** Whether a model `w` × `d` × `h` mm fits on a bed (turned a quarter round Z if need be). */
export function checkFit(size: readonly number[], bed: Bed): Fit {
  const [w, d, h] = size;
  const [W, D] = bed.size;
  const e = 1e-6;
  const straight = w <= W + e && d <= D + e, turned = !straight && d <= W + e && w <= D + e;
  const tall = h > bed.height + e;
  const flat = straight || turned;
  const why = [
    !flat ? `${Math.max(w, d).toFixed(0)} × ${Math.min(w, d).toFixed(0)} mm across, the bed ${W} × ${D}` : '',
    tall ? `${h.toFixed(0)} mm tall, the printer ${bed.height}` : '',
  ].filter(Boolean).join('; ');
  return { fits: flat && !tall, turned: flat && turned, why };
}

export interface Footprint {
  /** across X and Y, mm */
  w: number;
  d: number;
}

export interface Placed {
  /** the middle of its footprint, from the bed's middle, mm */
  x: number;
  y: number;
  /** turned a quarter round Z to fit */
  turned: boolean;
  /** on the bed (false: it went past its back edge) */
  on: boolean;
}

/**
 * Lays footprints out in rows on a bed, `gap` mm apart, the deepest first
 * (a shelf packer), each turned a quarter round when that fits a row better;
 * the lot centred on the bed. Where each one goes, from the bed's middle.
 */
export function arrange(items: readonly Footprint[], bed: Bed, gap = 5): { placed: Placed[]; fits: boolean } {
  const [W, D] = bed.size;
  // lie each one with its long side across, unless that is too wide for the bed
  const dims = items.map((f) => {
    const turn = f.d > f.w && f.d <= W && f.w <= D;
    return { w: turn ? f.d : f.w, d: turn ? f.w : f.d, turned: turn };
  });
  const order = dims.map((_, i) => i).sort((a, b) => dims[b].d - dims[a].d || a - b);
  const at: { x: number; y: number }[] = new Array(items.length);
  let x = 0, y = 0, rowDepth = 0, width = 0;
  for (const i of order) {
    const b = dims[i];
    if (x > 0 && x + b.w > W) { y += rowDepth + gap; x = 0; rowDepth = 0; }
    at[i] = { x, y };
    x += b.w + gap;
    rowDepth = Math.max(rowDepth, b.d);
    width = Math.max(width, x - gap);
  }
  const depth = y + rowDepth;
  const ox = -Math.min(width, W) / 2, oy = -Math.min(depth, D) / 2;
  const placed = dims.map((b, i) => {
    const px = ox + at[i].x + b.w / 2, py = oy + at[i].y + b.d / 2;
    return { x: px, y: py, turned: b.turned, on: at[i].y + b.d <= D + 1e-6 && at[i].x + b.w <= W + 1e-6 };
  });
  return { placed, fits: placed.every((p) => p.on) };
}

/** Whether rectangles (middle x, y and size w, d) overlap or leave the bed: the indices of those that do. */
export function clashes(items: readonly { x: number; y: number; w: number; d: number }[], bed: Bed, gap = 0): Set<number> {
  const out = new Set<number>();
  const [W, D] = bed.size;
  items.forEach((a, i) => {
    if (Math.abs(a.x) + a.w / 2 > W / 2 + 1e-6 || Math.abs(a.y) + a.d / 2 > D / 2 + 1e-6) out.add(i);
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap - 1e-6 && Math.abs(a.y - b.y) < (a.d + b.d) / 2 + gap - 1e-6) { out.add(i); out.add(j); }
    }
  });
  return out;
}
