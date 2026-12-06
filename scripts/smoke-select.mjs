// Select on the Model tab, in the built app (called from smoke.mjs): a house
// (a box of a roof and walls, its front wall's UVs split down the middle)
// and a shed beside it. Each way a click selects (a face, and a drag over
// faces that does not turn the view; a surface with each of its settings; a
// piece; a material; a part), what a click would select shown on hover,
// Shift adding and Alt taking away, Grow, Shrink, Invert and Clear; then
// each action: Make it a part (named, listed in Scene on the right, hovered,
// left out and put back by its eye, filled by Paint's Whole part), Remove, Keep only this,
// taken away on History; a project keeping the part; Make watertight
// carrying it, and Select saying to start from the original. Last, a plate
// with a height map displaced with a part made and faces removed: the same
// relief as without, and the part still a part.

import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const TAB_OF = { clean: 'repair', finish: 'repair' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  await openFolds(page);
}
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);
// a side to look from, pressed as the View menu presses it (the cube's face may be turned away)
const lookFrom = (page, view) => page.$eval(`#views button[data-view="${view}"]`, (b) => b.click());
// the parts listed in Scene: name, faces, and what more the row says (made under Select, left out)
const partRows = (page) => page.$$eval('#clean-parts li', (ls) => ls.map((l) => `${l.querySelector('.part-name').firstChild.textContent}|${l.querySelector('.part-faces').dataset.faces}|${l.querySelector('.part-name small')?.textContent ?? ''}`));

