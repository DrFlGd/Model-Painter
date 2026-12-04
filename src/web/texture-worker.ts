// The long work, off the page's thread: reading pictures, suggesting the
// colours, reducing a texture for the Prepare texture dialog, painting the
// model from its textures (core/texpaint.ts), and making it watertight
// (core/finish.ts, with its paint carried over by core/finish-map.ts), a
// repair made on the watertight model one at a time (finish.ts repairSolid),
// and cutting it into pieces (core/cut.ts). It keeps the model it was last given,
// so the dialog's many small requests send only their settings, and the
// model made solid for cutting, so moving a cut only cuts again, and a cut laid flat
// for placing its joints by hand comes quickly.

import { decodePicture, setBrowserDecoder } from '../core/images/index.ts';
import { MAX_TEXTURE, paintModel, reduce, shrink, suggestPalette, type PaintInput, type Picture } from '../core/texpaint.ts';
import { parseHex } from '../core/colour.ts';
import { finishGroups, makeWatertight, repairSolid } from '../core/finish.ts';
import { mapFinished, mapRepaired, type FinishedModel } from '../core/finish-map.ts';
import { Cutter, type PieceInfo } from '../core/cut.ts';
import { splitByMaterial } from '../core/split-colours.ts';
import type { CutOutput, FinishOutput, Request } from './texture-jobs.ts';
import { browserDecoder } from './decode.ts';
import { paintFromPhotos, photoLayers, suggestFromPhotos } from '../core/photo/paint.ts';
import type { PhotoLayer } from '../core/photo/project.ts';
import { suggestMixes } from '../core/mixing/palette.ts';
import { colourReliefModel } from '../core/relief/colour-relief.ts';
import { carry, displaceModel, overrideMaps, weldSource, type DecodedMaps } from '../core/relief/displace.ts';
import { textureRelief } from '../core/relief/texture-relief.ts';
import { thickness } from '../core/relief/room.ts';
import { lithophane } from '../core/relief/lithophane.ts';
import { fromIndexed, isClosed } from '../core/relief/rmesh.ts';
import { weld } from '../core/mesh.ts';

setBrowserDecoder(browserDecoder);

let input: PaintInput | null = null;
let cutter: Cutter | null = null;
let cutterKey = '';
/** the photos made ready to paint from (their depth passes), for the photos and the model of `photosKey` */
let photos: PhotoLayer[] | null = null;
let photosKey = '';

/** The buffers of a model, to hand to the page rather than copy. */
function buffers(model: FinishedModel): ArrayBuffer[] {
  const out: ArrayBufferLike[] = [model.mesh.positions.buffer, model.mesh.triangles.buffer, model.faceMaterial.buffer, model.faceGroup.buffer];
  if (model.uvs) out.push(model.uvs.buffer);
  if (model.vertexColours) out.push(model.vertexColours.buffer);
  if (model.paint) out.push(model.paint.colour.buffer);
  return [...new Set(out)] as ArrayBuffer[];
}

