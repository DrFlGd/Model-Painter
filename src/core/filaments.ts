// Filaments: the ones the person owns ("My filaments", kept by the page in
// the library folder or the browser), the catalogue of many brands'
// filaments (SpoolmanDB, scripts/refresh-filaments.mjs makes it), and what
// the app does with them: palette colours snapped to the nearest filament,
// with the difference in Oklab (ΔE, ×100 so 1 is about the least difference
// anyone sees side by side and 5 a clear one), a shopping list of the best
// catalogue matches for colours no owned filament comes close to, and
// filaments read from Bambu Studio and OrcaSlicer user presets. Pure.

import { oklab, parseHex, toHex, type RGB } from './colour.ts';

export interface Filament {
  id: string;
  brand: string;
  /** PLA, PETG, ... as the maker names it */
  material: string;
  /** the colour's name as the maker gives it ("Jade White") */
  name: string;
  /** #RRGGBB */
  hex: string;
  notes?: string;
  /** what is left on the spool, g */
  weight?: number;
  /** the price of a spool, in the person's own currency */
  price?: number;
  /** where it came from */
  from?: 'mine' | 'bambu' | 'orca' | 'catalogue';
}

/** A filament of the catalogue. */
export interface CatalogueEntry {
  brand: string;
  material: string;
  name: string;
  hex: string;
  /** FLAGS bits */
  flags: number;
  /** a multicolour filament's other colours */
  more?: string[];
}

export const FLAGS = { matte: 1, glossy: 2, translucent: 4, glow: 8, marble: 16, sparkle: 32, multi: 64 } as const;

/** The catalogue as scripts/refresh-filaments.mjs packs it. */
export interface PackedCatalogue {
  source: string;
  url: string;
  licence: string;
  commit?: string;
  date?: string;
  brands: string[];
  materials: string[];
  items: (string | number)[][];
}

export interface Catalogue {
  source: string;
  url: string;
  licence: string;
  date: string;
  brands: string[];
  materials: string[];
  entries: CatalogueEntry[];
}

/** Unpacks the catalogue file. */
export function readCatalogue(packed: PackedCatalogue): Catalogue {
  const entries: CatalogueEntry[] = [];
  for (const it of packed.items) {
    const [b, m, name, hex, flags, more] = it;
    const brand = packed.brands[b as number], material = packed.materials[m as number];
    if (!brand || !material || typeof hex !== 'string') continue;
    const e: CatalogueEntry = { brand, material, name: String(name), hex: `#${hex.toUpperCase()}`, flags: Number(flags ?? 0) };
    if (typeof more === 'string' && more) e.more = more.split(',').map((x) => `#${x}`);
    entries.push(e);
  }
  return { source: packed.source, url: packed.url, licence: packed.licence, date: packed.date ?? '', brands: packed.brands.slice().sort((a, b) => a.localeCompare(b)), materials: packed.materials, entries };
}

/** The families the filters offer, and which family a maker's material name is in. */
export const FAMILIES = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PC', 'PA', 'Other'] as const;
export type Family = (typeof FAMILIES)[number];
export function materialFamily(material: string): Family {
  const m = material.toUpperCase().replace(/\s+/g, '');
  if (/^(PLA|HTPLA|PLAX)|WOOD|PEARL|PHA|BIOFUSION|GREENTEC|FLAX/.test(m)) return 'PLA';
  if (/^(PETG|PCTG|PET|CPE)/.test(m)) return 'PETG';
  if (/^ABS/.test(m)) return 'ABS';
  if (/ASA/.test(m)) return 'ASA';
  if (/^(TPU|TPE|PEBA|TPC)/.test(m)) return 'TPU';
  if (/^PC/.test(m)) return 'PC';
  if (/^(PA|NYLON|PPA)/.test(m)) return 'PA';
  return 'Other';
}

// ---------------------------------------------------------------- colour difference

const labOf = (c: RGB): number[] => oklab(c[0] / 255, c[1] / 255, c[2] / 255, [0, 0, 0]) as number[];
const labCache = new Map<string, number[]>();
function labHex(hex: string): number[] {
  let lab = labCache.get(hex);
  if (!lab) {
    lab = labOf(parseHex(hex));
    if (labCache.size > 20000) labCache.clear();
    labCache.set(hex, lab);
  }
  return lab;
}

