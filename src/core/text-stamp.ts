// The text stamp's shapes in millimetres: the letters laid out in a font (vendor text.ts,
// from Print Factory), straight or bent round a circle, and an outline round them in a
// second colour, grown with manifold-3d's CrossSection offset the way Print Factory's name
// keychain grows its bubble plate (modules/name-keychain/src/build.ts). The page draws them
// into its stamp canvas, so they are painted like any picture stamp.

import type { Contour } from '../vendor/contour.ts';
import { signedArea } from '../vendor/contour.ts';
import { arcText, layoutText, type Font, type TextAlign } from '../vendor/text.ts';
import { manifold } from './solid.ts';

export type TextCurve = 'none' | 'top' | 'bottom';
export type TextOutline = 'none' | 'around' | 'bubble';

export interface TextStampSettings {
  text: string;
  /** Height of a capital letter, mm. */
  capHeight: number;
  /** Extra space between letters, mm (negative tightens). */
  letterSpacing: number;
  /** Baseline to baseline as a multiple of the font's size. */
  lineHeight: number;
  align: TextAlign;
  /** Straight, or round a circle: over its top or under its bottom. */
  curve: TextCurve;
  /** The circle's radius, mm: the first line's baseline over the top, its capital tops under the bottom. */
  radius: number;
  outline: TextOutline;
  /** How far the outline reaches past the letters, mm. */
  outlineWidth: number;
}

export const TEXT_DEFAULTS: TextStampSettings = {
  text: 'TEXT', capHeight: 8, letterSpacing: 0, lineHeight: 1.2, align: 'center',
  curve: 'none', radius: 30, outline: 'none', outlineWidth: 1.5,
};

export interface TextStamp {
  letters: Contour[];
  /** The outline's area (letters included), or nothing. */
  outline: Contour[];
  /** Characters no font could draw. */
  missing: string[];
  /** On a curve, the angle the longest line takes round the circle, degrees. */
  turn: number;
}

/** The letters' outlines, straight or on the curve. */
export function textContours(font: Font, s: TextStampSettings, fallback: Font[] = []): { contours: Contour[]; missing: string[]; turn: number } {
  const l = layoutText(font, s.text, {
    capHeight: s.capHeight, letterSpacing: s.letterSpacing, lineHeight: s.lineHeight, align: s.align, fallback,
  });
  if (s.curve === 'none' || !l.glyphs.length) return { contours: l.contours, missing: l.missing, turn: 0 };
  const R = Math.max(0.5, s.radius);
  let turn = 0;
  for (let li = 0; li < l.lines; li++) {
    const gs = l.glyphs.filter((g) => g.line === li);
    if (!gs.length) continue;
    const r = Math.max(1e-6, s.curve === 'top' ? R - li * l.linePitch : R + li * l.linePitch);
    const w = gs[gs.length - 1]!.x + gs[gs.length - 1]!.advance - gs[0]!.x;
    turn = Math.max(turn, (w / r) * (180 / Math.PI));
  }
  return { contours: arcText(l, R, s.curve), missing: l.missing, turn };
}

/**
 * The area within `width` of the shapes (filled with the non-zero rule). A bubble also closes
 * the gaps between letters (grown by a further `smoothing`, then shrunk back by it) and keeps
 * only outer edges, so it is one solid patch under the letters' holes too.
 */
export async function outlineContours(contours: Contour[], width: number, bubble = false, smoothing = 0): Promise<Contour[]> {
  if (!contours.length || !(width > 0)) return [];
  const { CrossSection } = await manifold();
  const polys = contours.filter((c) => c.length >= 6).map((c) => {
    const p: [number, number][] = [];
    for (let i = 0; i < c.length; i += 2) p.push([c[i], c[i + 1]]);
    return p;
  });
  const steps = (r: number) => Math.max(24, Math.min(96, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.01 / Math.max(r, 0.01))))));
  const made: { delete(): void }[] = [];
  try {
    const letters = new CrossSection(polys, 'NonZero');
    made.push(letters);
    const r = bubble ? Math.max(0, smoothing) : 0;
    let grown = letters.offset(width + r, 'Round', 2, steps(width + r));
    made.push(grown);
    if (r > 0) { grown = grown.offset(-r, 'Round', 2, steps(r)); made.push(grown); }
    const simple = grown.simplify(1e-4);
    made.push(simple);
    const out: Contour[] = simple.toPolygons().map((p) => p.flatMap(([x, y]) => [x, y]));
    // outer edges run counter-clockwise; a bubble drops the holes
    return bubble ? out.filter((c) => signedArea(c) > 0) : out;
  } finally {
    for (const m of made) m.delete();
  }
}

/** The text stamp: its letters and, if asked for, the outline under them. */
export async function textStamp(font: Font, s: TextStampSettings, fallback: Font[] = []): Promise<TextStamp> {
  const { contours, missing, turn } = textContours(font, s, fallback);
  const outline = s.outline === 'none' ? [] : await outlineContours(contours, s.outlineWidth, s.outline === 'bubble', bubbleSmoothing(s));
  return { letters: contours, outline, missing, turn };
}

/** How much a bubble rounds the gaps between letters: enough to join them at ordinary spacing. */
export const bubbleSmoothing = (s: Pick<TextStampSettings, 'capHeight' | 'outlineWidth' | 'letterSpacing'>) =>
  Math.max(s.outlineWidth, s.capHeight * 0.2 + Math.max(0, s.letterSpacing) / 2);
