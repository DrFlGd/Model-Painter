// What the app saves: the painted 3MF the slicers read (Dark STL's proven
// layout: every triangle carrying its paint as Bambu Studio and OrcaSlicer
// (`paint_color`) and PrusaSlicer (`slic3rpe:mmu_segmentation`) keep it,
// filament n being the palette's nth colour, the palette in the metadata), a
// 3MF of one solid part per colour, and STL. Every 3MF also carries the
// palette as a standard 3MF colour list (`basematerials`, a name and a colour
// per filament) with each triangle tagged with the colour covering most of it,
// as Gus Gus Goose writes it, so readers that know nothing of slicer paint
// still show the colours. Several objects (the pieces of a cut model) can go
// in one file side by side. Pure.
//
// No Bambu Studio project settings (`Metadata/project_settings.config`) are
// written: Bambu Studio takes a file from another app that has them as a
// project and puts its settings in place of the person's printer and
// filaments (Print Factory found every part came in grey). Without them it
// loads the paint, or, for a file with colours and no paint, asks which of
// the person's filaments prints each colour. The one exception is the
// colour mixing 3MF (`mixing3mf`): its mixed filaments exist only in the
// project settings, so it is written as a Bambu Studio project for the P3C.

import type { IndexedMesh } from './mesh.ts';
import { parseHex, toHex, type RGB } from './colour.ts';
import { filamentName } from './colour-name.ts';
import { ZipWriter } from './zip-write.ts';
import { CodeWriter, codeShares, leafCode, remapCode } from './paint-tree.ts';
import { MAX_MIXES, ROLES, parseRecipeId, sublayerRatios, type Role, type Spools } from './mixing/recipes.ts';

const MODEL_OPEN = '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n';
const BLOCK = 8192;
/** the id of the colour list in every 3MF written here */
const COLOURS_ID = 1;

export const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
const num = (n: number) => { const r = Math.round(n * 1e5) / 1e5; return Object.is(r, -0) ? '0' : String(r); };

function* vertices(P: Float32Array): Generator<string> {
  for (let s = 0; s < P.length; s += BLOCK * 3) {
    let out = '';
    const e = Math.min(P.length, s + BLOCK * 3);
    for (let i = s; i < e; i += 3) out += `     <vertex x="${num(P[i])}" y="${num(P[i + 1])}" z="${num(P[i + 2])}"/>\n`;
    yield out;
  }
}

/** Each triangle with its colour in the colour list (left to the object's own for colour 0) and its paint code, if any. */
function* triangles(T: Uint32Array, code: (f: number) => string | undefined, colour: (f: number) => number): Generator<string> {
  for (let s = 0; s < T.length; s += BLOCK * 3) {
    let out = '';
    const e = Math.min(T.length, s + BLOCK * 3);
    for (let i = s; i < e; i += 3) {
      const f = i / 3, c = code(f), m = colour(f);
      out += `     <triangle v1="${T[i]}" v2="${T[i + 1]}" v3="${T[i + 2]}"${m ? ` pid="${COLOURS_ID}" p1="${m}"` : ''}${c ? ` paint_color="${c}" slic3rpe:mmu_segmentation="${c}"` : ''}/>\n`;
    }
    yield out;
  }
}

