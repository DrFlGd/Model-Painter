// Colour mixing: a printer that mixes its five spools (cyan, magenta, yellow,
// black and white) layer by layer prints a mix as one "mixed filament", and
// Bambu Studio lists the mixes it has measured (their recipes: which spools,
// in what shares, and the colour they make). The recipe set here is the 290
// CMYKW mixes it measured (cmykw-290.ts), or one read from a file: Bambu
// Studio's own standard_color_recipes.json or the P3C reference catalogue
// (P3C-CMYKW-290.json, made from it), for calibrated or other sets later.
//
// A mix is known by its id, its spools in order with their percentages
// ("C40-Y45-W15"): the id alone says how to print it, so the paint's colours
// keep it as their name. A spool on its own is "C100". Pure.

import { CMYKW_290, CMYKW_SOURCE, CMYKW_SPOOLS } from './cmykw-290.ts';
import { labOfRgb, rgbOfLab, type Lab } from './cielab.ts';
import { parseHex, toHex } from '../colour.ts';

export type Role = 'C' | 'M' | 'Y' | 'K' | 'W';
/** The spools in the order of their filament numbers: C is 1 … W is 5. */
export const ROLES: Role[] = ['C', 'M', 'Y', 'K', 'W'];
export const ROLE_NAMES: Record<Role, string> = { C: 'Cyan', M: 'Magenta', Y: 'Yellow', K: 'Black', W: 'White' };
/** mixes the paint can hold beside the five spools */
export const MAX_MIXES = 64;
/** filaments a mixing project holds at most: the spools and the mixes */
export const MAX_SLOTS = ROLES.length + MAX_MIXES;

export type Spools = Record<Role, string>;
/** Bambu's PLA Palette spools, which the built-in mixes were measured with. */
export const DEFAULT_SPOOLS: Spools = { ...CMYKW_SPOOLS };

export interface Recipe {
  /** its spools and percentages, "C40-Y45-W15" */
  id: string;
  roles: Role[];
  /** percentages (or any shares), one per role */
  weights: number[];
  /** "#RRGGBB", the colour it is shown in */
  hex: string;
  /** the CIELAB it prints at (measured), what texture colours are matched to */
  lab: Lab;
}

export interface RecipeSet {
  /** where the mixes come from, said in the app */
  name: string;
  /** the spool colours the mixes were measured with, when the source says */
  spools: Spools | null;
  recipes: Recipe[];
}

const ID = /^([CMYKW])(\d+(?:\.\d+)?)(?:-([CMYKW])(\d+(?:\.\d+)?))?(?:-([CMYKW])(\d+(?:\.\d+)?))?$/;

/** A mix's spools and shares from its id; a spool alone is "C100". Null when it isn't one. */
export function parseRecipeId(id: string): { roles: Role[]; weights: number[] } | null {
  const m = ID.exec(String(id).trim());
  if (!m) return null;
  const roles: Role[] = [], weights: number[] = [];
  for (let i = 1; i < 7; i += 2) if (m[i]) { roles.push(m[i] as Role); weights.push(Number(m[i + 1])); }
  if (new Set(roles).size !== roles.length || weights.some((w) => !(w > 0))) return null;
  if (roles.length === 1 && weights[0] !== 100) return null;
  return { roles, weights };
}

export const recipeId = (roles: Role[], weights: number[]) => roles.map((r, i) => `${r}${Math.round(weights[i] * 100) / 100}`).join('-');

/** The id that stands for a spool on its own. */
export const spoolId = (r: Role) => `${r}100`;

/** The mixes built in: Bambu Studio's measured CMYKW recipes. */
export function builtInRecipes(): RecipeSet {
  return {
    name: CMYKW_SOURCE,
    spools: { ...CMYKW_SPOOLS },
    recipes: CMYKW_290.map(([id, hex, L, a, b]) => ({ id, ...parseRecipeId(id)!, hex, lab: [L, a, b] as Lab })),
  };
}

const COMPONENT: Record<string, Role> = { cyan: 'C', c: 'C', magenta: 'M', m: 'M', yellow: 'Y', y: 'Y', black: 'K', k: 'K', white: 'W', w: 'W' };
const isLab = (v: unknown): v is Lab => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const hexOf = (v: unknown): string | null => { try { return typeof v === 'string' ? toHex(parseHex(v)) : null; } catch { return null; } };