/** How different two colours look: Oklab distance × 100 (about 1 is just seen side by side, 5 is plain). */
export function deltaE(a: RGB | string, b: RGB | string): number {
  const p = typeof a === 'string' ? labHex(a) : labOf(a), q = typeof b === 'string' ? labHex(b) : labOf(b);
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** How close a colour difference is, in words. */
export function closeness(dE: number): 'same' | 'close' | 'near' | 'far' {
  return dE < 2 ? 'same' : dE < 5 ? 'close' : dE < 10 ? 'near' : 'far';
}

export interface Match<T> { item: T; dE: number }

/** The `n` filaments nearest a colour, nearest first. */
export function nearest<T extends { hex: string }>(colour: RGB | string, among: readonly T[], n = 1): Match<T>[] {
  const best: Match<T>[] = [];
  for (const item of among) {
    const dE = deltaE(colour, item.hex);
    if (best.length < n || dE < best[best.length - 1].dE) {
      best.push({ item, dE });
      best.sort((a, b) => a.dE - b.dE);
      if (best.length > n) best.pop();
    }
  }
  return best;
}

/** A filament's full name: "Bambu Lab PLA Jade White". */
export function filamentLabel(f: { brand: string; material: string; name: string }): string {
  const name = f.name.toLowerCase().includes(f.material.toLowerCase()) ? f.name : `${f.material} ${f.name}`;
  return [f.brand, name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export interface Snap {
  /** the palette colour */
  colour: RGB;
  /** its nearest filament, null when none is in reach */
  match: Match<Filament | CatalogueEntry> | null;
}

/**
 * The palette snapped to filaments: every colour (from `from`, colour 1
 * included) takes its nearest filament's colour and name when it is within
 * `reach` ΔE; colours too far from any keep their own.
 */
export function snapPalette(palette: RGB[], names: string[], filaments: readonly (Filament | CatalogueEntry)[], reach = Infinity): { colours: RGB[]; names: string[]; snaps: Snap[] } {
  const colours: RGB[] = [], out: string[] = [], snaps: Snap[] = [];
  palette.forEach((c, i) => {
    const [m] = nearest(c, filaments, 1);
    if (m && m.dE <= reach) {
      colours.push(parseHex(m.item.hex));
      out.push(filamentLabel(m.item));
      snaps.push({ colour: c, match: m });
    } else {
      colours.push([c[0], c[1], c[2]]);
      out.push(names[i] ?? '');
      snaps.push({ colour: c, match: null });
    }
  });
  return { colours, names: out, snaps };
}

// ---------------------------------------------------------------- shopping list

export interface ShoppingRow {
  /** the palette colour, 0-based */
  colour: number;
  hex: string;
  /** the nearest owned filament and how far it is (null when none are owned) */
  owned: Match<Filament> | null;
  /** the best catalogue filaments for it */
  buy: Match<CatalogueEntry>[];
}

export interface ShoppingOptions {
  /** a colour counts as owned when a filament of mine is within this ΔE */
  ownedWithin: number;
  /** only these brands (empty: all) */
  brands?: string[];
  /** only these material families (empty: all) */
  families?: Family[];
  /** catalogue matches per colour */
  perColour: number;
  /** leave out multicolour, glow and see-through filaments */
  plainOnly?: boolean;
}

export const SHOPPING_DEFAULTS: ShoppingOptions = { ownedWithin: 5, perColour: 3, brands: [], families: [], plainOnly: true };

/** The catalogue as the filters leave it. */
export function filterCatalogue(entries: readonly CatalogueEntry[], o: Partial<ShoppingOptions>): CatalogueEntry[] {
  const brands = o.brands?.length ? new Set(o.brands.map((b) => b.toLowerCase())) : null;
  const families = o.families?.length ? new Set(o.families) : null;
  const odd = FLAGS.multi | FLAGS.glow | FLAGS.translucent | FLAGS.marble | FLAGS.sparkle;
  return entries.filter((e) => (!brands || brands.has(e.brand.toLowerCase())) && (!families || families.has(materialFamily(e.material))) && (!o.plainOnly || !(e.flags & odd)));
}

/**
 * For each palette colour no owned filament comes within `ownedWithin` of,
 * the best catalogue filaments for it (after the filters), nearest first.
 * `used`: only these colours (0-based), when given.
 */
export function shoppingList(palette: RGB[], owned: readonly Filament[], catalogue: readonly CatalogueEntry[], options: Partial<ShoppingOptions> = {}, used?: Iterable<number>): ShoppingRow[] {
  const o = { ...SHOPPING_DEFAULTS, ...options };
  const pool = filterCatalogue(catalogue, o);
  const which = used ? [...new Set(used)].filter((i) => i >= 0 && i < palette.length).sort((a, b) => a - b) : palette.map((_, i) => i);
  const rows: ShoppingRow[] = [];
  for (const i of which) {
    const c = palette[i];
    const [mine] = nearest(c, owned, 1);
    if (mine && mine.dE <= o.ownedWithin) continue;
    rows.push({ colour: i, hex: toHex(c), owned: mine ?? null, buy: nearest(c, pool, o.perColour) });
  }
  return rows;
}

const csvCell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** The shopping list as CSV: one line per suggestion. */
export function shoppingCsv(rows: readonly ShoppingRow[]): string {
  const lines = [['Colour', 'Colour hex', 'Choice', 'Brand', 'Material', 'Name', 'Filament hex', 'Delta E', 'Nearest owned', 'Owned delta E'].join(',')];
  for (const r of rows) {
    r.buy.forEach((m, k) => lines.push([r.colour + 1, r.hex, k + 1, m.item.brand, m.item.material, m.item.name, m.item.hex, m.dE.toFixed(1), r.owned ? filamentLabel(r.owned.item) : '', r.owned ? r.owned.dE.toFixed(1) : ''].map(csvCell).join(',')));
  }
  return lines.join('\n') + '\n';
}

/** The shopping list as plain text, to paste into a message or a note. */
export function shoppingText(rows: readonly ShoppingRow[]): string {
  if (!rows.length) return 'Nothing to buy: a filament you own is close to every colour.\n';
  const out: string[] = [];
  for (const r of rows) {
    out.push(`Colour ${r.colour + 1} (${r.hex})${r.owned ? `, nearest owned ${filamentLabel(r.owned.item)} ΔE ${r.owned.dE.toFixed(1)}` : ''}:`);
    for (const m of r.buy) out.push(`  - ${filamentLabel(m.item)} (${m.item.hex}), ΔE ${m.dE.toFixed(1)}`);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------- my filaments, kept

export interface FilamentFile { version: 1; filaments: Filament[] }

let idCounter = 0;
export const newId = () => `f${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** A filament as typed or read in: trimmed, its colour checked, an id given. */
export function cleanFilament(f: Partial<Filament>): Filament | null {
  let hex: string;
  try { hex = toHex(parseHex(String(f.hex ?? ''))); } catch { return null; }
  const out: Filament = {
    id: typeof f.id === 'string' && f.id ? f.id : newId(),
    brand: String(f.brand ?? '').trim(),
    material: String(f.material ?? '').trim() || 'PLA',
    name: String(f.name ?? '').trim() || hex,
    hex,
  };
  if (f.notes && String(f.notes).trim()) out.notes = String(f.notes).trim();
  const w = Number(f.weight), p = Number(f.price);
  if (f.weight !== undefined && f.weight !== null && String(f.weight) !== '' && Number.isFinite(w) && w >= 0) out.weight = w;
  if (f.price !== undefined && f.price !== null && String(f.price) !== '' && Number.isFinite(p) && p >= 0) out.price = p;
  if (f.from) out.from = f.from;
  return out;
}

/** My filaments from their file (an empty list for one that can't be read). */
export function readFilaments(text: string): Filament[] {
  try {
    const data = JSON.parse(text) as Partial<FilamentFile> | Filament[];
    const list = Array.isArray(data) ? data : data.filaments ?? [];
    return list.map((f) => cleanFilament(f)).filter((f): f is Filament => !!f);
  } catch {
    return [];
  }
}

export function writeFilaments(list: readonly Filament[]): string {
  return JSON.stringify({ version: 1, filaments: list.slice() } satisfies FilamentFile, null, 1);
}

/** Two filaments that are the same spool type: same brand, material, name and colour. */
const sameKind = (a: Filament, b: Filament) => a.brand.toLowerCase() === b.brand.toLowerCase() && a.material.toLowerCase() === b.material.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase() && a.hex === b.hex;

/** Adds filaments to a list, leaving out any it has already. How many were new, and the list. */
export function mergeFilaments(list: readonly Filament[], add: readonly Filament[]): { list: Filament[]; added: number } {
  const out = list.slice();
  let added = 0;
  for (const f of add) if (!out.some((g) => sameKind(f, g))) { out.push(f); added++; }
  return { list: out, added };
}

// ---------------------------------------------------------------- slicer presets

/** A value of a slicer preset: they keep most values as one-item lists of strings. */
function presetValue(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  if (Array.isArray(v)) return v.length ? String(v[0] ?? '') : '';
  return v === undefined || v === null ? '' : String(v);
}

const COLOUR_WORDS: Record<string, string> = {
  black: '#000000', white: '#FFFFFF', red: '#C12E1F', blue: '#0A2989', green: '#00AE42', yellow: '#F4EE2A', orange: '#FF6A13',
  grey: '#8E9089', gray: '#8E9089', silver: '#A6A9AA', gold: '#E4BD68', purple: '#5E43B7', pink: '#F55A74', brown: '#9D432C', beige: '#F7E6DE',
};
const KNOWN_TYPES =['PLA-CF', 'PETG-CF', 'PLA', 'PETG', 'PCTG', 'ABS', 'ASA', 'TPU', 'PC', 'PA', 'PVA', 'HIPS', 'PET', 'PP', 'PEEK'];
const KNOWN_BRANDS = ['Bambu Lab', 'Bambu', 'Polymaker', 'Prusament', 'eSUN', 'Elegoo', 'Sunlu', 'Overture', 'Hatchbox', 'Eryone', 'Jayo', 'Creality', 'Anycubic', 'Geeetech', 'Kingroon', 'Fiberlogy', 'Fillamentum', 'Extrudr', 'ColorFabb', 'Spectrum', 'Devil Design', 'Das Filament', 'Sakata', '3DJake', 'AzureFilm', 'Amolen', 'Inland', 'Atomic', 'Protopasta', 'MatterHackers', 'Snapmaker', 'Voxelab', 'Qidi', 'Orca'];

/**
 * A filament from a Bambu Studio or OrcaSlicer user filament preset (the
 * JSON files in their user\<id>\filament folders). Those keep only what
 * differs from the preset they inherit, so the brand and the material come
 * from that preset's name when they are not set. Null for a file that is
 * not a filament preset, or one with no colour.
 */
export function filamentFromPreset(text: string, file: string, slicer: 'bambu' | 'orca'): Filament | null {
  let p: Record<string, unknown>;
  try { p = JSON.parse(text); } catch { return null; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const isFilament = 'filament_type' in p || 'filament_settings_id' in p || 'filament_colour' in p || 'default_filament_colour' in p || p.type === 'filament' || /filament/i.test(file);
  if (!isFilament) return null;
  const full = presetValue(p, 'name') || presetValue(p, 'filament_settings_id') || file.replace(/^.*[\\/]/, '').replace(/\.json$/i, '');
  const inherits = presetValue(p, 'inherits');
  // the colour: set here, or the preset's default
  let hex = presetValue(p, 'filament_colour') || presetValue(p, 'default_filament_colour');
  hex = hex.split(';')[0].trim();
  let notes: string | undefined;
  const lookIn = `${full} ${inherits}`;
  if (/^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) hex = `#${hex.replace('#', '').slice(0, 6)}`;
  else {
    // user presets often keep no colour: one named in it, else grey to be set by hand
    const word = Object.keys(COLOUR_WORDS).find((w) => new RegExp(`\\b${w}\\b`, 'i').test(full));
    hex = word ? COLOUR_WORDS[word] : '#808080';
    notes = word ? 'Colour taken from its name: check it.' : 'The preset has no colour: set it.';
  }
  let material = presetValue(p, 'filament_type');
  if (!material) material = KNOWN_TYPES.find((t) => new RegExp(`\\b${t.replace('-', '\\-')}\\b`, 'i').test(lookIn)) ?? 'PLA';
  let brand = presetValue(p, 'filament_vendor');
  if (!brand || brand === 'Generic') {
    const known = KNOWN_BRANDS.find((b) => lookIn.toLowerCase().includes(b.toLowerCase()));
    brand = known === 'Bambu' ? 'Bambu Lab' : known ?? brand ?? '';
  }
  // the name: the preset's, without the printer it is for (" @BBL X1C") or the copy mark
  const name = full.replace(/\s*@.*$/, '').replace(/\s*-\s*Copy(\s*\(\d+\))?$/i, '').replace(/^(Bambu|Generic)\s+/i, '').trim() || full;
  const f = cleanFilament({ brand, material, name, hex, notes, from: slicer });
  const cost = Number(presetValue(p, 'filament_cost'));
  if (f && Number.isFinite(cost) && cost > 0) f.price = cost;
  return f;
}