/** The colour covering most of a painted triangle, from its code (state = colour + 1). */
function majorityOf(code: string, share: Float64Array): number {
  share.fill(0);
  codeShares(code, share);
  let best = 1;
  for (let s = 2; s < share.length; s++) if (share[s] > share[best]) best = s;
  return best - 1;
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n <Default Extension="png" ContentType="image/png"/>\n <Default Extension="config" ContentType="text/xml"/>\n</Types>\n';

const rels = (thumbnail: boolean) => '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n'
  + (thumbnail ? ' <Relationship Target="/Metadata/thumbnail.png" Id="rel-2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>\n' : '')
  + '</Relationships>\n';

/** The model file's head, up to and with the colour list: a name and a display colour for every filament. */
function head(name: string, palette: RGB[], names: string[] = []): string {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + MODEL_OPEN
    + ' <metadata name="Application">Model Workshop</metadata>\n'
    + ` <metadata name="Title">${escapeXml(name)}</metadata>\n`
    + ' <metadata name="slic3rpe:Version3mf">1</metadata>\n'
    + ' <metadata name="slic3rpe:MmPaintingVersion">1</metadata>\n'
    + ` <metadata name="ModelPainter:Palette">${palette.map(toHex).join(';')}</metadata>\n`
    + ` <resources>\n  <basematerials id="${COLOURS_ID}">\n`
    + palette.map((c, i) => `   <base name="${escapeXml(filamentName(c, names[i]))}" displaycolor="${toHex(c)}FF"/>\n`).join('')
    + '  </basematerials>\n';
}

/** A 3MF transform moving by `at` (none when it does not move). */
const moved = (at?: readonly number[]) => (at && at.some((v) => v !== 0) ? ` transform="1 0 0 0 1 0 0 0 1 ${num(at[0])} ${num(at[1])} ${num(at[2])}"` : '');

export interface PaintedObject {
  name: string;
  /** at print size, in millimetres, Z up */
  mesh: IndexedMesh;
  /** every triangle's slicer code ('' or none for a triangle in one colour, which `faceMaterial` gives) */
  codes?: ArrayLike<string | undefined>;
  /** every triangle's colour (for one with a code, the colour covering most of it); taken from the codes when not given */
  faceMaterial?: ArrayLike<number>;
  /** how far the object is moved on the plate, mm (it stays where it is when not given) */
  offset?: readonly number[];
}

export interface PaintedModel {
  name: string;
  /** at print size, in millimetres, Z up */
  mesh: IndexedMesh;
  /** every triangle's slicer code ('' for the first filament all over); empty when the paint is in `faceMaterial` alone */
  codes: ArrayLike<string | undefined>;
  /** every triangle's colour (the colour covering most of a painted one) */
  faceMaterial?: ArrayLike<number>;
  palette: RGB[];
  /** the filaments' names ('' or none: named from the colour) */
  names?: string[];
  /** a PNG of the model for the slicer's file list */
  thumbnail?: Uint8Array | null;
}

/** The painted 3MF, as pieces of the file. */
export function painted3mf(m: PaintedModel): Promise<Uint8Array[]> {
  const name = m.name || 'model';
  return objects3mf(name, [{ name, mesh: m.mesh, codes: m.codes, faceMaterial: m.faceMaterial }], m.palette, { names: m.names, thumbnail: m.thumbnail });
}

/**
 * A painted 3MF of several objects (the pieces of a cut model), each its own
 * object in the build, moved by its offset, with its paint and colours.
 */
export async function objects3mf(name: string, objects: PaintedObject[], palette: RGB[], opts: { names?: string[]; thumbnail?: Uint8Array | null } = {}): Promise<Uint8Array[]> {
  const zip = new ZipWriter();
  const id = (i: number) => i + COLOURS_ID + 1;
  await zip.add('[Content_Types].xml', [CONTENT_TYPES]);
  await zip.add('_rels/.rels', [rels(!!opts.thumbnail)]);
  async function* model() {
    yield head(name, palette, opts.names);
    const share = new Float64Array(Math.max(palette.length, 1) + 2);
    for (const [i, o] of objects.entries()) {
      yield `  <object id="${id(i)}" name="${escapeXml(o.name)}" type="model" pid="${COLOURS_ID}" pindex="0">\n   <mesh>\n    <vertices>\n`;
      yield* vertices(o.mesh.positions);
      yield '    </vertices>\n    <triangles>\n';
      const code = (f: number) => o.codes?.[f] || undefined;
      const fm = o.faceMaterial;
      yield* triangles(o.mesh.triangles, code, (f) => {
        if (fm) return fm[f] ?? 0;
        const c = code(f);
        return c ? majorityOf(c, share) : 0;
      });
      yield '    </triangles>\n   </mesh>\n  </object>\n';
    }
    yield ' </resources>\n <build>\n';
    for (const [i, o] of objects.entries()) yield `  <item objectid="${id(i)}"${moved(o.offset)} printable="1"/>\n`;
    yield ' </build>\n</model>\n';
  }
  await zip.add('3D/3dmodel.model', model());
  // PrusaSlicer's own description of each object: one part over every triangle, printed with filament 1
  await zip.add('Metadata/Slic3r_PE_model.config', ['<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' + objects.map((o, i) => ` <object id="${id(i)}" instances_count="1">\n`
    + `  <metadata type="object" key="name" value="${escapeXml(o.name)}"/>\n`
    + '  <metadata type="object" key="extruder" value="1"/>\n'
    + `  <volume firstid="0" lastid="${Math.max(o.mesh.triangles.length / 3 - 1, 0)}">\n`
    + `   <metadata type="volume" key="name" value="${escapeXml(o.name)}"/>\n`
    + '   <metadata type="volume" key="volume_type" value="ModelPart"/>\n'
    + '   <metadata type="volume" key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n'
    + '   <metadata type="volume" key="source_object_id" value="0"/>\n'
    + '   <metadata type="volume" key="source_volume_id" value="0"/>\n'
    + '   <mesh edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n'
    + '  </volume>\n </object>\n').join('') + '</config>\n']);
  if (opts.thumbnail) await zip.add('Metadata/thumbnail.png', [opts.thumbnail], true);
  return zip.finish();
}

export interface ColourPart { name: string; mesh: IndexedMesh; colour: number }

/** An object made of a part per colour (one piece split by colour), moved by `offset` on the plate. */
export interface PartGroup { name: string; parts: ColourPart[]; offset?: readonly number[] }

/**
 * A 3MF of one object with a part per colour (what a split by colour makes),
 * each part's triangles painted its filament so every slicer prints it in
 * the right one without being told.
 */
export function parts3mf(name: string, parts: ColourPart[], palette: RGB[], thumbnail?: Uint8Array | null, names?: string[]): Promise<Uint8Array[]> {
  return groups3mf(name, [{ name, parts }], palette, { thumbnail, names });
}

/** Several objects each made of a part per colour (the pieces of a cut model, each split by colour), side by side. */
export async function groups3mf(name: string, groups: PartGroup[], palette: RGB[], opts: { names?: string[]; thumbnail?: Uint8Array | null } = {}): Promise<Uint8Array[]> {
  const zip = new ZipWriter();
  await zip.add('[Content_Types].xml', [CONTENT_TYPES]);
  await zip.add('_rels/.rels', [rels(!!opts.thumbnail)]);
  async function* model() {
    yield head(name, palette, opts.names);
    let next = COLOURS_ID + 1;
    const items: string[] = [];
    for (const g of groups) {
      const ids: number[] = [];
      for (const p of g.parts) {
        const code = p.colour === 0 ? undefined : leafCode(p.colour + 1);
        const id = next++;
        ids.push(id);
        yield `  <object id="${id}" name="${escapeXml(p.name)}" type="model" pid="${COLOURS_ID}" pindex="${p.colour}">\n   <mesh>\n    <vertices>\n`;
        yield* vertices(p.mesh.positions);
        yield '    </vertices>\n    <triangles>\n';
        // the object's colour holds for every triangle; the paint code says it to the slicers
        yield* triangles(p.mesh.triangles, () => code, () => 0);
        yield '    </triangles>\n   </mesh>\n  </object>\n';
      }
      const whole = next++;
      yield `  <object id="${whole}" name="${escapeXml(g.name)}" type="model">\n   <components>\n`;
      for (const id of ids) yield `    <component objectid="${id}"/>\n`;
      yield '   </components>\n  </object>\n';
      items.push(`  <item objectid="${whole}"${moved(g.offset)} printable="1"/>\n`);
    }
    yield ' </resources>\n <build>\n' + items.join('') + ' </build>\n</model>\n';
  }
  await zip.add('3D/3dmodel.model', model());
  if (opts.thumbnail) await zip.add('Metadata/thumbnail.png', [opts.thumbnail], true);
  return zip.finish();
}

/** Every mesh moved by its offset, as one mesh (several pieces in one STL). */
export function mergeMeshes(meshes: { mesh: IndexedMesh; offset?: readonly number[] }[]): IndexedMesh {
  let nv = 0, nt = 0;
  for (const m of meshes) { nv += m.mesh.positions.length; nt += m.mesh.triangles.length; }
  const positions = new Float32Array(nv), triangles = new Uint32Array(nt);
  let pv = 0, pt = 0;
  for (const { mesh, offset } of meshes) {
    const P = mesh.positions, base = pv / 3;
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) positions[pv + i + d] = P[i + d] + (offset?.[d] ?? 0);
    for (let i = 0; i < mesh.triangles.length; i++) triangles[pt + i] = mesh.triangles[i] + base;
    pv += P.length; pt += mesh.triangles.length;
  }
  return { positions, triangles };
}

