// Paint by height and by slope: everything above a height (or in bands of
// height, each its own colour), or everything whose surface faces up (or
// down) within an angle. A soft edge mixes the two colours over a band with
// ordered dithering, a dot pattern at sub-triangle level that prints as a
// blend. Pure.

import { bayer, KEEP, type Field } from './field.ts';

/** From `from` mm upwards (until the next band), colour `colour`. */
export interface HeightBand { from: number; colour: number }

export interface HeightSettings {
  /** the bands, any order; below the lowest the paint is left as it is */
  bands: HeightBand[];
  /** heights are measured from here (the model's bottom), along `axis` */
  base: number;
  axis?: 0 | 1 | 2;
  /** the width of the soft edge between bands (mm, 0: a hard edge) */
  soft?: number;
  /** the dither's cell (mm, default 0.4) */
  grain?: number;
}

export function heightField(s: HeightSettings): Field {
  const bands = s.bands.filter((b) => Number.isFinite(b.from) && b.colour >= 0).slice().sort((a, b) => a.from - b.from);
  const axis = s.axis ?? 2, base = s.base, soft = Math.max(0, s.soft ?? 0), half = soft / 2, grain = s.grain ?? 0.4;
  const hard = (h: number) => { let c = KEEP; for (const b of bands) if (h >= b.from) c = b.colour; return c; };
  const height = (x: number, y: number, z: number) => (axis === 0 ? x : axis === 1 ? y : z) - base;
  return {
    at(x, y, z, nx, ny, nz) {
      const h = height(x, y, z);
      if (half > 0) {
        for (let i = 0; i < bands.length; i++) {
          const e = bands[i].from;
          if (h >= e - half && h < e + half) {
            const below = i ? bands[i - 1].colour : KEEP;
            return (h - (e - half)) / soft > bayer(x, y, z, nx, ny, nz, grain) ? bands[i].colour : below;
          }
        }
      }
      return hard(h);
    },
    ball(x, y, z, r) {
      const h = height(x, y, z);
      for (const b of bands) if (h + r >= b.from - half && h - r < b.from + half) return undefined;
      return hard(h);
    },
  };
}

export interface SlopeSettings {
  colour: number;
  /** within this many degrees of straight up (or down) */
  angle: number;
  /** facing down instead (overhangs) */
  down?: boolean;
  /** the soft edge, in degrees */
  soft?: number;
  grain?: number;
  /** which way is up (default +Z) */
  up?: [number, number, number];
}

export function slopeField(s: SlopeSettings): Field {
  const up = s.up ?? [0, 0, 1], sign = s.down ? -1 : 1, soft = Math.max(0, s.soft ?? 0), grain = s.grain ?? 0.4;
  const limit = Math.max(0, Math.min(180, s.angle));
  /** how much of the colour a surface facing that way gets (0 to 1) */
  const amount = (nx: number, ny: number, nz: number) => {
    if (!nx && !ny && !nz) return 0;
    const a = (Math.acos(Math.max(-1, Math.min(1, sign * (nx * up[0] + ny * up[1] + nz * up[2])))) * 180) / Math.PI;
    if (!soft) return a <= limit ? 1 : 0;
    return Math.max(0, Math.min(1, (limit + soft / 2 - a) / soft));
  };
  return {
    at(x, y, z, nx, ny, nz) {
      const t = amount(nx, ny, nz);
      if (t >= 1) return s.colour;
      if (t <= 0) return KEEP;
      return t > bayer(x, y, z, nx, ny, nz, grain) ? s.colour : KEEP;
    },
    ball(_x, _y, _z, _r, nx, ny, nz) {
      const t = amount(nx, ny, nz);
      return t >= 1 ? s.colour : t <= 0 ? KEEP : undefined;
    },
  };
}
