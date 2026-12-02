// The text stamp's engine, loaded the first time the text tool is used so that
// opentype.js and the font catalogue stay out of the page's main script: the
// font picker, and the stamp's letters and outline made in the chosen font with
// Noto Sans for the characters it lacks. The fonts themselves are fetched from
// fonts/ (public/fonts in the source) as they are needed.

import { FALLBACK_FONT, loadFont } from '../vendor/text.ts';
import { textStamp, type TextStamp, type TextStampSettings } from '../core/text-stamp.ts';

export { fontLabel, pickFont } from './font-picker.ts';

/** The letters and outline of the text in the font, in mm. */
export async function buildText(fontId: string, s: TextStampSettings): Promise<TextStamp> {
  const [font, fallback] = await Promise.all([loadFont(fontId), loadFont(FALLBACK_FONT).catch(() => null)]);
  return textStamp(font, s, !fallback || font === fallback ? [] : [fallback]);
}