/**
 * Where to put each of several pieces so they lie side by side on the plate,
 * `gap` mm apart, in rows about as wide as they are deep altogether, each
 * standing on the plate (its lowest point at Z = 0) and the whole lot centred
 * on the middle: the offset to move each by.
 */
export function layOut(meshes: IndexedMesh[], gap = 5): [number, number, number][] {
  const boxes = meshes.map((m) => {
    const P = m.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { if (P[i + d] < lo[d]) lo[d] = P[i + d]; if (P[i + d] > hi[d]) hi[d] = P[i + d]; }
    if (!P.length) { lo.fill(0); hi.fill(0); }
    return { lo, w: hi[0] - lo[0], d: hi[1] - lo[1] };
  });
  const area = boxes.reduce((a, b) => a + (b.w + gap) * (b.d + gap), 0);
  const rowWidth = Math.max(Math.sqrt(area), ...boxes.map((b) => b.w));
  // the deepest first, so each row is about as deep as its first piece
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[b].d - boxes[a].d || a - b);
  const at: [number, number][] = new Array(boxes.length);
  let x = 0, y = 0, rowDepth = 0, width = 0;
  for (const i of order) {
    const b = boxes[i];
    if (x > 0 && x + b.w > rowWidth) { y += rowDepth + gap; x = 0; rowDepth = 0; }
    at[i] = [x, y];
    x += b.w + gap;
    rowDepth = Math.max(rowDepth, b.d);
    width = Math.max(width, x - gap);
  }
  const depth = y + rowDepth;
  return boxes.map((b, i) => [at[i][0] - width / 2 - b.lo[0] || 0, at[i][1] - depth / 2 - b.lo[1] || 0, 0 - b.lo[2] || 0]);
}

