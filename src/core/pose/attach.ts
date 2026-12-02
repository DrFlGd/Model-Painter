// Models attached to a posable one (a port of Dark STL's attach.py): a sword
// in a hand, a lantern on a belt. An attachment names a bone of the model's
// skeleton and where it sits from there: an offset along the bone's own axes,
// a turn (degrees, X then Y then Z about those axes) and a scale. It is
// placed on the bone as it stands in the bind pose and weighted whole to it,
// then posed with the rest of the model, so it moves exactly as its bone
// does. Its faces are a part of their own (`attachPart`), with its
// materials after the model's, so paint and the Clean tab treat it like any
// other part. The offset is in the model's units (the page shows millimetres).
// Pure.

import type { ImportedModel } from '../model.ts';
import { copyAt, det3, from3, mul, mul3, orthonormal, rot3, type M4 } from './mat4.ts';
import { turnMatrix } from './rig.ts';

export const MAX_ATTACHMENTS = 16;
/** the parts attached models' faces are in: ATTACH_PART + 1024 × its slot + its own part */
export const ATTACH_PART = 1 << 19;
export const ATTACH_STRIDE = 1024;

/** Where an attached model sits: on a bone, moved, turned and scaled from there. */
export interface Place {
  /** a bone of the model's skeleton (null: the model's origin) */
  bone: string | null;
  /** along the bone's own axes, in the model's units */
  offset: [number, number, number];
  /** degrees about those axes, X then Y then Z */
  rotate: [number, number, number];
  scale: number;
}

export interface Attachment {
  id: string;
  label: string;
  /** which slot its faces' part is in (see ATTACH_PART), kept so its faces keep their ids */
  slot: number;
  place: Place;
  /** the model attached, as it was imported */
  model: ImportedModel;
  /** the model's units in this model's: its numbers are multiplied by this before it is placed */
  fit: number;
}

export const emptyPlace = (): Place => ({ bone: null, offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 });

const three = (raw: unknown, what: string, round: number): [number, number, number] => {
  const v = (Array.isArray(raw) ? [...raw, 0, 0, 0] : [0, 0, 0]).slice(0, 3).map(Number);
  if (!v.every(Number.isFinite)) throw new Error(`An attachment's ${what} is three numbers`);
  return v.map((x) => Math.round(x * round) / round + 0) as [number, number, number];
};

/** A place as kept: numbers in range, turns in −180..180. A broken one throws. */
export function checkPlace(raw: unknown): Place {
  const p = (raw ?? {}) as Record<string, unknown>;
  if (typeof p !== 'object') throw new Error('An attachment\'s place is a bone with an offset, a turn and a scale');
  const scale = p.scale === undefined || p.scale === null || p.scale === '' ? 1 : Number(p.scale);
  if (!Number.isFinite(scale) || scale < 0.001 || scale > 1000) throw new Error('An attachment\'s scale is between 0.001 and 1000');
  const rotate = three(p.rotate, 'turn', 1e4).map((a) => Math.round(((((a + 180) % 360) + 360) % 360 - 180) * 1e4) / 1e4 + 0) as [number, number, number];
  return { bone: p.bone ? String(p.bone) : null, offset: three(p.offset, 'offset', 1e6), rotate, scale: Math.round(scale * 1e6) / 1e6 };
}

/** The matrix that puts an attached model in its place: at the holder's point, turned with its axes (scale and shear left out, a mirrored bone set the right way round), then moved, turned and scaled as `place` says. */
export function placeMatrix(place: Place, holder: ArrayLike<number> | null): M4 {
  let base = from3([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  if (holder) {
    let r = orthonormal(rot3(holder));
    if (det3(r) < 0) r = mul3(r, [1, 0, 0, 0, 1, 0, 0, 0, -1]);
    base = from3(r, [holder[12], holder[13], holder[14]]);
  }
  const t = turnMatrix(place.rotate).map((x) => x * (place.scale || 1));
  return mul(base, from3(t, place.offset));
}

/** The part an attachment's faces are in, from its slot and the part they had in the model attached. */
export const attachPart = (slot: number, own: number) => ATTACH_PART + slot * ATTACH_STRIDE + Math.min(own, ATTACH_STRIDE - 1);

/** Which attachment slot a part is, or −1 for the model's own. */
export const slotOfPart = (part: number) => part >= ATTACH_PART && part < ATTACH_PART + MAX_ATTACHMENTS * ATTACH_STRIDE ? Math.floor((part - ATTACH_PART) / ATTACH_STRIDE) : -1;

/** The bone's place in the bind pose, or null when the bone isn't there. */
export function holderOf(names: string[], bindWorld: Float64Array, bone: string | null): { index: number; matrix: M4 } | null {
  if (!bone) return null;
  const i = names.indexOf(bone);
  return i < 0 ? null : { index: i, matrix: copyAt(bindWorld, i) };
}

const UNIT_MM: Record<ImportedModel['units'], number> = { mm: 1, cm: 10, m: 1000, in: 25.4, unknown: 1 };

/** How many of `onto`'s units one of `model`'s is: 1 when either doesn't say. */
export function fitOf(model: ImportedModel, onto: ImportedModel): number {
  if (model.units === 'unknown' || onto.units === 'unknown') return 1;
  return UNIT_MM[model.units] / UNIT_MM[onto.units];
}
