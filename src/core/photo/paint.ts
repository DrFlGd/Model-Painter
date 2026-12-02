// Painting a model from photos (project.ts) through texture painting's own
// path (texpaint.ts): the photos are one material's colour, every triangle
// that some photo sees is painted, and the rest keep their paint. The
// palette is the person's (as it is), or suggested from the photos' colours
// with the same colours, vivid and picked-to-keep settings Prepare texture
// has, and added to the colours the model is painted in already.

import type { IndexedMesh } from '../mesh.ts';
import { oklab, type RGB } from '../colour.ts';
import { MAX_COLOURS, paintModel, suggestPalette, type PaintInput, type PaintResult, type Progress, type Suggestion, type TextureSettings } from '../texpaint.ts';
import { photoLayer, type PhotoLayer, type PhotoView } from './project.ts';

/**
 * Colours closer than this count as the same filament when the palettes are
 * joined: Oklab distance with light and dark counting half, as a photo's
 * colours are its filaments' shaded by the light it was taken in.
 */
export const SAME_COLOUR = 0.05;

/** Every photo made ready to paint from (each one's depth pass and weights). */
export function photoLayers(mesh: IndexedMesh, photos: PhotoView[], progress?: Progress): PhotoLayer[] {
  return photos.map((p, i) => {
    progress?.(0.02 + (0.1 * i) / photos.length, `Seeing the model from photo ${i + 1} of ${photos.length}`);
    return photoLayer(mesh, p);
  });
}

/** The model as texpaint sees it: one material, coloured by the photos. */
export function photoInput(mesh: IndexedMesh, layers: PhotoLayer[]): PaintInput {
  return { mesh, uvs: null, faceMaterial: new Uint8Array(mesh.triangles.length / 3), sources: new Map([[0, { kind: 'photos' as const, layers }]]) };
}

/** Which triangles any photo sees (1) or none (0). */
export function seenFaces(layers: PhotoLayer[], faces: number): Uint8Array {
  const out = new Uint8Array(faces);
  for (const l of layers) for (let f = 0; f < faces; f++) if (l.weights[f] > 0) out[f] = 1;
  return out;
}

/** The colours that best stand for what the photos show of the model (suggestPalette over the photos). */
export function suggestFromPhotos(mesh: IndexedMesh, layers: PhotoLayer[], settings: Partial<TextureSettings>, progress?: Progress): Suggestion {
  if (!layers.some((l) => l.weights.some((w) => w > 0))) throw new Error('None of the photos sees the model: line each one up with it first.');
  return suggestPalette(photoInput(mesh, layers), settings, progress);
}

export interface PhotoPaint extends PaintResult {
  /** the triangles painted (1): those some photo sees */
  seen: Uint8Array;
}

/** Paints the triangles the photos see, in `settings.palette` (given). The others are left as colour 0, and `seen` says which. */
export function paintFromPhotos(mesh: IndexedMesh, layers: PhotoLayer[], settings: Partial<TextureSettings>, progress?: Progress): PhotoPaint {
  if (!settings.palette?.length) throw new Error('No colours to paint the photos in');
  const n = mesh.triangles.length / 3;
  const seen = seenFaces(layers, n);
  if (!seen.some((v) => v)) throw new Error('None of the photos sees the model: line each one up with it first.');
  const r = paintModel(photoInput(mesh, layers), settings, null, progress);
  // the triangles no photo sees are not the photos' business: no note about them
  return { ...r, unpainted: 0, notes: r.notes.filter((t) => !/nothing to paint them from/.test(t)), seen };
}

const lab = (c: RGB) => oklab(c[0] / 255, c[1] / 255, c[2] / 255) as number[];
const distance = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) / 2, a[1] - b[1], a[2] - b[2]);

/**
 * The model's palette with the suggested colours added: each suggested
 * colour already there (within SAME_COLOUR) is that colour, the others go on
 * the end while there is room (MAX_COLOURS); `dropped` says how many did not
 * fit (their pixels take the nearest colour there is).
 */
export function joinPalettes(current: RGB[], suggested: RGB[], max = MAX_COLOURS): { palette: RGB[]; added: number; dropped: number } {
  const palette = current.map((c) => [c[0], c[1], c[2]] as RGB);
  const labs = palette.map(lab);
  let added = 0, dropped = 0;
  for (const c of suggested) {
    const l = lab(c);
    if (labs.some((d) => distance(d, l) < SAME_COLOUR)) continue;
    if (palette.length >= max) { dropped++; continue; }
    palette.push([c[0], c[1], c[2]]);
    labs.push(l);
    added++;
  }
  return { palette, added, dropped };
}

/** One triangle's paint: its colour, and its slicer code when it is split. */
export interface FacePaintState { m: number; code: string | undefined }

/**
 * The triangles whose paint the photos change, with their new paint: those
 * the photos see, where it differs from the paint now.
 */
export function changedFaces(now: { faceMaterial: ArrayLike<number>; codes: Map<number, string> }, painted: PhotoPaint): [number, FacePaintState][] {
  const out: [number, FacePaintState][] = [];
  for (let f = 0; f < painted.seen.length; f++) {
    if (!painted.seen[f]) continue;
    const m = painted.faceMaterial[f], code = painted.codes.get(f);
    if (now.faceMaterial[f] === m && now.codes.get(f) === code) continue;
    out.push([f, { m, code }]);
  }
  return out;
}