/** A binary STL. */
export function stl(mesh: IndexedMesh, header = 'Model Workshop'): Uint8Array {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const out = new Uint8Array(84 + n * 50);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < Math.min(80, header.length); i++) out[i] = header.charCodeAt(i) & 127;
  dv.setUint32(80, n, true);
  let o = 84;
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    o += 12;
    for (const v of [a, b, c]) { dv.setFloat32(o, P[v], true); dv.setFloat32(o + 4, P[v + 1], true); dv.setFloat32(o + 8, P[v + 2], true); o += 12; }
    o += 2;
  }
  return out;
}

// ---------------------------------------------------------------------------
// colour mixing: a Bambu Studio project for the P3C (mixing/)

/** The Bambu Studio version the P3C reference projects were made for. */
export const MIX_BAMBU_VERSION = '2.9.2.62';
/** The P3C process profile for each layer height. */
export const MIX_PROFILES = { '0.16': '0.16mm High Quality @BBL P3C', '0.20': '0.20mm Standard @BBL P3C' } as const;
export type MixLayer = keyof typeof MIX_PROFILES;
const MIX_FILAMENT = 'Bambu PLA Palette @BBL P3C 0.4 nozzle';
const MIX_FILAMENT_ID = 'GFA20';
/** the P3C plate's middle, where the model is put (Bambu Studio keeps a project's placement) */
const MIX_PLATE_MIDDLE = 128;

export interface MixedFilament { id: string; roles: Role[]; weights: number[]; hex: string }

/** How a mixing palette goes into the project: each palette colour's filament number (1 to 5 a spool, 6 on a mix), and the mixes in order. */
export interface MixSlots { slots: number[]; mixes: MixedFilament[] }

/**
 * Each palette colour's filament in the project, from its name (a recipe id,
 * or a spool's "C100"): the five spools are filaments 1 to 5, the mixes
 * follow in palette order, a mix named twice taking one filament. Throws for
 * a colour that is neither.
 */