/** The model made solid to cut, made again only when `key` changes. */
async function cutterFor(mesh: PaintInput['mesh'], r: { key: string; solid: boolean; groups: Uint32Array; sheet: number; pieces?: (PieceInfo | null)[] | null }, progress: (f: number, m: string) => void): Promise<Cutter> {
  if (!cutter || cutterKey !== r.key) {
    cutter?.dispose();
    cutter = null;
    progress(0.01, r.pieces ? 'Reading the pieces' : r.solid ? 'Reading the solid' : 'Making it solid to cut');
    // a model cut before: its pieces kept apart, each cut on its own
    const parts = r.pieces ? { group: r.groups, info: r.pieces } : null;
    cutter = await Cutter.of(mesh, { solid: r.solid, groups: input ? finishGroups(r.groups, input.faceMaterial) : r.groups, sheet: r.sheet, progress, parts });
    cutterKey = r.key;
  }
  return cutter;
}

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<Request>) => {
  const r = e.data;
  const progress = (fraction: number, message: string) => post({ id: r.id, progress: [fraction, message] });
  try {
    switch (r.op) {
      case 'decode': {
        const pic: Picture = shrink(await decodePicture(r.name, r.bytes, MAX_TEXTURE), MAX_TEXTURE);
        const data = pic.data instanceof Uint8Array ? pic.data : new Uint8Array(pic.data.buffer);
        post({ id: r.id, result: { width: pic.width, height: pic.height, data } }, [data.buffer]);
        break;
      }
      case 'setup':
        input = r.input;
        photos = null;
        post({ id: r.id, result: true });
        break;
      case 'suggest':
        if (!input) throw new Error('no model');
        post({ id: r.id, result: suggestPalette(input, r.settings, progress, r.only) });
        break;
      case 'mix-suggest':
        if (!input) throw new Error('no model');
        post({ id: r.id, result: suggestMixes(input, r.settings, r.recipes, r.options, progress, r.only) });
        break;
      case 'reduce': {
        if (!input) throw new Error('no model');
        const src = input.sources.get(r.material);
        if (!src || src.kind !== 'texture') throw new Error('that material has no texture');
        const labels = reduce(src.picture, r.palette.map(parseHex), { ...r.settings, palette: r.palette }, src.tint);
        post({ id: r.id, result: { width: src.picture.width, height: src.picture.height, labels } }, [labels.buffer]);
        break;
      }
      case 'photo-suggest':
      case 'photo-paint': {
        if (!input) throw new Error('no model');
        if (!photos || photosKey !== r.key) { photos = photoLayers(input.mesh, r.photos, progress); photosKey = r.key; }
        if (r.op === 'photo-suggest') post({ id: r.id, result: suggestFromPhotos(input.mesh, photos, r.settings, progress) });
        else post({ id: r.id, result: paintFromPhotos(input.mesh, photos, r.settings, progress) });
        break;
      }
      case 'paint': {
        if (!input) throw new Error('no model');
        post({ id: r.id, result: paintModel(input, r.settings, r.suggestion, progress, r.only) });
        break;
      }
      case 'finish': {
        if (!input) throw new Error('no model');
        const fin = await makeWatertight(input.mesh, finishGroups(r.groups, input.faceMaterial), r.settings, (f, m) => progress(f * 0.8, m));
        progress(0.82, 'Carrying the paint and textures over');
        const model = mapFinished({
          mesh: input.mesh, uvs: input.uvs, vertexColours: input.vertexColours ?? null, faceMaterial: input.faceMaterial, faceGroup: r.groups,
          paint: r.paint, baseMaterial: r.baseMaterial,
        }, fin, (f) => progress(0.82 + f * 0.17, 'Carrying the paint and textures over'));
        const result: FinishOutput = { model, notes: fin.notes, volume: fin.volume, shells: fin.shells, hollows: fin.hollows, gapVolume: fin.gapVolume, looseRemoved: fin.looseRemoved };
        post({ id: r.id, result }, buffers(model));
        break;
      }
      case 'repair': {
        // the model held is the watertight one: taken as the solid it is, not split by part or material
        if (!input) throw new Error('no model');
        const fin = await repairSolid(input.mesh, r.repair, { sheet: r.sheet }, (f, m) => progress(f * 0.8, m));
        progress(0.82, 'Carrying the paint and textures over');
        const model = mapRepaired({
          mesh: input.mesh, uvs: input.uvs, vertexColours: input.vertexColours ?? null, faceMaterial: input.faceMaterial, faceGroup: r.groups,
          paint: r.paint, baseMaterial: r.baseMaterial,
        }, fin, (f) => progress(0.82 + f * 0.17, 'Carrying the paint and textures over'));
        const result: FinishOutput = {
          model, notes: fin.notes, volume: fin.volume, shells: fin.shells, hollows: fin.hollows, gapVolume: fin.gapVolume, looseRemoved: fin.looseRemoved,
          changed: fin.changed, remade: fin.remade,
        };
        post({ id: r.id, result }, buffers(model));
        break;
      }
      case 'section': {
        if (!input) throw new Error('no model');
        const c = await cutterFor(input.mesh, r, (f, m) => progress(f * 0.95, m));
        post({ id: r.id, result: c.section(r.plane, r.wall) });
        break;
      }
      case 'cut': {
        if (!input) throw new Error('no model');
        const cutter = await cutterFor(input.mesh, r, (f, m) => progress(f * 0.6, m));
        const cut = cutter.cut(r.settings, (f, m) => progress(0.6 + f * 0.25, m));
        const src = {
          mesh: input.mesh, uvs: input.uvs, vertexColours: input.vertexColours ?? null, faceMaterial: input.faceMaterial, faceGroup: r.groups,
          paint: r.paint, baseMaterial: r.baseMaterial,
        };
        const pieces = cut.pieces.map((p, i) => {
          progress(0.85 + (0.15 * i) / cut.pieces.length, `Carrying the paint onto ${p.name.toLowerCase()}`);
          return { name: p.name, kind: p.kind, faces: p.faces, axis: p.axis, volume: p.volume, model: mapFinished(src, p) };
        });
        const result: CutOutput = { pieces, notes: cut.notes, joints: cut.joints, volume: cutter.volume };
        post({ id: r.id, result }, pieces.flatMap((p) => buffers(p.model)));
        break;
      }
      case 'relief-colours': {
        const out = await colourReliefModel(r.source, r.baked, r.classes, { clearance: r.clearance, straighten: r.straighten, progress });
        post({ id: r.id, result: out }, buffers(out.model));
        break;
      }
      case 'relief-displace': {
        const maps = new Map<number, DecodedMaps>();
        for (const m of overrideMaps(r.maps, r.overrides)) {
          progress(0, `Reading ${m.name}`);
          const pic = await decodePicture(m.name, m.bytes);
          const entry = maps.get(m.material) ?? {};
          const { material: _m, kind, name: _n, bytes: _b, ...rest } = m;
          (entry as Record<string, unknown>)[kind] = { ...rest, pic };
          maps.set(m.material, entry);
        }
        const out = displaceModel(r.source, maps, r.settings, progress);
        post({ id: r.id, result: out }, buffers(out.model));
        break;
      }
      case 'relief-texture': {
        const area = r.area;
        const out = textureRelief(r.source, r.pattern, area ? (f) => area[f] === 1 : null, r.settings, progress);
        post({ id: r.id, result: out }, buffers(out.model));
        break;
      }
      case 'relief-simplify': {
        // a model as opened has its vertices joined first, so its triangles hold together as they collapse
        const src = weldSource(r.source);
        const m = fromIndexed(src.mesh, { uvs: src.uvs, material: src.faceMaterial, group: src.faceGroup });
        const out = carry(src, m, r.target, progress, 45);
        post({ id: r.id, result: out }, buffers(out));
        break;
      }
      case 'relief-thickness': {
        // measured on the vertices joined (a model as opened may have its triangles apart), given back per vertex as sent
        const w = weld(r.mesh);
        const nv = w.mesh.positions.length / 3;
        const tw = thickness({ positions: Float64Array.from(w.mesh.positions), triangles: Uint32Array.from(w.mesh.triangles) }, { closed: isClosed(w.mesh.triangles, nv), progress });
        const t = Float64Array.from(w.remap, (v) => tw[v]);
        post({ id: r.id, result: t }, [t.buffer]);
        break;
      }
      case 'relief-lithophane': {
        const out = lithophane(r.picture, r.settings);
        post({ id: r.id, result: out }, [out.mesh.positions.buffer, out.mesh.triangles.buffer, out.uvs.buffer, out.faceMaterial.buffer] as ArrayBuffer[]);
        break;
      }
      case 'split': {
        const result = await splitByMaterial(r.mesh, r.faceMaterial, r.count, r.options);
        const transfer = result.parts.flatMap((p) => [p.mesh.positions.buffer, p.mesh.triangles.buffer]) as ArrayBuffer[];
        post({ id: r.id, result }, [...new Set(transfer)]);
        break;
      }
    }
  } catch (err) {
    post({ id: r.id, error: (err as Error).message ?? String(err) });
  }
};
