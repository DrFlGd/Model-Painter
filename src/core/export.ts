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
// the person's filaments prints each colour.

import type { IndexedMesh } from './mesh.ts';
import { toHex, type RGB } from './colour.ts';
import { filamentName } from './colour-name.ts';
import { ZipWriter } from './zip-write.ts';
import { codeShares, leafCode } from './paint-tree.ts';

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