export function mixSlots(palette: RGB[], names: string[]): MixSlots {
  const mixes: MixedFilament[] = [];
  const slots = palette.map((c, i) => {
    const r = parseRecipeId(names[i] ?? '');
    if (!r) throw new Error(`Colour ${i + 1} (${toHex(c)}) is not a colour mix or a spool: paint it in a mix (or remove it) to save for colour mixing.`);
    if (r.roles.length === 1) return ROLES.indexOf(r.roles[0]) + 1;
    const id = names[i].trim();
    let at = mixes.findIndex((m) => m.id === id);
    if (at < 0) { at = mixes.length; mixes.push({ id, roles: r.roles, weights: r.weights, hex: toHex(c) }); }
    return ROLES.length + 1 + at;
  });
  if (mixes.length > MAX_MIXES) throw new Error(`${mixes.length} mixes: a mixing project holds at most ${MAX_MIXES}.`);
  return { slots, mixes };
}

/** True when every colour of a palette is a mix or a spool (it can be saved for colour mixing). */
export const isMixPalette = (palette: RGB[], names: string[]) => palette.length > 0 && palette.every((_, i) => !!parseRecipeId(names[i] ?? ''));

/**
 * Bambu Studio's project settings for a P3C printing mixes: the five spools
 * first, then a mixed filament per mix (its spools as filament numbers, its
 * shares of each layer summing to 1, its display colour), mixed-colour
 * sublayers on, the P3C printer and process for the layer height, and Bambu
 * PLA Palette for every filament, as in the P3C reference projects.
 */
export function mixProjectSettings(spools: Spools, mixes: MixedFilament[], layer: MixLayer = '0.20'): Record<string, unknown> {
  const n = ROLES.length + mixes.length;
  const pad = (v: string[], fill: string) => [...v, ...new Array<string>(n - v.length).fill(fill)];
  const physical = (fill: string) => new Array<string>(ROLES.length).fill(fill);
  return {
    from: 'project',
    version: MIX_BAMBU_VERSION,
    printer_model: 'Bambu Lab P3C',
    printer_variant: '0.4',
    printer_settings_id: 'Bambu Lab P3C 0.4 nozzle',
    print_settings_id: MIX_PROFILES[layer],
    nozzle_diameter: ['0.4'],
    layer_height: layer,
    enable_mixed_color_sublayer: '1',
    // the process (changed from its profile: sublayers on), each filament, the printer
    different_settings_to_system: ['enable_mixed_color_sublayer', ...new Array<string>(n + 1).fill('')],
    filament_settings_id: new Array<string>(n).fill(MIX_FILAMENT),
    filament_ids: new Array<string>(n).fill(MIX_FILAMENT_ID),
    filament_self_index: Array.from({ length: n }, (_, i) => String(i + 1)),
    filament_diameter: new Array<string>(n).fill('1.75'),
    filament_diameter_map: new Array<string>(n).fill('0.4'),
    filament_extruder_variant: new Array<string>(n).fill('Direct Drive Standard'),
    filament_colour: [...ROLES.map((r) => toHex(parseHex(spools[r]))), ...mixes.map((m) => m.hex)],
    filament_is_mixed: pad(physical('0'), '1'),
    filament_mixed_components: [...physical(''), ...mixes.map((m) => m.roles.map((r) => ROLES.indexOf(r) + 1).join(','))],
    filament_mixed_sublayer_ratios: [...physical(''), ...mixes.map((m) => sublayerRatios(m.weights).map((v) => v.toFixed(4)).join(','))],
    filament_mixed_gradient: new Array<string>(n).fill('0'),
    filament_mixed_gradient_range: new Array<string>(n).fill(''),
    filament_mixed_gradient_per_part: new Array<string>(n).fill('0'),
    filament_mixed_gradient_curve: new Array<string>(n).fill(''),
  };
}

export interface MixingModel {
  name: string;
  /** at print size, in millimetres, Z up */
  mesh: IndexedMesh;
  /** every triangle's slicer code (state = colour + 1); '' or none for a triangle all one colour, which `faceMaterial` gives */
  codes: ArrayLike<string | undefined>;
  faceMaterial: ArrayLike<number>;
  /** the paint's colours, each named for its mix or spool (`mixSlots`) */
  palette: RGB[];
  names: string[];
  spools: Spools;
  layer: MixLayer;
  thumbnail?: Uint8Array | null;
}

