// Saved poses, as Dark STL keeps them: a name, the animation's frame (or
// none), the bone turns, and the skeleton they fit (its signature, from its
// bone names), so a pose saved on one model can be used on any other with the
// same skeleton. The page keeps them in the browser and in the project. Pure.

import { cleanBones, type Pose } from './rig.ts';

export interface SavedPose {
  name: string;
  animation: string | null;
  frame: number;
  bones: Record<string, [number, number, number]>;
  /** the skeleton's signature (rig.ts `skeletonSignature`) */
  skeleton: string;
  /** the model it was saved on */
  label: string;
  /** when, as 'YYYY-MM-DD HH:MM' */
  saved: string;
}

export const MAX_SAVED_POSES = 500;

const tidyName = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** A saved pose as kept, or null for something that isn't one. */
export function checkSaved(raw: unknown): SavedPose | null {
  const p = raw as Record<string, unknown>;
  if (!p || typeof p !== 'object') return null;
  const name = tidyName(p.name), skeleton = String(p.skeleton ?? '');
  if (!name || !/^[0-9a-f]{16}$/.test(skeleton)) return null;
  let bones: SavedPose['bones'];
  try { bones = cleanBones(p.bones as Record<string, number[]>); } catch { return null; }
  const frame = Math.max(0, Math.trunc(Number(p.frame) || 0));
  return { name, animation: p.animation ? String(p.animation) : null, frame, bones, skeleton, label: String(p.label ?? ''), saved: String(p.saved ?? '') };
}

/** The saved poses in a list, each once, the later of two with one name and skeleton kept. */
export function checkSavedList(raw: unknown): SavedPose[] {
  const out = new Map<string, SavedPose>();
  for (const x of Array.isArray(raw) ? raw : []) { const p = checkSaved(x); if (p) out.set(`${p.skeleton}\n${p.name}`, p); }
  return [...out.values()].slice(-MAX_SAVED_POSES);
}

/** The poses saved for a skeleton, by name. */
export const posesFor = (list: SavedPose[], skeleton: string) => list.filter((p) => p.skeleton === skeleton).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

/** `list` with `pose` saved as `name` (in place of one of that name for the skeleton). */
export function savePose(list: SavedPose[], name: string, pose: Pose, skeleton: string, label: string, when = new Date()): SavedPose[] {
  const clean = tidyName(name);
  if (!clean) throw new Error('A pose needs a name');
  if (!pose.animation && !Object.keys(cleanBones(pose.bones)).length) throw new Error('Choose an animation\'s frame or turn a bone first: the bind pose needs no saving.');
  const pad = (n: number) => String(n).padStart(2, '0');
  const saved = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
  const entry: SavedPose = { name: clean, animation: pose.animation?.name ?? null, frame: pose.animation?.frame ?? 0, bones: cleanBones(pose.bones), skeleton, label, saved };
  return [...list.filter((p) => !(p.skeleton === skeleton && p.name === clean)), entry].slice(-MAX_SAVED_POSES);
}

/** `list` without the pose `name` of the skeleton. */
export const deletePose = (list: SavedPose[], name: string, skeleton: string) => list.filter((p) => !(p.skeleton === skeleton && p.name === name));

/** The pose a saved one gives, keeping only the bones the skeleton has (and the animation when the model has it). */
export function poseOf(saved: SavedPose, names: string[], animations: string[]): Pose {
  const known = new Set(names);
  const bones: Pose['bones'] = {};
  for (const [k, v] of Object.entries(saved.bones)) if (known.has(k)) bones[k] = v;
  return { animation: saved.animation && animations.includes(saved.animation) ? { name: saved.animation, frame: saved.frame } : null, bones };
}

/** Both lists as one, the second's winning where they save the same name for a skeleton. */
export const mergeSaved = (a: SavedPose[], b: SavedPose[]) => checkSavedList([...a, ...b]);
