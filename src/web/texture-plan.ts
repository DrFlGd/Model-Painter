// The texture plan without the dialog: the colours painting from the
// textures would use, suggested as Prepare texture suggests them first (a
// plain palette of so many colours, or so many colour mixes), and the small
// edits a panel makes to them before painting: change a colour, keep or drop
// one, and turn what is left into the settings to paint with. Prepare
// texture makes its suggestions and its answer with these same functions, so
// the panel and the dialog cannot come to differ.
//
// A plan can be for some materials only (`only`): its colours are chosen
// from those materials' textures, by how much of their faces each covers,
// and painting it paints their faces alone, to merge into the paint already
// on the model (core/paint-merge.ts). No DOM here: it runs in tests too.

import { DEFAULT_SETTINGS, type Progress, type TextureSettings } from '../core/texpaint.ts';
import { parseHex, type RGB } from '../core/colour.ts';
import type { Recipe, Spools } from '../core/mixing/recipes.ts';
import type { TextureJobs } from './texture-jobs.ts';

export interface ColourEntry {
  /** the suggested colour */
  rgb: RGB;
  /** share of the model's surface it takes (of the chosen materials' faces, for a plan for some) */
  coverage: number;
  keep: boolean;
  /** what the person changed it to */
  edited: RGB | null;
  /** a colour the person picked from a texture, kept in every suggestion */
  picked?: boolean;
  /** colour mixing: the recipe id of the mix ("C40-Y45-W15", or a spool's "C100") */
  mix?: string;
  /** and the CIELAB it prints at */
  lab?: [number, number, number];
}

/** Colour mixing as the dialog was set. */
export interface MixPlan {
  /** how many mixes to choose */
  count: number;
  /** the spools on their own may be chosen too */
  pure: boolean;
  /** the spools' colours */
  spools: Spools;
  /** the recipe set the mixes came from */
  source: string;
}

/** What the dialog settled on: the settings to paint with (the palette given) and the colours as the dialog showed them. */
export interface TexturePlan {
  settings: TextureSettings;
  entries: ColourEntry[];
  /** painting in colour mixes (the entries are mixes) */
  mixing?: MixPlan | null;
  /** the materials the plan is for (their faces alone are painted); absent or null: the whole model */
  only?: number[] | null;
}

/** The two jobs a suggestion needs (TextureJobs, or anything that answers as it does). */
export type PlanJobs = Pick<TextureJobs, 'suggest' | 'mixSuggest'>;

/** "#rrggbb", as Prepare texture writes the palette into the settings. */
export const hexOf = (c: RGB) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** The palette the entries give: the kept ones, as changed. */
export const planPalette = (entries: ColourEntry[]): RGB[] => entries.filter((e) => e.keep).map((e) => e.edited ?? e.rgb);
/** The names the palette's colours take: each kept mix's recipe id ('' for a plain colour). */
export const planNames = (entries: ColourEntry[]): string[] => entries.filter((e) => e.keep).map((e) => e.mix ?? '');

/** The settings a suggestion is made with: the palette left to be chosen. */
export const suggestSettings = (settings: Partial<TextureSettings> = {}): TextureSettings =>
  ({ ...DEFAULT_SETTINGS, ...settings, palette: null, drop: [], labs: null });

/**
 * The colours suggested for the settings, as Prepare texture shows them
 * first: with `mixing`, `mixing.count` mixes chosen from `recipes`;
 * otherwise `settings.colours` colours. All kept, none changed; the colours
 * picked to keep (`settings.keep`) marked. With `only`, from those
 * materials' textures alone.
 */
export async function suggestEntries(jobs: PlanJobs, settings: Partial<TextureSettings>, mixing: MixPlan | null, recipes: Recipe[] | null, only?: readonly number[] | null, progress?: Progress): Promise<ColourEntry[]> {
  const s = suggestSettings(settings);
  if (mixing) {
    if (!recipes?.length) throw new Error('No colour mixes to choose from.');
    const sug = await jobs.mixSuggest(s, recipes, { count: mixing.count, pure: mixing.pure, spools: { ...mixing.spools }, keep: s.keep }, progress, only);
    return sug.map((e) => ({ rgb: parseHex(e.hex), coverage: e.coverage, keep: true, edited: null, picked: e.picked, mix: e.id, lab: e.lab }));
  }
  const sug = await jobs.suggest(s, progress, only);
  return sug.palette.map((rgb, i) => ({ rgb, coverage: sug.coverage[i], keep: true, edited: null, picked: !!sug.kept?.[i] }));
}