/**
 * A Bambu Studio project for printing the paint in colour mixes on a P3C:
 * the model with every triangle's paint (its splits kept, each leaf's
 * colour renumbered to its filament), the project settings above, and the
 * object on plate 1, laid out as the P3C reference projects are. Bambu
 * Studio reads it as a project, so its printer and filaments are these.
 */
export async function mixing3mf(m: MixingModel): Promise<Uint8Array[]> {
  const { slots, mixes } = mixSlots(m.palette, m.names);
  const settings = mixProjectSettings(m.spools, mixes, m.layer);
  const name = m.name || 'model';
  const slotOf = (colour: number) => {
    const slot = slots[colour];
    if (slot === undefined) throw new Error(`Colour ${colour + 1} is painted on the model but the palette has only ${slots.length} colours: add it back (or paint it in a mix) to save for colour mixing.`);
    return slot;
  };
  const state = (s: number) => slotOf(Math.max(0, s - 1));
  const P = m.mesh.positions, T = m.mesh.triangles;
  // standing on the plate, in its middle
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { if (P[i + d] < lo[d]) lo[d] = P[i + d]; if (P[i + d] > hi[d]) hi[d] = P[i + d]; }
  const at = P.length ? [MIX_PLATE_MIDDLE - (lo[0] + hi[0]) / 2, MIX_PLATE_MIDDLE - (lo[1] + hi[1]) / 2, -lo[2]] : [0, 0, 0];
  const zip = new ZipWriter();
  await zip.add('[Content_Types].xml', ['<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
    + ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n'
    + ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n'
    + ' <Default Extension="png" ContentType="image/png"/>\n'
    + ' <Default Extension="config" ContentType="application/octet-stream"/>\n</Types>\n']);
  await zip.add('_rels/.rels', [rels(!!m.thumbnail)]);
  async function* model() {
    yield '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">\n'
      + ` <metadata name="Application">BambuStudio-${MIX_BAMBU_VERSION}</metadata>\n`
      + ' <metadata name="BambuStudio:3mfVersion">1</metadata>\n'
      + ` <metadata name="Title">${escapeXml(name)}</metadata>\n`
      + ' <metadata name="Generator">Model Workshop</metadata>\n'
      + ' <resources>\n  <object id="1" type="model">\n   <mesh>\n    <vertices>\n';
    yield* vertices(P);
    yield '    </vertices>\n    <triangles>\n';
    const w = new CodeWriter();
    const whole = new Map<number, string>();
    for (let s = 0; s < T.length; s += BLOCK * 3) {
      let out = '';
      const e = Math.min(T.length, s + BLOCK * 3);
      for (let i = s; i < e; i += 3) {
        const f = i / 3, code = m.codes[f];
        let c: string;
        if (code) c = remapCode(code, state, w);
        else { const slot = slotOf(m.faceMaterial[f] ?? 0); c = whole.get(slot) ?? leafCode(slot); whole.set(slot, c); }
        out += `     <triangle v1="${T[i]}" v2="${T[i + 1]}" v3="${T[i + 2]}" paint_color="${c}"/>\n`;
      }
      yield out;
    }
    yield '    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build>\n'
      + `  <item objectid="1" transform="1 0 0 0 1 0 0 0 1 ${num(at[0])} ${num(at[1])} ${num(at[2])}" printable="1"/>\n </build>\n</model>\n`;
  }
  await zip.add('3D/3dmodel.model', model());
  await zip.add('Metadata/model_settings.config', ['<?xml version="1.0" encoding="UTF-8"?>\n<config>\n'
    + '  <object id="1">\n'
    + `    <metadata key="name" value="${escapeXml(name)}"/>\n`
    + '    <metadata key="extruder" value="1"/>\n'
    + '    <part id="1" subtype="normal_part">\n'
    + `      <metadata key="name" value="${escapeXml(name)}"/>\n`
    + '    </part>\n  </object>\n  <plate>\n    <metadata key="plater_id" value="1"/>\n    <model_instance>\n'
    + '      <metadata key="object_id" value="1"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="1"/>\n'
    + '    </model_instance>\n  </plate>\n</config>\n']);
  await zip.add('Metadata/project_settings.config', [JSON.stringify(settings, null, 4) + '\n']);
  if (m.thumbnail) await zip.add('Metadata/thumbnail.png', [m.thumbnail], true);
  return zip.finish();
}
