// The model every step after the Model tab works on, made from the model as
// it was imported: the models attached to it put on their bones, the whole
// posed by its skeleton, then the Clean tab's steps done on it. Each of its
// faces keeps its stable id (clean/steps.ts) and each vertex the vertex it
// came from, so paint can follow the faces when any of it changes
// (clean/paint.ts) and a bone being turned can be shown without cleaning
// again (`previewPositions`). Parts made by a step are named with the
// model's own (`groupNames`), so whatever reads parts reads them too. Pure.

import type { ImportedModel } from './model.ts';
import { applyClean, cleanMeshOf, emptyClean, faceIds, partNames, type CleanMesh, type CleanState, type StepRow } from './clean/steps.ts';
import type { Progress } from './clean/finders.ts';
import { attachPart, holderOf, placeMatrix, type Attachment } from './pose/attach.ts';
import { boneWorld, emptyPose, isPosed, skinMatrices, skinPositions, type Pose, type Rig } from './pose/rig.ts';
import { carryPaint, type FacePaint, type PaintFaces } from './clean/paint.ts';

/** What the Pose and Clean tabs keep of a model. */
export interface SourceState {
  pose: Pose;
  clean: CleanState;
  attachments: Attachment[];
}

export const emptySource = (): SourceState => ({ pose: emptyPose(), clean: emptyClean(), attachments: [] });

/** Whether a model is as it was imported (nothing posed, attached or cleaned). */
export const untouched = (s: SourceState) => !isPosed(s.pose) && !s.attachments.length && !s.clean.steps.length && !s.clean.partsOff.length;

/** The model and the models attached to it as one, in the bind pose, each vertex's bones beside it. */
export interface Joined {
  positions: Float32Array;
  triangles: Uint32Array;
  faceMaterial: Uint16Array;
  faceGroup: Uint32Array;
  uvs: Float32Array | null;
  vertexColours: Uint8Array | null;
  materials: ImportedModel['materials'];
  /** 4 a vertex, or null when nothing is weighted */
  joints: Int32Array | null;
  weights: Float32Array | null;
  /** the imported paint of the model and of those attached (colour 0 where there is none), or null when none has any */
  paint: FacePaint | null;
  notes: string[];
}

/** The model with its attachments put on their bones (in the bind pose). */
export function joinAttachments(base: ImportedModel, attachments: Attachment[]): Joined {
  const rig = base.rig;
  const models = [base, ...attachments.map((a) => a.model)];
  const nv = models.reduce((s, m) => s + m.mesh.positions.length / 3, 0);
  const nf = models.reduce((s, m) => s + m.mesh.triangles.length / 3, 0);
  const positions = new Float32Array(nv * 3), triangles = new Uint32Array(nf * 3);
  const faceMaterial = new Uint16Array(nf), faceGroup = new Uint32Array(nf);
  const anyUv = models.some((m) => m.uvs), anyColour = models.some((m) => m.vertexColours);
  const uvs = anyUv ? new Float32Array(nf * 6) : null;
  const vertexColours = anyColour ? new Uint8Array(nf * 9).fill(255) : null;
  const weighted = !!rig?.joints && !!rig.weights;
  const joints = weighted ? new Int32Array(nv * 4).fill(-1) : null, weights = weighted ? new Float32Array(nv * 4) : null;
  const anyPaint = models.some((m) => m.paint);
  const paint: FacePaint | null = anyPaint ? { faceMaterial: new Uint8Array(nf), codes: new Map() } : null;
  const materials = base.materials.slice();
  const notes: string[] = [];
  let v0 = 0, f0 = 0;
  const add = (m: ImportedModel, place: Float64Array | null, group: (g: number) => number, materialBase: number) => {
    const P = m.mesh.positions, T = m.mesh.triangles, n = T.length / 3;
    for (let v = 0; v < P.length / 3; v++) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      for (let d = 0; d < 3; d++) positions[(v0 + v) * 3 + d] = place ? place[d] * x + place[4 + d] * y + place[8 + d] * z + place[12 + d] : P[v * 3 + d];
    }
    for (let i = 0; i < T.length; i++) triangles[f0 * 3 + i] = T[i] + v0;
    for (let f = 0; f < n; f++) { faceMaterial[f0 + f] = m.faceMaterial[f] + materialBase; faceGroup[f0 + f] = group(m.faceGroup[f]); }
    if (uvs && m.uvs) uvs.set(m.uvs, f0 * 6);
    if (vertexColours && m.vertexColours) vertexColours.set(m.vertexColours, f0 * 9);
    if (paint && m.paint) {
      paint.faceMaterial.set(m.paint.faceMaterial.subarray(0, n), f0);
      for (const [f, code] of m.paint.codes) paint.codes.set(f + f0, code);
    }
  };
  add(base, null, (g) => g, 0);
  if (joints && weights) { joints.set(rig!.joints!.subarray(0, base.mesh.positions.length / 3 * 4)); weights.set(rig!.weights!.subarray(0, base.mesh.positions.length / 3 * 4)); }
  v0 = base.mesh.positions.length / 3; f0 = base.mesh.triangles.length / 3;
  for (const a of attachments) {
    const holder = rig ? holderOf(rig.names, rig.bindWorld, a.place.bone) : null;
    if (a.place.bone && !holder) notes.push(`${a.label} goes on the bone ${a.place.bone}, which this model's skeleton doesn't have: it is placed at the model's origin.`);
    const m = placeMatrix(a.place, holder?.matrix ?? null);
    if (a.fit !== 1) for (let k = 0; k < 12; k++) if (k % 4 !== 3) m[k] *= a.fit;
    const materialBase = materials.length;
    for (const mat of a.model.materials.length ? a.model.materials : [{ name: a.label }]) materials.push({ ...mat, name: `${a.label} / ${mat.name}` });
    add(a.model, m, (g) => attachPart(a.slot, g), materialBase);
    const count = a.model.mesh.positions.length / 3;
    if (joints && weights && holder) for (let v = 0; v < count; v++) { joints[(v0 + v) * 4] = holder.index; weights[(v0 + v) * 4] = 1; }
    v0 += count; f0 += a.model.mesh.triangles.length / 3;
  }
  return { positions, triangles, faceMaterial, faceGroup, uvs, vertexColours, materials, joints, weights, paint, notes };
}

