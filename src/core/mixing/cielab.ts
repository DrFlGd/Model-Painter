// CIELAB (D65) from sRGB and back, and CIEDE2000: the colour difference the
// mixes are matched by. Bambu Studio gives every mix as the CIELAB it was
// measured at, so texture colours are taken into the same space.

export type Lab = [number, number, number];

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const XN = 0.95047, ZN = 1.08883;
const E = 216 / 24389, K = 24389 / 27;
const f = (t: number) => (t > E ? Math.cbrt(t) : (K * t + 16) / 116);
const fInv = (t: number) => (t ** 3 > E ? t ** 3 : (116 * t - 16) / K);

/** sRGB 0..1 → CIELAB, into `out` at `at`. */
export function labOf(r: number, g: number, b: number, out: Float32Array | number[] = [0, 0, 0], at = 0): Float32Array | number[] {
  const R = lin(r), G = lin(g), B = lin(b);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / XN);
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / ZN);
  out[at] = 116 * y - 16;
  out[at + 1] = 500 * (x - y);
  out[at + 2] = 200 * (y - z);
  return out;
}

/** An 8-bit colour → CIELAB. */
export const labOfRgb = (c: ArrayLike<number>): Lab => labOf(c[0] / 255, c[1] / 255, c[2] / 255, [0, 0, 0]) as Lab;

/** CIELAB → 8-bit sRGB (clipped to what sRGB shows). */
export function rgbOfLab(lab: ArrayLike<number>): [number, number, number] {
  const fy = (lab[0] + 16) / 116, fx = fy + lab[1] / 500, fz = fy - lab[2] / 200;
  const X = fInv(fx) * XN, Y = lab[0] > K * E ? fy ** 3 : lab[0] / K, Z = fInv(fz) * ZN;
  const R = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const G = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  const B = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return [R, G, B].map((v) => Math.round(Math.min(1, Math.max(0, gamma(Math.min(1, Math.max(0, v))))) * 255)) as [number, number, number];
}

const DEG = Math.PI / 180;
const P25 = 25 ** 7;

/** CIEDE2000 between two CIELAB colours (kL = kC = kH = 1). */
export function deltaE2000(L1: number, a1: number, b1: number, L2: number, a2: number, b2: number): number {
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2, Cm7 = Cm ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cm7 / (Cm7 + P25)));
  const ap1 = a1 * (1 + G), ap2 = a2 * (1 + G);
  const Cp1 = Math.hypot(ap1, b1), Cp2 = Math.hypot(ap2, b2);
  let hp1 = Cp1 === 0 ? 0 : Math.atan2(b1, ap1) / DEG; if (hp1 < 0) hp1 += 360;
  let hp2 = Cp2 === 0 ? 0 : Math.atan2(b2, ap2) / DEG; if (hp2 < 0) hp2 += 360;
  const dL = L2 - L1, dC = Cp2 - Cp1;
  let dh = 0;
  if (Cp1 * Cp2 !== 0) { dh = hp2 - hp1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; }
  const dH = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin((dh / 2) * DEG);
  const Lm = (L1 + L2) / 2, Cpm = (Cp1 + Cp2) / 2;
  let hm = hp1 + hp2;
  if (Cp1 * Cp2 !== 0) {
    if (Math.abs(hp1 - hp2) > 180) hm += hm < 360 ? 360 : -360;
    hm /= 2;
  }
  const T = 1 - 0.17 * Math.cos((hm - 30) * DEG) + 0.24 * Math.cos(2 * hm * DEG) + 0.32 * Math.cos((3 * hm + 6) * DEG) - 0.2 * Math.cos((4 * hm - 63) * DEG);
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2));
  const Cpm7 = Cpm ** 7;
  const RC = 2 * Math.sqrt(Cpm7 / (Cpm7 + P25));
  const Lm50 = (Lm - 50) ** 2;
  const SL = 1 + (0.015 * Lm50) / Math.sqrt(20 + Lm50), SC = 1 + 0.045 * Cpm, SH = 1 + 0.015 * Cpm * T;
  const RT = -Math.sin(2 * dTheta * DEG) * RC;
  const l = dL / SL, c = dC / SC, hh = dH / SH;
  return Math.sqrt(l * l + c * c + hh * hh + RT * c * hh);
}

export const deltaE = (p: ArrayLike<number>, q: ArrayLike<number>) => deltaE2000(p[0], p[1], p[2], q[0], q[1], q[2]);
