// Remesh, Displace, Show on the model: the maps read and their heights
// worked out (core/relief/relief-view.ts) off the page's thread, as a big
// model's maps take a while to read. It keeps the model's triangles and the
// pictures it read (small, by the page's number for each file), so turning a
// strength or changing the view sends only the settings.

import { decodePicture, setBrowserDecoder } from '../core/images/index.ts';
import type { Picture } from '../core/texpaint.ts';
import type { DecodedMaps } from '../core/relief/displace.ts';
import { reliefView, viewPicture, type ViewMesh, type ViewSettings } from '../core/relief/relief-view.ts';
import type { MapBytes } from './texture-jobs.ts';
import { browserDecoder } from './decode.ts';

setBrowserDecoder(browserDecoder);

/** A map as the page sends it: its bytes the first time, then only its number. */
export type ViewMap = Omit<MapBytes, 'bytes'> & { ref: number; bytes?: Uint8Array };

export type ViewRequest =
  | { op: 'mesh'; key: string; mesh: ViewMesh }
  | { op: 'view'; id: number; key: string; count: number; maps: ViewMap[]; settings: Partial<ViewSettings> };

/** How big the pictures are made for the view (across, a power of two). */
const SIZE = 512;
const MOST_KEPT = 48;

let mesh: ViewMesh | null = null;
let meshKey = '';
const pictures = new Map<number, Picture>();

async function pictureOf(m: ViewMap): Promise<Picture> {
  const got = pictures.get(m.ref);
  if (got) { pictures.delete(m.ref); pictures.set(m.ref, got); return got; }
  if (!m.bytes) throw new Error(`${m.name} was not sent`);
  const pic = viewPicture(await decodePicture(m.name, m.bytes, SIZE * 2), SIZE);
  pictures.set(m.ref, pic);
  while (pictures.size > MOST_KEPT) pictures.delete(pictures.keys().next().value!);
  return pic;
}

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<ViewRequest>) => {
  const r = e.data;
  if (r.op === 'mesh') { mesh = r.mesh; meshKey = r.key; return; }
  try {
    if (!mesh || meshKey !== r.key) throw new Error('The model changed');
    const maps = new Map<number, DecodedMaps>();
    const notes: string[] = [];
    for (const m of r.maps) {
      let pic: Picture;
      try { pic = await pictureOf(m); } catch (err) { notes.push(`${m.name} couldn't be read: ${(err as Error).message}`); continue; }
      const entry = maps.get(m.material) ?? {};
      const { material: _m, kind, name: _n, bytes: _b, ref: _r, ...rest } = m;
      (entry as Record<string, unknown>)[kind] = { ...rest, pic };
      maps.set(m.material, entry);
    }
    const view = reliefView(mesh, maps, r.settings, r.count);
    view.notes.unshift(...notes);
    // the pictures stay here (copied to the page), the heights are made for the page
    const transfer = view.materials.flatMap((m) => (m.heights ? [m.heights.data.buffer as ArrayBuffer] : []));
    post({ id: r.id, result: view }, transfer);
  } catch (err) {
    post({ id: r.id, error: (err as Error).message ?? String(err) });
  }
};
