// Vendored from DrFlGd/Print-Factory (MIT, see LICENSE-print-factory in this folder), adapted to this repo:
// packages/symbols/src/emoji.ts, without the 3D renders. Google's Noto emoji as pictures,
// bundled with the app and fetched from emoji/ beside the page (public/emoji/ here) when
// first shown, one category file at a time, by a reader the caller can replace (the tests
// read them from disk):
//
// - colour: Noto Color Emoji's flat vector artwork (SVG; Apache 2.0, from
//   googlefonts/noto-emoji, whose fonts are OFL 1.1), flags from the public-domain
//   region-flags set; with skin tones where the emoji has them;
// - one colour: the Noto Emoji font's outlines (OFL 1.1) are ordinary symbols (`noto:` ids
//   in symbols.ts), listed here under the same names.
//
// Names and tags are emojibase's (MIT). A colour emoji reaches the model as a picture: the
// page draws its SVG at 512 px and Prepare image picks the filament colours, as for any
// picture. An outline is stamped like an icon.

export interface EmojiInfo {
  id: string;
  name: string;
  category: string;
  tags: string[];
  /** whether light-to-dark skin tones exist (tone 1-5; 0 is the default yellow) */
  tones: boolean;
}

export type EmojiStyle = 'colour' | 'outline';

export const SKIN_TONES = ['Default', 'Light', 'Medium-light', 'Medium', 'Medium-dark', 'Dark'] as const;

interface ColorIndex {
  files: Record<string, string>;
  symbols: (Omit<EmojiInfo, 'tones'> & { tones?: 1 })[];
}

/** Reads a file of emoji/ as text, by its name there. */
export type EmojiReader = (file: string) => Promise<string>;

let reader: EmojiReader = async (file) => {
  const r = await fetch(new URL(`emoji/${file}`, (globalThis as { document?: { baseURI: string } }).document?.baseURI ?? 'http://localhost/'));
  if (!r.ok) throw new Error(`Could not load the emoji (${r.status}).`);
  return r.text();
};

const files = new Map<string, Promise<unknown>>();

/** Where the emoji come from: by default fetched from `emoji/` beside the page. */
export function setEmojiReader(r: EmojiReader): void {
  reader = r;
  files.clear();
}

function file<T>(name: string): Promise<T> {
  let p = files.get(name);
  if (!p) {
    p = reader(name).then((t) => JSON.parse(t) as unknown);
    p.catch(() => files.delete(name));
    files.set(name, p);
  }
  return p as Promise<T>;
}

const colorIndex = () => file<ColorIndex>('noto-color/index.json');
const hexOf = (id: string) => id.slice(id.indexOf(':') + 1);

/** The emoji in a style, in Unicode order. Outlines carry `noto:` ids (symbols.ts draws them), colours `noto-color:`. */
export async function emojiIndex(style: EmojiStyle): Promise<EmojiInfo[]> {
  if (style === 'outline') {
    const set = await file<{ symbols: Omit<EmojiInfo, 'tones'>[] }>('noto-emoji.json');
    return set.symbols.map((s) => ({ id: s.id, name: s.name, category: s.category, tags: s.tags, tones: false }));
  }
  const idx = await colorIndex();
  return idx.symbols.map((s) => ({ id: s.id, name: s.name, category: s.category, tags: s.tags, tones: Boolean(s.tones) }));
}

/** The colour emoji's SVG document, in skin tone `tone` (1-5) when it has one. */
export async function colorEmojiSvg(id: string, tone = 0): Promise<string | null> {
  const idx = await colorIndex();
  const info = idx.symbols.find((s) => s.id === id);
  if (!info) return null;
  const slug = idx.files[info.category];
  if (!slug) return null;
  if (tone > 0 && info.tones) {
    const tones = await file<Record<string, string>>(`noto-color/${slug}-tone${tone}.json`);
    const svg = tones[hexOf(id)];
    if (svg) return svg;
  }
  const { symbols } = await file<{ symbols: { id: string; svg: string }[] }>(`noto-color/${slug}.json`);
  return symbols.find((s) => s.id === id)?.svg ?? null;
}

/** An emoji's name, with its skin tone when it has one. */
export function emojiName(e: EmojiInfo, tone = 0): string {
  return tone > 0 && e.tones ? `${e.name} (${SKIN_TONES[tone]!.toLowerCase()} skin tone)` : e.name;
}

/**
 * Gives the root <svg> a width and height (longer side `px`) from its viewBox. Browsers
 * draw an SVG image without them at no size at all, so it would come out blank.
 */
export function withSize(svg: string, px: number): string {
  const open = /^<svg\b[^>]*>/.exec(svg)?.[0];
  if (!open || /\swidth=/.test(open)) return svg;
  const vb = /viewBox="([^"]+)"/.exec(open)?.[1]?.trim().split(/[\s,]+/).map(Number);
  const [w, h] = vb && vb.length === 4 && vb[2]! > 0 && vb[3]! > 0 ? [vb[2]!, vb[3]!] : [1, 1];
  const k = px / Math.max(w, h);
  return svg.replace(/^<svg\b/, `<svg width="${Math.round(w * k)}" height="${Math.round(h * k)}"`);
}
