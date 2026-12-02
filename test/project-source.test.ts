// A posed, attached-to and cleaned model through a project file: the model
// as imported with its skeleton and animations, the pose, the attached
// models, the clean-up and the faces' ids all come back, and making the
// model again from them gives the model saved.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importGltf } from '../src/core/import/gltf.ts';
import { readProject, writeProject, PROJECT_VERSION, type Project } from '../src/core/project.ts';
import { join } from '../src/core/zip-write.ts';
import { buildWorking, type SourceState } from '../src/core/working.ts';
import { carryPaint, type FacePaint, type PaintStash } from '../src/core/clean/paint.ts';
import { checkOp, encodeIds } from '../src/core/clean/steps.ts';
import { emptyPlace } from '../src/core/pose/attach.ts';
import { ModelBuilder } from '../src/core/model.ts';
import { fileOf } from './helpers/gltf.ts';

async function rigged() {
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/darkstl-painter.glb', import.meta.url)));
  return importGltf(fileOf('c2000_for_painter.glb', bytes));
}

function lantern() {
  const b = new ModelBuilder();
  b.addMaterial({ name: 'Glass', colour: [250, 200, 40] });
  b.add({ positions: [0, 0, 0, 0.02, 0, 0, 0, 0.02, 0, 0, 0, 0.02], indices: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3], material: 0 });
  return b.build('lantern', 'test', 'm');
}

test('a posed, attached-to and cleaned model comes back from its project as it was, and is made again the same', async () => {
  const base = await rigged();
  const state: SourceState = {
    pose: { animation: { name: 'a000_000000', frame: 4 }, bones: { hand: [10, 0, 25] } },
    clean: { partsOff: [], steps: [{ op: 'remove', kind: 'selection', faces: encodeIds([0, 1]) }, { op: 'dedupe', scale: 1000 }].map(checkOp) },
    attachments: [{ id: 'a1', label: 'Lantern', slot: 0, place: { ...emptyPlace(), bone: 'hand', offset: [0, 0.05, 0] }, model: lantern(), fit: 1 }],
  };
  const plain = buildWorking(base, { ...state, clean: { partsOff: [], steps: [] } });
  const work = buildWorking(base, state, { scale: 1000 });
  const n0 = plain.model.mesh.triangles.length / 3;
  const paint0: FacePaint = { faceMaterial: new Uint8Array(n0).map((_, f) => 1 + (f % 3)), codes: new Map() };
  const stash: PaintStash = new Map();
  const paint = carryPaint(plain.faces, paint0, work.faces, work.model.mesh, stash);
  assert.equal(stash.size, 2);
  const project: Project = {
    version: PROJECT_VERSION, name: 'posed', saved: 1, app: 'test',
    original: {
      model: work.model, turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1000, use: work.model.materials.map(() => 'none'), paint, palette: [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]], look: 'painted',
      source: { base, state, faces: work.faces, vsrc: work.vsrc, stash },
    },
    finished: null, shown: 'original', cut: null, page: {}, images: {}, thumbnail: null,
  };
  const back = await readProject(join(await writeProject(project)));
  const src = back.original.source!;
  assert.ok(src);
  // the model as imported, with its skeleton and animations
  assert.deepEqual(src.base.rig!.names, base.rig!.names);
  assert.deepEqual([...src.base.rig!.bindWorld], [...base.rig!.bindWorld]);
  assert.deepEqual([...src.base.rig!.joints!], [...base.rig!.joints!]);
  assert.deepEqual(src.base.rig!.animations.map((a) => [a.name, a.fps, a.channels.length]), base.rig!.animations.map((a) => [a.name, a.fps, a.channels.length]));
  assert.deepEqual([...src.base.rig!.animations[1].channels[1].values], [...base.rig!.animations[1].channels[1].values]);
  // the pose, the clean-up and the attachments
  assert.deepEqual(src.state.pose, state.pose);
  assert.deepEqual(src.state.clean, state.clean);
  assert.deepEqual(src.state.attachments.map((a) => [a.id, a.label, a.slot, a.place, a.fit, a.model.mesh.triangles.length / 3]), [['a1', 'Lantern', 0, state.attachments[0].place, 1, 4]]);
  // the faces' ids and the paint put aside
  assert.deepEqual([...src.faces.ids], [...work.faces.ids]);
  assert.deepEqual([...src.stash], [...stash]);
  // made again from what came back: the model saved
  const again = buildWorking(src.base, src.state, { scale: back.original.scale });
  assert.deepEqual([...again.model.mesh.positions], [...back.original.model.mesh.positions]);
  assert.deepEqual([...again.faces.ids], [...src.faces.ids]);
  // and the faces taken out come back painted when the step goes
  const all = buildWorking(src.base, { ...src.state, clean: { partsOff: [], steps: [] } });
  const restored = carryPaint(src.faces, back.original.paint!, all.faces, all.model.mesh, src.stash);
  assert.deepEqual([...restored.faceMaterial], [...paint0.faceMaterial]);
});