/**
 * The settings the entries paint with (Prepare texture's preview and its
 * Paint button): the kept colours as the palette, and with mixes their
 * CIELAB to match the texels by.
 */
export function planSettings(settings: Partial<TextureSettings>, entries: ColourEntry[], mixing: boolean): TextureSettings {
  const s = suggestSettings(settings);
  const palette = planPalette(entries).map(hexOf);
  const labs = mixing ? entries.filter((e) => e.keep).map((e) => e.lab ?? [50, 0, 0] as [number, number, number]) : null;
  return { ...s, palette, drop: [], labs };
}

/**
 * The plan the entries make, ready to paint: what Prepare texture's Paint
 * button hands back. Throws when no colour is kept.
 */
export function planOf(settings: Partial<TextureSettings>, entries: ColourEntry[], mixing: MixPlan | null, only?: readonly number[] | null): TexturePlan {
  if (!entries.some((e) => e.keep)) throw new Error('Keep at least one colour.');
  return {
    settings: planSettings(settings, entries, !!mixing),
    entries: entries.map((e) => ({ ...e })),
    mixing: mixing ? { ...mixing, spools: { ...mixing.spools } } : null,
    only: only?.length ? [...only] : null,
  };
}

export interface PlanRequest {
  /** the settings to choose and paint with (their palette, drop and labs are set by the plan); default DEFAULT_SETTINGS */
  settings?: Partial<TextureSettings>;
  /** paint in colour mixes, so many of them (null or absent: a palette of `settings.colours` colours) */
  mixing?: MixPlan | null;
  /** the mixes to choose from (needed for mixing): mixRecipes().recipes in the app */
  recipes?: Recipe[] | null;
  /** the materials the plan is for; absent or null: the whole model */
  only?: readonly number[] | null;
  progress?: Progress;
}

/**
 * The texture plan made without the dialog: the colours Prepare texture
 * would suggest first for these settings (or mixes), all kept, as a plan
 * ready to paint. A panel shows its entries and edits them with
 * `setEntryColour` and `keepEntry`, then `withEntries` gives the plan to paint.
 */
export async function planTexture(jobs: PlanJobs, req: PlanRequest = {}): Promise<TexturePlan> {
  const mixing = req.mixing ?? null;
  const entries = await suggestEntries(jobs, req.settings ?? {}, mixing, req.recipes ?? null, req.only, req.progress);
  return planOf(req.settings ?? {}, entries, mixing, req.only);
}

/**
 * The entries with entry `i` changed to `rgb` (and kept, as the dialog
 * does), or back to its suggested colour with null. A mix is its recipe:
 * its colour is what it prints, so it is not changed (throws).
 */
export function setEntryColour(entries: ColourEntry[], i: number, rgb: RGB | null): ColourEntry[] {
  const e = entries[i];
  if (!e) throw new Error(`There is no colour ${i + 1}.`);
  if (e.mix && rgb) throw new Error(`${e.mix} is a colour mix: its colour is what it prints, so it can't be changed. Leave it out instead.`);
  return entries.map((x, j) => (j === i ? { ...x, edited: rgb ? [rgb[0], rgb[1], rgb[2]] as RGB : null, keep: rgb ? true : x.keep } : x));
}

/** The entries with entry `i` kept or left out (its texels then take the nearest colour kept). */
export function keepEntry(entries: ColourEntry[], i: number, keep: boolean): ColourEntry[] {
  if (!entries[i]) throw new Error(`There is no colour ${i + 1}.`);
  return entries.map((x, j) => (j === i ? { ...x, keep } : x));
}

/** The plan with its entries as edited: its settings to paint with made from them (as the dialog's Paint button does). Throws when none is kept. */
export function withEntries(plan: TexturePlan, entries: ColourEntry[]): TexturePlan {
  return planOf(plan.settings, entries, plan.mixing ?? null, plan.only);
}

/** True when two plans' materials are the same (null: the whole model). */
export function sameMaterials(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): boolean {
  const x = a?.length ? [...new Set(a)].sort((p, q) => p - q) : null;
  const y = b?.length ? [...new Set(b)].sort((p, q) => p - q) : null;
  if (!x || !y) return !x && !y;
  return x.length === y.length && x.every((v, i) => v === y[i]);
}