/** A GLB of `json` and its binary chunk. */
function glb(json, bin) {
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  const body = Buffer.concat([chunk(0x4e4f534a, text), chunk(0x004e4942, bin)]);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

export function selectFixtures(out, png) {
  // the house, Y up as OBJ has it: 40 × 20 × 40, each side a 2 × 2 grid of quads with vertices of its own (as a game
  // model splits them at its hard edges), UVs laid flat on each side, the front wall's right half moved along U (a
  // seam down its middle); the roof another material; the shed (12 triangles) a part of its own, 20 mm away
  const lines = ['mtllib house.mtl'];
  let nv = 0, nt = 0;
  const side = (corner, du, dv, uOffset = (i) => 0) => {
    const at = [];
    for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) {
      lines.push(`v ${[0, 1, 2].map((d) => corner[d] + (du[d] * i) / 2 + (dv[d] * j) / 2).join(' ')}`);
      at.push(nv++);
    }
    const quads = [];
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const ts = q.map(([a, b]) => { lines.push(`vt ${a / 2 + uOffset(i)} ${b / 2}`); return ++nt; });
      quads.push(`f ${q.map(([a, b], k) => `${at[b * 3 + a] + 1}/${ts[k]}`).join(' ')}`);
    }
    lines.push(...quads);
  };
  lines.push('o house', 'usemtl Wall');
  side([0, 0, 40], [40, 0, 0], [0, 20, 0], (i) => (i ? 0.5 : 0)); // front (+Z), split down the middle
  side([40, 0, 0], [-40, 0, 0], [0, 20, 0]); // back
  side([0, 0, 0], [0, 0, 40], [0, 20, 0]); // left
  side([40, 0, 40], [0, 0, -40], [0, 20, 0]); // right
  side([0, 0, 0], [40, 0, 0], [0, 0, 40]); // bottom
  lines.push('usemtl Roof');
  side([0, 20, 40], [40, 0, 0], [0, 0, -40]); // roof
  // the shed: a box of single quads
  lines.push('o shed', 'usemtl Wall');
  const C = [[60, 0, 0], [70, 0, 0], [70, 10, 0], [60, 10, 0], [60, 0, 10], [70, 0, 10], [70, 10, 10], [60, 10, 10]];
  for (const p of C) lines.push(`v ${p.join(' ')}`);
  lines.push('vt 0 0');
  for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) lines.push(`f ${q.map((v) => `${nv + v + 1}/${nt + 1}`).join(' ')}`);
  writeFileSync(join(out, 'house.obj'), lines.join('\n'));
  writeFileSync(join(out, 'house.mtl'), 'newmtl Wall\nKd 0.8 0.7 0.6\nnewmtl Roof\nKd 0.6 0.2 0.2\n');

  // a 40 mm plate in a 4 × 4 grid (32 triangles), Y up, with a height map: a white disc in the middle on mid grey
  const disc = png(64, 64, (x, y) => { const v = Math.hypot(x - 31.5, y - 31.5) < 16 ? 255 : 128; return [v, v, v, 255]; });
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) { pos.push(i * 10, 0, -j * 10); uv.push(i / 4, 1 - j / 4); }
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const a = j * 5 + i; idx.push(a, a + 1, a + 6, a, a + 6, a + 5); }
  const bin = Buffer.concat([Buffer.from(Float32Array.from(pos).buffer), Buffer.from(Float32Array.from(uv).buffer), Buffer.from(Uint16Array.from(idx).buffer)]);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 300 }, { buffer: 0, byteOffset: 300, byteLength: 200 }, { buffer: 0, byteOffset: 500, byteLength: 192 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 25, type: 'VEC3', min: [0, 0, -40], max: [40, 0, 0] },
      { bufferView: 1, componentType: 5126, count: 25, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 96, type: 'SCALAR' },
    ],
    images: [{ uri: `data:image/png;base64,${disc.toString('base64')}`, name: 'disc-height.png' }],
    textures: [{ source: 0 }],
    materials: [{ name: 'Plate', extras: { modelWorkshop: { height: { index: 0, midLevel: 0.5, depth: 2 } } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
  };
  writeFileSync(join(out, 'plate-grid.glb'), glb(json, bin));
}

export async function smokeSelect({ page, check, open, out, png }) {
  selectFixtures(out, png);
  const info = await open(['house.obj', 'house.mtl']);
  check(/60 triangles/.test(info), `the house opens: ${info}`);
  await lookFrom(page, 'front');
  const selected = () => page.evaluate(() => { const m = window.modelPainter.selectTool.mask; let n = 0; for (const x of m) n += x; return n; });
  const pickedText = () => page.textContent('#clean-picked');
  // a face of the model shown that `spec` asks for, seen in the view: its place on the screen
  const face = (spec = {}) => page.evaluate((spec) => {
    const mp = window.modelPainter, cam = mp.stage.camera, m = mp.loaded.model, P = m.mesh.positions, T = m.mesh.triangles;
    cam.updateMatrixWorld();
    const r = document.querySelector('#stage > canvas').getBoundingClientRect();
    const V = cam.matrixWorldInverse.elements, Pm = cam.projectionMatrix.elements;
    const mul = (M, x, y, z, w) => [0, 1, 2, 3].map((i) => M[i] * x + M[4 + i] * y + M[8 + i] * z + M[12 + i] * w);
    const out = [];
    for (let f = 0; f < T.length / 3; f++) {
      if (spec.group !== undefined && m.faceGroup[f] !== spec.group) continue;
      if (spec.material !== undefined && m.faceMaterial[f] !== spec.material) continue;
      if (spec.not?.includes(f)) continue;
      const c = [0, 1, 2].map((d) => (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3);
      const e = mul(V, c[0], c[1], c[2], 1), q = mul(Pm, e[0], e[1], e[2], e[3]);
      const x = ((q[0] / q[3] + 1) / 2) * r.width, y = ((1 - q[1] / q[3]) / 2) * r.height;
      if (x < 5 || y < 5 || x > r.width - 5 || y > r.height - 5) continue;
      if (mp.selectTool.faceAt(x, y) !== f) continue;
      out.push({ f, x: r.left + x, y: r.top + y, c });
    }
    if (spec.leftmost) out.sort((a, b) => a.x - b.x);
    return out[0] ?? null;
  }, spec);
  // a way to select taken up on the bar over the view (pressed only when it is not lit already: pressed lit, it goes down)
  const mode = async (m) => { if (!(await page.evaluate((m) => window.modelPainter.selectTool.selecting() && window.modelPainter.selectTool.mode() === m, m))) await page.click(`#view-select-${m}`); };
  const selectOn = async () => { if (!(await page.evaluate(() => window.modelPainter.selectTool.selecting()))) await page.click('#rail-model-select'); };
  const tick = async (id, on) => { if ((await page.isChecked(id)) !== on) await page.click(`label:has(${id})`); };

  // the section, after Open a model (the parts are in Scene, on the right); nothing to select before it is turned on
  const sections = await page.evaluate(() => [...document.querySelectorAll('#tab-model details.section > summary h2')].map((h) => h.textContent).join(', '));
  check(sections === 'Open a model, Select' && await page.isVisible('#view-tools #tool-resize') && await page.isVisible('#view-tools #tool-rotate'),
    `Select is a section of Model, after Open a model (Resize and Rotate on the bar over the view): ${sections}`);
  check(await page.isChecked('#select-mode-surface') && await page.isChecked('#select-compare-clicked') && await page.isChecked('#select-stop-material') && !(await page.isChecked('#select-stop-seams')),
    'it starts on Surface, compared with the face clicked, stopping at another material and not at UV seams');
  check(/Select icons on the bar over the view/.test(await page.textContent('#clean-pick-moved')), 'Repair says where picking faces went');
  await page.click('#rail-model-select');
  check(await page.evaluate(() => document.querySelector('#stage > canvas').classList.contains('picking-faces')) && await page.evaluate(() => window.modelPainter.selectTool.selecting())
    && (await page.getAttribute('#view-select-surface', 'aria-pressed')) === 'true', 'Select on the rail turns selecting on, Surface lit on the bar over the view');

  // Surface: the front wall's half (its UVs split) or all of it, with the hover showing it first
  const wall = await face({ group: 0, material: 0 });
  check(!!wall, `a face of the front wall is in view: ${JSON.stringify(wall)}`);
  await page.mouse.move(wall.x, wall.y);
  await page.waitForFunction(() => window.modelPainter.selectTool.hoverOverlay.mesh.visible, null, { timeout: 5000 }).catch(() => {});
  const hovered = await page.evaluate(() => window.modelPainter.selectTool.hoverOverlay.mesh.geometry.attributes.position?.count / 3);
  check(hovered === 8 && (await selected()) === 0, `hovering shows what a click would select (the front wall): ${hovered} faces`);
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 8 && /^8 faces selected, 800 mm²\.$/.test(await pickedText()), `a click selects the front wall: ${await pickedText()}`);
  await tick('#select-stop-seams', true);
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 4, `stopping at UV seams, its half: ${await selected()} faces`);
  await tick('#select-stop-seams', false);
  await page.fill('#clean-angle', '91');
  await page.click('label:has(#select-compare-neighbour)');
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 40, `bending less than 91° from each neighbour, stopping at another material: the walls and floor, ${await selected()} faces`);
  await tick('#select-stop-material', false);
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 48, `and with the roof: the whole house, ${await selected()} faces`);
  await page.click('label:has(#select-compare-clicked)');
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 40, `compared with the face clicked, not the back wall facing away: ${await selected()} faces`);
  await page.fill('#clean-angle', '30');
  await tick('#select-stop-material', true);

  // Face: one face, Shift adds, Alt takes away; a drag selects the faces it passes and the view stays still
  await mode('face');
  check(/Click or drag: select faces/.test(await page.textContent('#view-hint')), `a left drag selects in Face: ${await page.textContent('#view-hint')}`);
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 1, `a click selects the face: ${await selected()}`);
  const other = await face({ group: 0, material: 0, not: [wall.f], leftmost: true });
  await page.keyboard.down('Shift');
  await page.mouse.click(other.x, other.y);
  await page.keyboard.up('Shift');
  check((await selected()) === 2, `Shift adds: ${await selected()}`);
  await page.keyboard.down('Alt');
  await page.mouse.click(other.x, other.y);
  await page.keyboard.up('Alt');
  check((await selected()) === 1, `Alt takes away: ${await selected()}`);
  const cam0 = await page.evaluate(() => window.modelPainter.stage.camera.position.toArray().map((x) => x.toFixed(3)).join());
  const box = await page.locator('#stage > canvas').first().boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, wall.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, wall.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  const cam1 = await page.evaluate(() => window.modelPainter.stage.camera.position.toArray().map((x) => x.toFixed(3)).join());
  check((await selected()) >= 3 && cam0 === cam1, `a drag selects every face it passes (${await selected()}) and the view does not turn`);

  // Grow, Shrink, Invert, Clear
  await page.mouse.click(wall.x, wall.y);
  await page.click('#select-grow');
  const grown = await selected();
  await page.click('#select-shrink');
  const shrunk = await selected();
  await page.click('#select-invert');
  const inverted = await selected();
  await page.click('#clean-pick-clear');
  check(grown > 1 && shrunk === 1 && inverted === 59 && (await selected()) === 0 && (await pickedText()) === 'Nothing selected.' && await page.isDisabled('#select-make-part') && await page.isHidden('#select-bar'),
    `Grow ${grown}, Shrink ${shrunk}, Invert ${inverted}, Clear 0`);

  // Piece, Material, Part
  await mode('piece');
  check(await page.isVisible('#select-join') && await page.isHidden('#clean-angle'), 'Piece shows how close vertices join, not the angle');
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 48 && /has 48 faces/.test(await page.textContent('#status')), `a piece: the house, its sides joined where their vertices meet: ${await page.textContent('#status')}`);
  await mode('material');
  await page.mouse.click(wall.x, wall.y);
  check((await selected()) === 52, `a material: every wall, of the house and the shed: ${await selected()}`);
  await mode('part');
  const shed = await face({ group: 1 });
  await page.mouse.click(shed.x, shed.y);
  check((await selected()) === 12, `a part: the shed: ${await selected()}`);

  // Make it a part: named, listed in Scene with its faces, hovered, left out and put back by its eye
  const faces = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  await mode('surface');
  await page.mouse.click(wall.x, wall.y);
  await page.click('#select-make-part');
  await page.waitForSelector('#select-part-dialog');
  check((await page.inputValue('#select-part-name')) === 'Part 3', `the part is called Part 3 unless named: ${await page.inputValue('#select-part-name')}`);
  await page.fill('#select-part-name', 'Front');
  await page.click('#select-part-yes');
  await page.waitForFunction(() => document.querySelectorAll('#clean-parts li').length === 3, null, { timeout: 30000 });
  const parts = await partRows(page);
  const model = () => page.evaluate(() => { const m = window.modelPainter.loaded.model; return { n: m.faceGroup.length, front: Array.from(m.faceGroup).filter((g) => g === 2).length, names: m.groupNames }; });
  check(parts[2] === 'Front|8|made under Select' && parts[0] === 'Part 1|40|' && JSON.stringify(await model()) === '{"n":60,"front":8,"names":["","","Front"]}' && /Part made: Front: 8 faces/.test(await page.textContent('#status')),
    `the part is made and listed in Scene: ${parts.join(' / ')}; ${JSON.stringify(await model())}`);
  await goRight(page, 'history');
  // History is updated shortly after the operation. Check the real pointer
  // highlight after that update, and that it stays until the pointer leaves.
  await page.waitForFunction(() => document.querySelector('#history li.current .history-label')?.textContent === 'Part made: Front', null, { timeout: 5000 });
  await page.hover('#clean-parts li[data-part="2"]');
  await page.waitForFunction(() => window.modelPainter.cleanTab.hoverOverlay.mesh.geometry.attributes.position?.count / 3 === 8, null, { timeout: 5000 });
  await page.waitForTimeout(250);
  const hoverState = await page.evaluate(() => ({ faces: (window.modelPainter.cleanTab.hoverOverlay.mesh.geometry.attributes.position?.count ?? 0) / 3, over: !!document.querySelector('#clean-parts li[data-part="2"]:hover') }));
  check(hoverState.faces === 8 && hoverState.over, `hovering the part shows it: ${JSON.stringify(hoverState)}`);
  await page.hover('#history-tab-button');
  check(await page.evaluate(() => !window.modelPainter.cleanTab.hoverOverlay.mesh.visible), 'moving off the part clears the highlight');
  check((await selected()) === 8, `the faces made a part are still selected: ${await selected()}`);
  await page.click('#clean-parts li[data-part="2"] .part-name');
  await page.click('#scene-part-leave');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 52, null, { timeout: 30000 });
  check((await partRows(page))[2] === 'Front|8|made under Select, left out', 'Leave out takes it out of the model; it is still listed');
  await page.click('#scene-part-leave');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 60, null, { timeout: 30000 });
  check((await model()).front === 8, 'put back, it is back');
  await page.keyboard.press('Escape');

  // Paint's Whole part fills the made part, not the house round it
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="part"]');
  await page.keyboard.press('2');
  // with the front wall selected (on Model), Fill fills the selection
  check(await page.isVisible('#fill-selection') && /8 faces selected/.test(await page.textContent('#select-stats')), `Paint has the selection made on Model, and Fill the selection: ${await page.textContent('#select-stats')}`);
  await page.mouse.click(wall.x, wall.y);
  await page.waitForTimeout(200);
  check(/The selection is colour 2 now: 8 triangles/.test(await page.textContent('#status')), `a Fill click inside the selection fills it: ${await page.textContent('#status')}`);
  await page.click('#clean-pick-clear');
  await page.keyboard.press('3');
  await page.mouse.click(wall.x, wall.y);
  await page.waitForTimeout(200);
  check(/The part \(8 triangles\) is colour 3 now/.test(await page.textContent('#status')), `with nothing selected, Whole part fills the part made: ${await page.textContent('#status')}`);
  await goTab(page, 'model');
  await selectOn();

  // Remove and Keep only this, each a step on History; the last taken away
  await mode('part');
  await page.mouse.click(shed.x, shed.y);
  await page.click('#clean-remove-picked');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 48, null, { timeout: 30000 });
  await mode('material');
  const roofless = await faces();
  await lookFrom(page, 'top');
  const roof = await face({ material: 1 });
  await page.mouse.click(roof.x, roof.y);
  check((await selected()) === 8, `the roof selected: ${await selected()}`);
  await page.click('#select-keep');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 8, null, { timeout: 30000 });
  await goRight(page, 'history');
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 3, null, { timeout: 5000 }).catch(() => {});
  const steps = await page.$$eval('#history li.removable .history-label', (ls) => ls.map((l) => l.textContent));
  check(roofless === 48 && JSON.stringify(steps) === JSON.stringify(['Part made: Front', 'Faces selected on the model', 'Only the selected faces kept']),
    `Remove takes the shed off, Keep only this all but the roof, each a step: ${steps.join(' | ')}`);
  await page.locator('#history li.removable .history-x').last().click();
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 48, null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 2, null, { timeout: 5000 }).catch(() => {});
  check((await page.locator('#history li.removable').count()) === 2, 'taking the last step away on History brings the house back');

  // a project keeps the part and the steps
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'house.mpaint');
    const rows = [...document.querySelectorAll('#history li.removable .history-step')];
    if (rows.length !== 2 || rows.some((r) => !r.dataset.key.startsWith('saved-'))) throw new Error('Reopened History still shows actions from the previous project.');
  }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goTab(page, 'model');
  const reopened = await partRows(page);
  await goRight(page, 'history');
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 2, null, { timeout: 5000 }).catch(() => {});
  check(reopened.length === 3 && /^Front\|8\|/.test(reopened[2]) && (await model()).front === 8 && (await page.locator('#history li.removable').count()) === 2, `a project reopened has the part and the steps: ${reopened.join(' | ')}`);

  // taking the part's step away: its faces are back in the house
  await goRight(page, 'history');
  await page.locator('#history li.removable .history-x').first().click();
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 1, null, { timeout: 30000 });
  check(!/Front/.test(await page.textContent('#clean-parts')) && (await page.locator('#clean-parts li').count()) === 2 && (await model()).front === 0, `the part's step taken away: its faces are the house's again (${await page.textContent('#clean-parts')})`);

  // made again, then Make watertight carries it to the edited model; Select then says to start from the original
  await lookFrom(page, 'front');
  await selectOn();
  await mode('surface');
  const wall2 = await face({ group: 0, material: 0 });
  await page.mouse.click(wall2.x, wall2.y);
  await page.click('#select-make-part');
  await page.fill('#select-part-name', 'Front');
  await page.click('#select-part-yes');
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 2, null, { timeout: 30000 });
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => !document.getElementById('finish-result').classList.contains('hidden') || /couldn't|failed/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  const edited = await page.evaluate(() => { const mp = window.modelPainter, m = mp.loaded.model; return { shown: mp.shown, front: Array.from(m.faceGroup).filter((g) => g === 2).length, names: m.groupNames }; });
  check(edited.shown === 'finished' && edited.front > 0 && JSON.stringify(edited.names) === '["","","Front"]', `Make watertight carries the part to the edited model: ${JSON.stringify(edited)}`);
  await goTab(page, 'model');
  // on the edited model faces can be selected, but Remove changes the original: it says to start from it
  await selectOn();
  await mode('piece');
  const piece = await face({});
  await page.mouse.click(piece.x, piece.y);
  const n0 = await faces();
  check((await selected()) > 0 && (await page.getAttribute('#clean-remove-picked', 'aria-disabled')) === 'true', `the edited model's faces can be selected (${await selected()}), Remove marked as not to be used`);
  await page.click('#clean-remove-picked', { force: true });
  await page.waitForTimeout(200);
  check((await faces()) === n0 && /Start from original/.test(await page.textContent('#status')), `Remove says to start from the original: ${await page.textContent('#status')}`);
  await page.click('#clean-pick-clear');
  await mode('piece');
  await page.click('#view-select-piece');

  // Displace after a part made and faces removed: the relief as without them, the part a part still
  await open(['plate-grid.glb']);
  const displace = async () => {
    await goTab(page, 'relief');
    await page.fill('#relief-d-vertices', '20');
    await page.click('#relief-displace-run');
    await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
    await page.click('#apply-bar-apply');
    await page.waitForFunction(() => window.modelPainter.history.steps.some((s) => s.icon === 'displace' && /Displaced/.test(s.title)), null, { timeout: 30000 });
    return page.evaluate(() => {
      // the top's height in the disc and well off it (the plate is laid flat, Z up)
      const m = window.modelPainter.loaded.model, P = m.mesh.positions, T = m.mesh.triangles;
      let z0 = Infinity, cx = 0, cy = 0, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      for (let v = 0; v < P.length / 3; v++) { z0 = Math.min(z0, P[v * 3 + 2]); for (let d = 0; d < 2; d++) { lo[d] = Math.min(lo[d], P[v * 3 + d]); hi[d] = Math.max(hi[d], P[v * 3 + d]); } }
      cx = (lo[0] + hi[0]) / 2; cy = (lo[1] + hi[1]) / 2;
      const disc = [], off = [];
      for (let v = 0; v < P.length / 3; v++) {
        const r = Math.hypot(P[v * 3] - cx, P[v * 3 + 1] - cy), z = P[v * 3 + 2] - z0;
        if (r < 6) disc.push(z); else if (r > 14 && r < 18) off.push(z);
      }
      const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(a.length, 1);
      const part = [];
      for (let f = 0; f < m.faceGroup.length; f++) if (m.faceGroup[f] === 1) part.push((P[T[f * 3] * 3] + P[T[f * 3 + 1] * 3] + P[T[f * 3 + 2] * 3]) / 3 - cx);
      return { disc: mean(disc), off: mean(off), n: disc.length, part: part.length, partLeft: part.every((x) => x < 0.5), names: m.groupNames ?? null };
    });
  };
  const plain = await displace();
  await page.click('#undo');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 32, null, { timeout: 30000 });
  // the left half made a part, a corner square away from the disc removed (set by face: a click can't tell these flat faces apart)
  await goTab(page, 'model');
  await selectOn();
  const setSelection = (which) => page.evaluate((which) => {
    const st = window.modelPainter.selectTool, m = window.modelPainter.loaded.model, P = m.mesh.positions, T = m.mesh.triangles;
    st.selector();
    let cx = 0;
    for (let v = 0; v < P.length / 3; v++) cx += P[v * 3] / (P.length / 3);
    let cy = 0;
    for (let v = 0; v < P.length / 3; v++) cy += P[v * 3 + 1] / (P.length / 3);
    st.mask.fill(0);
    for (let f = 0; f < T.length / 3; f++) {
      const c = [0, 1].map((d) => (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3);
      st.mask[f] = which === 'left' ? +(c[0] < cx) : which === 'corner' ? +(c[0] > cx + 10 && c[1] > cy + 10) : +(c[0] < cx - 10 && c[1] < cy - 10);
    }
    st.render();
  }, which);
  await setSelection('left');
  await page.click('#select-make-part');
  await page.fill('#select-part-name', 'Left half');
  await page.click('#select-part-yes');
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.clean.steps.length === 1, null, { timeout: 30000 });
  await setSelection('corner');
  check((await selected()) === 2, `a corner square selected: ${await selected()} faces`);
  await page.click('#clean-remove-picked');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 30, null, { timeout: 30000 });
  const stepped = await displace();
  check(plain.n > 20 && stepped.n > 20 && Math.abs(plain.disc - stepped.disc) < 0.05 && Math.abs(plain.off - stepped.off) < 0.05 && stepped.disc - stepped.off > 0.5,
    `Displace raises the disc the same with a part made and faces removed: ${JSON.stringify({ plain, stepped })}`);
  check(stepped.part > 20 && stepped.partLeft && JSON.stringify(stepped.names) === '["","Left half"]', `and the part made is a part of the displaced model still: ${stepped.part} faces, names ${JSON.stringify(stepped.names)}`);
  await goTab(page, 'model');
  check(/Left half/.test(await page.textContent('#clean-parts')), `Scene lists it on the displaced model: ${await page.textContent('#clean-parts')}`);
  // a step on the original after a Remesh step on it: made on the displaced model, which it keeps; the Remesh step
  // leaves the Remesh list (it can't be undone into the model made again), as for any Repair step; Undo brings it back
  const displacedFaces = await faces();
  await selectOn();
  await setSelection('other corner');
  await page.click('#clean-remove-picked');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 < n, displacedFaces, { timeout: 60000 });
  const after = await page.evaluate(() => ({ relief: window.modelPainter.remeshSteps, steps: window.modelPainter.sources.host.session().state.clean.steps.length, names: window.modelPainter.loaded.model.groupNames }));
  check(after.relief === 0 && after.steps === 1 && JSON.stringify(after.names) === '["","Left half"]', `a Repair step after Displace on the original works on the displaced model, the Remesh step off its list: ${JSON.stringify(after)}`);
  await page.click('#undo');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, displacedFaces, { timeout: 30000 });
  check((await page.evaluate(() => window.modelPainter.remeshSteps)) === 1, 'Undo takes the step back and the Remesh step is listed again');
}
