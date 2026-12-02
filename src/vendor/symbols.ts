// Vendored from DrFlGd/Print-Factory (MIT, see LICENSE-print-factory in this folder), adapted to this repo's imports:
// packages/symbols/src/index.ts, with its two icon sets and Noto Emoji's one-colour outlines
// (`noto:` ids, from emoji/ beside the page, listed in the emoji picker rather than with the
// icons). The sets are JSON files fetched from icons/ beside the page (public/icons/ here) by a
// reader the caller can replace (the tests read them from disk); user SVGs are kept by content
// hash.
/**
 * Symbols: small filled pictures to put on a model (a heart, a star, a thumbs up). The
 * bundled sets are Tabler's filled icons (MIT, ~1,000) and Phosphor's filled hands and
 * gestures (MIT), each loaded on first use.
 */
import type { Contour } from './contour.ts';
import { bounds, scale, translate } from './contour.ts';
import { parseSvg } from './svg.ts';

export interface SymbolInfo {
  id: string;
  name: string;
  category: string;
  tags: string[];
}

interface Entry extends SymbolInfo {
  /** Inner SVG markup in a 0..viewBox square (bundled) or a whole document (custom). */
  svg: string;
  /** The bundled set's viewBox size. */
  viewBox?: number;
}

export interface SymbolShape {
  contours: Contour[];
  fillRule: 'nonzero' | 'evenodd';
}

type BundledSet = { viewBox: number; symbols: Entry[] };

/** The bundled sets by id prefix and file, in the order the "All" list shows them. Hands come first: they are what Tabler's filled set lacks. */
export const SYMBOL_SETS: readonly [prefix: string, file: string][] = [
  ['phosphor', 'phosphor-hands.json'],
  ['tabler', 'tabler-filled.json'],
  ['noto', '../emoji/noto-emoji.json'],
];

/** The sets the icon picker lists (the emoji outlines have a picker of their own). */
export const ICON_SETS = ['phosphor', 'tabler'];

/** Reads a bundled set's JSON text by file name. */
export type SetReader = (file: string) => Promise<string>;

let reader: SetReader = async (file) => {
  const r = await fetch(new URL(`icons/${file}`, (globalThis as { document?: { baseURI: string } }).document?.baseURI ?? 'http://localhost/'));
  if (!r.ok) throw new Error(`Could not load the icons (${r.status}).`);
  return r.text();
};

/** Where the bundled sets come from: by default fetched from `icons/` beside the page. */
export function setSymbolReader(r: SetReader): void {
  reader = r;
  loaded.clear();
}

const loaded = new Map<string, Promise<Entry[]>>();
const custom = new Map<string, Entry>();

function loadSet(prefix: string): Promise<Entry[]> {
  let p = loaded.get(prefix);
  if (!p) {
    const def = SYMBOL_SETS.find(([k]) => k === prefix);
    p = def
      ? reader(def[1]).then((text) => {
          const set = JSON.parse(text) as BundledSet;
          return set.symbols.map((s) => ({ ...s, viewBox: set.viewBox }));
        })
      : Promise.resolve([]);
    p.catch(() => loaded.delete(prefix));
    loaded.set(prefix, p);
  }
  return p;
}

async function find(id: string): Promise<Entry | undefined> {
  const prefix = id.slice(0, id.indexOf(':'));
  return (await loadSet(prefix)).find((x) => x.id === id);
}

export async function symbolIndex(prefixes: readonly string[] = ICON_SETS): Promise<SymbolInfo[]> {
  const sets = await Promise.all(SYMBOL_SETS.filter(([k]) => prefixes.includes(k)).map(([k]) => loadSet(k)));
  return [...(prefixes === ICON_SETS ? custom.values() : []), ...sets.flat()].map(({ id, name, category, tags }) => ({ id, name, category, tags }));
}

/** A whole SVG document for previews (fill="currentColor"). */
export async function symbolSvg(id: string): Promise<string | null> {
  const own = custom.get(id);
  if (own) return own.svg;
  const s = await find(id);
  const v = s?.viewBox ?? 24;
  return s ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${v} ${v}" fill="currentColor">${s.svg}</svg>` : null;
}

/**
 * The symbol's outlines in mm, centred on the origin, its longer side `size` long, Y up.
 * Each SVG shape keeps its own fill rule.
 */
export async function symbolShapes(id: string, size: number): Promise<SymbolShape[]> {
  if (!id) return [];
  const svg = await symbolSvg(id);
  if (!svg) return [];
  // The same chord error relative to the drawing for every bundled set (0.01 on Tabler's 24).
  const v = custom.has(id) ? 24 : ((await find(id))?.viewBox ?? 24);
  const doc = parseSvg(svg, (0.01 * v) / 24);
  const shapes = doc.shapes.filter((s) => s.fill !== 'none' && s.contours.length);
  const all = shapes.flatMap((s) => s.contours);
  if (!all.length) return [];
  const b = bounds(all);
  const k = size / Math.max(b.maxX - b.minX, b.maxY - b.minY, 1e-9);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return shapes.map((s) => ({ contours: scale(translate(s.contours, -cx, -cy), k), fillRule: s.fillRule }));
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Adds an SVG the user supplied. Returns its id; throws if it has no filled shapes. */
export function registerSymbol(svgText: string, name = 'My symbol'): SymbolInfo {
  const doc = parseSvg(svgText, 0.05);
  if (!doc.shapes.some((s) => s.fill !== 'none' && s.contours.length)) throw new Error('That SVG has no filled shapes to use. Outlines (strokes) must be converted to paths first.');
  const id = `custom:${hash(svgText)}`;
  const entry: Entry = { id, name, category: 'Yours', tags: [], svg: svgText };
  custom.set(id, entry);
  return entry;
}