/** The joined model's vertices in a pose (as they are when nothing moves them). */
export function posedPositions(joined: Joined, rig: Rig | undefined, pose: Pose | null, out?: Float32Array<ArrayBufferLike>): Float32Array<ArrayBufferLike> {
  if (!rig || !joined.joints || !joined.weights || !isPosed(pose)) {
    if (out) { out.set(joined.positions); return out; }
    return joined.positions.slice();
  }
  return skinPositions(joined.positions, joined.joints, joined.weights, skinMatrices(rig, boneWorld(rig, pose)), out);
}

/** The model the later steps work on, and what paint needs to follow its faces. */
export interface Working {
  model: ImportedModel;
  faces: PaintFaces;
  /** each vertex's vertex in the joined model (−1 for none) */
  vsrc: Int32Array;
  rows: StepRow[];
  joined: Joined;
}

/**
 * The model made from `base` with `state`: attached, posed, cleaned. `scale`
 * is the print's millimetres per unit of the model (for clean-up steps that
 * don't keep their own).
 */
export function buildWorking(base: ImportedModel, state: SourceState, options: { scale?: number; progress?: Progress; joined?: Joined } = {}): Working {
  const joined = options.joined ?? joinAttachments(base, state.attachments);
  const positions = posedPositions(joined, base.rig, state.pose);
  const input = cleanMeshOf({ ...joined, positions });
  const { mesh, rows } = applyClean(input, state.clean, { scale: options.scale, progress: options.progress });
  const model = workingModel(base, joined, mesh, partNames(base.groupNames, state.clean.steps));
  if (joined.paint) {
    const from: PaintFaces = { ids: input.ids, perm: input.perm };
    model.paint = { ...(base.paint ?? { palette: [] }), ...carryPaint(from, joined.paint, mesh, mesh) };
  }
  return { model, faces: { ids: mesh.ids, perm: mesh.perm, donor: mesh.donor }, vsrc: mesh.vsrc, rows, joined };
}

function workingModel(base: ImportedModel, joined: Joined, mesh: CleanMesh, groupNames: string[] | undefined): ImportedModel {
  const { rig: _rig, paint: _paint, groupNames: _names, ...rest } = base;
  return {
    ...rest, ...(groupNames ? { groupNames } : {}),
    mesh: { positions: mesh.positions, triangles: mesh.triangles },
    uvs: mesh.uvs, vertexColours: mesh.vertexColours, faceMaterial: mesh.faceMaterial, faceGroup: mesh.faceGroup,
    materials: joined.materials, notes: [...base.notes, ...joined.notes],
  };
}

/** The working model's vertices from the joined model's posed ones, without cleaning again (a vertex a step added stays where it was). */
export function previewPositions(posed: Float32Array, vsrc: Int32Array, out: Float32Array): Float32Array {
  for (let v = 0; v < vsrc.length; v++) {
    const s = vsrc[v];
    if (s < 0) continue;
    out[v * 3] = posed[s * 3]; out[v * 3 + 1] = posed[s * 3 + 1]; out[v * 3 + 2] = posed[s * 3 + 2];
  }
  return out;
}

/** The faces of a model as imported, for paint to follow from (every face its own, as it came). */
export const importedFaces = (faceGroup: ArrayLike<number>): PaintFaces => ({ ids: faceIds(faceGroup), perm: new Uint8Array(faceGroup.length) });