/** A recipe from its parts, its colour or its CIELAB made from the other when only one is given. */
function recipe(roles: Role[], weights: number[], hex: string | null, lab: Lab | null, id?: string): Recipe | null {
  if (roles.length < 2 || roles.length > 3 || roles.length !== weights.length || new Set(roles).size !== roles.length) return null;
  if (!weights.every((w) => Number.isFinite(w) && w > 0)) return null;
  if (!hex && !lab) return null;
  return { id: id && parseRecipeId(id) ? id : recipeId(roles, weights), roles, weights, hex: hex ?? toHex(rgbOfLab(lab!)), lab: lab ?? labOfRgb(parseHex(hex!)) };
}

/**
 * Reads a recipe file: Bambu Studio's standard_color_recipes.json (its CMYKW
 * entries; `entries` of mode, components by colour name, ratios, measured
 * CIELAB and colour), the P3C catalogue (`recipes` of id, roles, weights,
 * preview_hex and Bambu's CIELAB, or the catalogue's own measured CIELAB once
 * filled in), or a list of such recipes. Throws when it holds no CMYKW mixes.
 */
export function parseRecipes(text: string, name = 'Recipes loaded from a file'): RecipeSet {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not JSON: a recipe file is Bambu Studio\'s standard_color_recipes.json or a P3C catalogue.'); }
  const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const out: Recipe[] = [];
  let spools: Partial<Spools> | null = null;
  if (Array.isArray(obj.entries)) {
    // Bambu Studio's own file: every mode it knows, CMYKW kept
    spools = {};
    for (const e of obj.entries as Record<string, unknown>[]) {
      if (!e || typeof e !== 'object' || String(e.mode ?? '').toUpperCase() !== 'CMYKW') continue;
      const comps = Array.isArray(e.components) ? e.components as Record<string, unknown>[] : [];
      const roles = comps.map((c) => COMPONENT[String(c?.key ?? '').trim().toLowerCase()]);
      if (roles.some((r) => !r)) continue;
      comps.forEach((c, i) => { const h = hexOf(c.rgb); if (h && !spools![roles[i]]) spools![roles[i]] = h; });
      const ratios = Array.isArray(e.ratios) ? (e.ratios as unknown[]).map(Number) : [];
      const r = recipe(roles, ratios, hexOf(e.measured_rgb), isLab(e.measured_lab) ? e.measured_lab : null);
      if (r) out.push(r);
    }
  } else {
    const list = Array.isArray(data) ? data : Array.isArray(obj.recipes) ? obj.recipes : [];
    const phys = obj.physical as Record<string, unknown> | undefined;
    if (phys && typeof phys === 'object') {
      spools = {};
      for (const r of ROLES) { const h = hexOf(phys[r]); if (h) spools[r] = h; }
    }
    // in the catalogue's ranking when it has one
    const rows = (list as Record<string, unknown>[]).filter((r) => r && typeof r === 'object')
      .map((r, i) => ({ r, rank: typeof r.coverage_rank === 'number' ? r.coverage_rank : Infinity, i }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i);
    for (const { r } of rows) {
      const fromId = typeof r.id === 'string' ? parseRecipeId(r.id) : null;
      const roles = Array.isArray(r.roles) ? (r.roles as unknown[]).map((x) => COMPONENT[String(x).toLowerCase()]) : fromId?.roles ?? [];
      const weights = Array.isArray(r.weights) ? (r.weights as unknown[]).map(Number) : fromId?.weights ?? [];
      if (roles.some((x) => !x)) continue;
      const measured = r.p3c_measured_lab && typeof r.p3c_measured_lab === 'object' ? Object.values(r.p3c_measured_lab as Record<string, unknown>).find(isLab) ?? null : null;
      const lab = measured ?? (isLab(r.bambu_reference_lab) ? r.bambu_reference_lab : isLab(r.lab) ? r.lab : null);
      const rec = recipe(roles, weights, hexOf(r.preview_hex ?? r.hex), lab, typeof r.id === 'string' ? r.id : undefined);
      if (rec) out.push(rec);
    }
  }
  // one of each mix
  const seen = new Set<string>();
  const recipes = out.filter((r) => !seen.has(r.id) && !!seen.add(r.id));
  if (!recipes.length) throw new Error('That file has no CMYKW colour mixes in it.');
  const whole = spools && ROLES.every((r) => spools![r]) ? spools as Spools : null;
  return { name: typeof obj.name === 'string' && obj.name ? obj.name : name, spools: whole, recipes };
}

/** The shares of a mix as Bambu Studio keeps them: fractions to 4 places that sum to exactly 1. */
export function sublayerRatios(weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.slice(0, -1).map((w) => Math.round((w * 10000) / sum));
  parts.push(10000 - parts.reduce((a, b) => a + b, 0));
  if (parts.some((p) => p < 1)) throw new Error(`A mix's share is too small to print: ${weights.join(':')}`);
  return parts.map((p) => p / 10000);
}
