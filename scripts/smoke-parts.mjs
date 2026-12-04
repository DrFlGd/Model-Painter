// The parts in Scene, in the built app (called from smoke.mjs): a robot of seven named parts (an OBJ, each part an
// object of its own colour). Rows selected by a click, Ctrl and Shift, cleared by Escape and by a click on empty
// space, the eye leaving the selection alone, and the parts selected tinted on the model; the keys (arrows, Space,
// Shift, Delete leaving out and putting back); a part renamed by a double-click, by F2 and by the Rename button
// (Escape and an empty name doing nothing), each a step on History; parts merged and the merge taken away, also with
// a part left out; Select its faces turning Select on with them, Remove after it, and a part clicked in Part marking
// its row; a project reopened with the names and the merge; and, once the edited model exists, each refusing with
// the note.

import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const TAB_OF = { clean: 'repair', finish: 'repair' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
}
const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);

/** A GLB of `json` and its binary chunk. */
function glb(json, bin) {
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  const body = Buffer.concat([chunk(0x4e4f534a, text), chunk(0x004e4942, bin)]);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

/** The robot (a GLB, Y up, in metres): seven parts named as Dark STL names them (extras.modelWorkshop.part), each a box of its own colour, its sides n × n quads. */
export function partsFixtures(out) {
  const parts = [];
  const box = (name, colour, lo, hi, n) => {
    const pos = [], idx = [];
    // the six sides, each a grid: corner, along u, along v (turned so the faces look out)
    const sides = [
      [[lo[0], lo[1], hi[2]], [hi[0] - lo[0], 0, 0], [0, hi[1] - lo[1], 0]],
      [[hi[0], lo[1], lo[2]], [lo[0] - hi[0], 0, 0], [0, hi[1] - lo[1], 0]],
      [[lo[0], lo[1], lo[2]], [0, 0, hi[2] - lo[2]], [0, hi[1] - lo[1], 0]],
      [[hi[0], lo[1], hi[2]], [0, 0, lo[2] - hi[2]], [0, hi[1] - lo[1], 0]],
      [[lo[0], lo[1], lo[2]], [hi[0] - lo[0], 0, 0], [0, 0, hi[2] - lo[2]]],
      [[lo[0], hi[1], hi[2]], [hi[0] - lo[0], 0, 0], [0, 0, lo[2] - hi[2]]],
    ];
    for (const [c, du, dv] of sides) {
      const at = [];
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { at.push(pos.length / 3); pos.push(...[0, 1, 2].map((d) => (c[d] + (du[d] * i) / n + (dv[d] * j) / n) / 1000)); }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = at[j * (n + 1) + i], b = at[j * (n + 1) + i + 1], cc = at[(j + 1) * (n + 1) + i + 1], d = at[(j + 1) * (n + 1) + i];
        idx.push(a, b, cc, a, cc, d);
      }
    }
    parts.push({ name, colour, pos, idx });
  };
  box('Base plate', [120, 128, 140], [-40, 0, -30], [40, 6, 30], 2);
  box('Legs', [214, 150, 90], [-12, 6, -8], [12, 36, 8], 2);
  box('Body', [235, 235, 235], [-22, 36, -14], [22, 76, 14], 3);
  box('Left arm', [150, 156, 168], [-52, 62, -5], [-22, 70, 5], 2);
  box('Right arm', [150, 156, 168], [22, 62, -5], [52, 70, 5], 2);
  box('Head', [245, 245, 245], [-14, 76, -12], [14, 100, 12], 4);
  box('Antenna', [230, 80, 60], [-1.5, 100, -1.5], [1.5, 112, 1.5], 1);
  const chunks = [], bufferViews = [], accessors = [], primitives = [], materials = [];
  let offset = 0;
  const put = (data, type, count, extra = {}) => {
    const b = Buffer.from(data.buffer);
    const pad = Buffer.alloc((4 - (b.length % 4)) % 4);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: b.length });
    chunks.push(b, pad);
    offset += b.length + pad.length;
    accessors.push({ bufferView: bufferViews.length - 1, componentType: data instanceof Float32Array ? 5126 : 5123, count, type, ...extra });
    return accessors.length - 1;
  };
  parts.forEach((p, i) => {
    const P = Float32Array.from(p.pos);
    const min = [0, 1, 2].map((d) => Math.min(...p.pos.filter((_, k) => k % 3 === d))), max = [0, 1, 2].map((d) => Math.max(...p.pos.filter((_, k) => k % 3 === d)));
    const position = put(P, 'VEC3', P.length / 3, { min, max });
    const indices = put(Uint16Array.from(p.idx), 'SCALAR', p.idx.length);
    materials.push({ name: p.name, pbrMetallicRoughness: { baseColorFactor: [...p.colour.map((c) => (c / 255) ** 2.2), 1], metallicFactor: 0, roughnessFactor: 0.8 } });
    primitives.push({ attributes: { POSITION: position }, indices, material: i, extras: { modelWorkshop: { part: { index: i, name: p.name } } } });
  });
  const bin = Buffer.concat(chunks);
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'robot' }], meshes: [{ primitives }], materials, accessors, bufferViews, buffers: [{ byteLength: bin.length }] };
  writeFileSync(join(out, 'robot.glb'), glb(json, bin));
}
/** Faces each part has: 6 sides of n × n quads. */
const FACES = { 'Base plate': 48, Legs: 48, Body: 108, 'Left arm': 48, 'Right arm': 48, Head: 192, Antenna: 12 };
const TOTAL = Object.values(FACES).reduce((a, b) => a + b, 0);

export async function smokeParts({ page, check, open, out }) {
  partsFixtures(out);
  const info = await open(['robot.glb']);
  check(new RegExp(`${TOTAL.toLocaleString('en-US')} triangles`).test(info), `the robot opens: ${info}`);
  await goTab(page, 'model');
  await goRight(page, 'history');
  const row = (g) => `#clean-parts li[data-part="${g}"]`;
  // a part left out of the model, or put back: its row selected, then Leave out (or Put back) on the bar over the list
  const leave = async (g) => { await page.click(`${row(g)} .part-name`); await page.click('#scene-part-leave'); };
  const tris = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  const state = () => page.evaluate(() => {
    const p = window.modelPainter.cleanTab.parts, list = document.getElementById('clean-parts');
    const o = p.overlay.mesh;
    return {
      picked: p.selected,
      rows: [...list.querySelectorAll('li')].map((l) => `${l.querySelector('.part-label, input')?.textContent || l.querySelector('input')?.value}${l.getAttribute('aria-selected') === 'true' ? '*' : ''}`),
      tint: o.visible ? o.geometry.attributes.position.count / 3 : 0,
      count: document.getElementById('scene-parts-picked').textContent,
      focus: list.getAttribute('aria-activedescendant'),
    };
  });
  // the steps on History whose repairs are on the model now (each has its ×), with their icons
  const steps = async () => (await page.waitForTimeout(200), page.$$eval('#history li.removable', (ls) => ls.map((l) => `${l.querySelector('.history-icon .ic')?.dataset.ic}:${l.querySelector('.history-label').textContent}`)));
  const off = (b) => page.isDisabled(b);

  // ---------- the rows: a click, Ctrl, Shift, Escape, empty space ----------
  let s = await state();
  check(s.rows.join() === 'Base plate,Legs,Body,Left arm,Right arm,Head,Antenna' && s.count === 'Click a part to select it' && await page.isVisible('#scene-parts-bar')
    && await off('#scene-part-rename') && await off('#scene-part-merge') && await off('#scene-part-faces') && (await page.getAttribute('#clean-parts', 'role')) === 'listbox',
  `Scene lists the seven parts by name, a bar over them with nothing to do yet: ${JSON.stringify(s)}`);
  await page.click(`${row(2)} .part-name`);
  s = await state();
  check(s.picked.join() === '2' && s.rows[2] === 'Body*' && s.tint === FACES.Body && s.count === '1 part selected' && !(await off('#scene-part-rename')) && await off('#scene-part-merge') && !(await off('#scene-part-faces')),
    `a click selects the body, tinted on the model: ${JSON.stringify(s)}`);
  await page.click(row(5), { modifiers: ['Control'] });
  s = await state();
  check(s.picked.join() === '2,5' && s.tint === FACES.Body + FACES.Head && s.count === '2 parts selected' && !(await off('#scene-part-merge')) && await off('#scene-part-rename'), `Ctrl adds the head: ${JSON.stringify(s)}`);
  await page.click(row(5), { modifiers: ['Control'] });
  check((await state()).picked.join() === '2', 'Ctrl on it again takes it away');
  await page.click(row(2));
  await page.click(row(4), { modifiers: ['Shift'] });
  s = await state();
  check(s.picked.join() === '2,3,4' && s.tint === FACES.Body + FACES['Left arm'] + FACES['Right arm'], `Shift takes the range from the body to the right arm: ${JSON.stringify(s)}`);
  // the eye hides a part in the view without touching the model or the selection
  await page.click(`${row(6)} .eye`);
  s = await state();
  const hid = await page.evaluate(() => ({ hidden: window.modelPainter.selectTool.hiddenCount(), eye: document.querySelector('#clean-parts li[data-part="6"] .eye').getAttribute('aria-pressed') }));
  check(s.picked.join() === '2,3,4' && s.tint === FACES.Body + FACES['Left arm'] + FACES['Right arm'] && hid.hidden === FACES.Antenna && hid.eye === 'false' && (await tris()) === TOTAL,
    `the eye hides the antenna in the view, the model and the selection as they were: ${JSON.stringify({ ...s, ...hid })}`);
  await page.click(`${row(6)} .eye`);
  check((await page.evaluate(() => window.modelPainter.selectTool.hiddenCount())) === 0, 'its eye again shows it');
  // Leave out on the bar leaves a part out of the model (a step), and puts it back
  await leave(6);
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL - FACES.Antenna, { timeout: 30000 });
  check((await page.locator(`${row(6)}.off`).count()) === 1 && (await page.getAttribute('#scene-part-leave', 'aria-label')) === 'Put back', 'Leave out takes the antenna out of the model, the bar offering to put it back');
  await leave(6);
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL, { timeout: 30000 });
  await page.click(row(2));
  await page.click(row(4), { modifiers: ['Shift'] });
  await page.keyboard.press('Escape');
  s = await state();
  check(s.picked.length === 0 && s.tint === 0 && s.count === 'Click a part to select it', `Escape clears it: ${JSON.stringify(s)}`);
  await page.click(row(1));
  const note = await page.locator('#elements-note').boundingBox();
  await page.mouse.click(note.x + note.width - 4, note.y + note.height + 6);
  check((await state()).picked.length === 0, 'a click on the empty space under the list clears it too');

  // ---------- the keys ----------
  await page.focus('#clean-parts');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  s = await state();
  // the hint is written just after the focus moves (a timeout): give it a moment on a busy machine
  await page.waitForFunction(() => /Space: select/.test(document.getElementById('view-hint').textContent), null, { timeout: 2000 }).catch(() => {});
  const keysHint = await page.textContent('#view-hint');
  check(s.focus === 'scene-part-1' && s.picked.length === 0 && /Space: select/.test(keysHint), `the list is one stop: Down moves to the legs without selecting (${s.focus}); the status bar says the keys: ${keysHint}`);
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  s = await state();
  check(s.picked.join() === '1,2,3' && s.focus === 'scene-part-3', `Space selects it, Shift and Down take a range: ${JSON.stringify(s)}`);
  await page.keyboard.press('Space');
  check((await state()).picked.join() === '1,2', 'Space on a selected one takes it away');
  const moved = await page.textContent('#view-hint');
  await page.keyboard.press('Delete');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL - FACES.Legs - FACES.Body, { timeout: 30000 });
  check((await page.locator(`${row(1)}.off`).count()) === 1 && (await page.locator(`${row(2)}.off`).count()) === 1 && (await state()).picked.join() === '1,2', 'Delete leaves the parts selected out, asking nothing');
  await page.focus('#clean-parts');
  await page.keyboard.press('Delete');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL, { timeout: 30000 });
  check(!/move the view/.test(moved), `Delete again puts them back; Space selected rather than held the view to move: ${moved}`);
  await page.focus('#clean-parts');
  await page.keyboard.press('Escape');

  // ---------- rename three ways ----------
  await page.dblclick(`${row(2)} .part-label`);
  check(await page.isVisible('#scene-part-name') && (await page.inputValue('#scene-part-name')) === 'Body' && (await page.evaluate(() => document.activeElement?.id)) === 'scene-part-name', 'a double-click on a name edits it in place');
  await page.fill('#scene-part-name', 'Torso');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Torso/.test(document.getElementById('clean-parts').textContent) && !document.getElementById('scene-part-name'), null, { timeout: 30000 });
  check(JSON.stringify(await steps()) === '["rename:Part renamed: Body to Torso"]' && (await page.evaluate(() => window.modelPainter.loaded.model.groupNames))[2] === 'Torso' && (await page.evaluate(() => document.activeElement?.id)) === 'clean-parts',
    `Enter keeps it, a step on History with its icon: ${(await steps()).join(' | ')}`);
  await page.click(row(5));
  await page.keyboard.press('F2');
  await page.fill('#scene-part-name', 'Helmet');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  check(!(await page.$('#scene-part-name')) && (await steps()).length === 1 && (await state()).rows[5] === 'Head*', 'F2 edits it, Escape takes nothing');
  await page.keyboard.press('F2');
  await page.fill('#scene-part-name', '   ');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  check((await steps()).length === 1 && (await state()).rows[5] === 'Head*', 'an empty name does nothing');
  await page.click('#scene-part-rename');
  check((await page.inputValue('#scene-part-name')) === 'Head', 'the Rename button edits the name selected');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  check((await steps()).length === 1, 'a name left as it was does nothing');
  await page.click('#scene-part-rename');
  await page.fill('#scene-part-name', 'Helmet');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 2, null, { timeout: 30000 });
  check((await steps())[1] === 'rename:Part renamed: Head to Helmet' && (await state()).rows[5] === 'Helmet*', `the Rename button, then Enter: ${(await steps()).join(' | ')}`);

  // ---------- merge, and taking it away ----------
  await page.click(row(3));
  await page.click(row(4), { modifiers: ['Control'] });
  await page.click('#scene-part-merge');
  await page.waitForFunction(() => document.querySelectorAll('#clean-parts li').length === 6, null, { timeout: 30000 });
  s = await state();
  const groups = () => page.evaluate(() => [...new Set(window.modelPainter.loaded.model.faceGroup)].sort((a, b) => a - b).join());
  check(s.rows.join() === 'Base plate,Legs,Torso,Left arm*,Helmet,Antenna' && /merged with Right arm/.test(await page.textContent(row(3))) && (await page.getAttribute(`${row(3)} .part-faces`, 'data-faces')) === String(FACES['Left arm'] + FACES['Right arm'])
    && (await groups()) === '0,1,2,3,5,6' && (await tris()) === TOTAL && s.picked.join() === '3' && (await steps())[2] === 'merge:Parts merged: Left arm and Right arm',
  `Merge makes the arms one part, named after the first, listed where it was: ${JSON.stringify(s)}; ${(await steps()).join(' | ')}`);
  await page.waitForTimeout(250); // (History lists the step just taken a moment after)
  await page.locator('#history li.removable .history-x').nth(2).click();
  await page.waitForFunction(() => document.querySelectorAll('#clean-parts li').length === 7, null, { timeout: 30000 });
  check((await groups()) === '0,1,2,3,4,5,6' && (await state()).rows[4] === 'Right arm' && (await steps()).length === 2, 'taken away on History, they are two parts again');
  // a merged part that takes in a part left out: in the model, and taking the merge away leaves it out again
  await leave(6);
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL - FACES.Antenna, { timeout: 30000 });
  await page.click(row(5));
  await page.click(row(6), { modifiers: ['Control'] });
  await page.click('#scene-part-merge');
  await page.waitForFunction(() => document.querySelectorAll('#clean-parts li').length === 6, null, { timeout: 30000 });
  check((await tris()) === TOTAL && /merged with Antenna/.test(await page.textContent(row(5))) && (await page.locator(`${row(5)}.off`).count()) === 0,
    `merged with the helmet, the antenna left out is in the model again: ${await page.textContent(row(5))}`);
  await page.waitForTimeout(250); // (History lists the step just taken a moment after)
  await page.locator('#history li.removable .history-x').last().click();
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL - FACES.Antenna, { timeout: 30000 });
  check((await page.locator(`${row(6)}.off`).count()) === 1, 'the merge taken away, the antenna is left out as it was');
  await leave(6);
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL, { timeout: 30000 });
  // the arms merged again, kept for the project below
  await page.click(row(3));
  await page.click(row(4), { modifiers: ['Shift'] });
  await page.click('#scene-part-merge');
  await page.waitForFunction(() => document.querySelectorAll('#clean-parts li').length === 6, null, { timeout: 30000 });

  // ---------- Select its faces ----------
  await page.click(row(5));
  await page.click('#scene-part-faces');
  await page.waitForFunction(() => window.modelPainter.selectTool.selecting() && /faces? selected/.test(document.getElementById('clean-picked').textContent), null, { timeout: 30000 });
  const sel = await page.evaluate(() => { const st = window.modelPainter.selectTool, m = window.modelPainter.loaded.model; let n = 0, inPart = 0; st.mask.forEach((x, f) => { n += x; if (x && m.faceGroup[f] === 5) inPart++; }); return { n, inPart, tab: document.querySelector('#tabs button[aria-selected="true"]').dataset.tab, picked: document.getElementById('clean-picked').textContent, tint: window.modelPainter.cleanTab.parts.overlay.mesh.visible }; });
  check(sel.tab === 'model' && sel.n === FACES.Head && sel.inPart === FACES.Head && /^192 faces selected/.test(sel.picked) && !sel.tint && !(await page.isDisabled('#clean-remove-picked')),
    `Select its faces turns Select on, on Model, with the helmet's faces selected (the Scene tint stands aside): ${JSON.stringify(sel)}`);
  await page.click('#select-invert');
  check(await page.evaluate(() => window.modelPainter.selectTool.mask.reduce((a, x) => a + x, 0)) === TOTAL - FACES.Head, 'and Invert works on them');
  await page.click('#clean-pick-clear');
  // a part clicked in Part marks its row
  await page.click('#view-select-part');
  await page.$eval('#views button[data-view="front"]', (b) => b.click());
  await page.waitForTimeout(150);
  const at = await page.evaluate(() => {
    const mp = window.modelPainter, r = document.querySelector('#stage > canvas').getBoundingClientRect();
    for (let y = 0.2; y < 0.9; y += 0.02) for (let x = 0.3; x < 0.7; x += 0.02) {
      const f = mp.selectTool.faceAt(x * r.width, y * r.height);
      if (f >= 0 && mp.loaded.model.faceGroup[f] === 2) return { x: r.left + x * r.width, y: r.top + y * r.height };
    }
    return null;
  });
  await page.mouse.click(at.x, at.y);
  s = await state();
  check(s.picked.join() === '2' && s.rows[2] === 'Torso*', `in Part, a click on the torso marks its row in Scene: ${JSON.stringify(s)}`);
  await page.click('#clean-remove-picked');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL - FACES.Body, { timeout: 30000 });
  check((await steps()).at(-1) === 'remove:Faces selected on the model', 'Remove takes its faces away, a step after the merge');
  await page.waitForTimeout(250); // (History lists the step just taken a moment after)
  await page.locator('#history li.removable .history-x').last().click();
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, TOTAL, { timeout: 30000 });
  await page.click('#view-select-part');
  // Undo brought the torso back selected: cleared, so Fill fills by area (with a selection it fills only inside it)
  await page.click('#clean-pick-clear');

  // Paint's Whole part fills the merged part: both arms, nothing else
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="part"]');
  await page.keyboard.press('2');
  const arm = await page.evaluate(() => {
    const mp = window.modelPainter, r = document.querySelector('#stage > canvas').getBoundingClientRect();
    for (let y = 0.1; y < 0.9; y += 0.01) for (let x = 0.05; x < 0.95; x += 0.01) {
      const f = mp.selectTool.faceAt(x * r.width, y * r.height);
      if (f >= 0 && mp.loaded.model.faceGroup[f] === 3) return { x: r.left + x * r.width, y: r.top + y * r.height };
    }
    return null;
  });
  await page.mouse.click(arm.x, arm.y);
  await page.waitForTimeout(200);
  // (a whole part is the piece clicked within its part, as for any part: the arms are two pieces of the merged part)
  const inPaint = await page.evaluate(() => Array.from(window.modelPainter.paint.groups).filter((g) => g === 3).length);
  check(new RegExp(`The part \\(${FACES['Left arm']} triangles\\) is colour 2 now`).test(await page.textContent('#status')) && inPaint === FACES['Left arm'] + FACES['Right arm'],
    `Whole part fills the arm clicked, the paint knowing both arms as one part (${inPaint} faces): ${await page.textContent('#status')}`);
  await goTab(page, 'model');

  // ---------- a project keeps the names and the merge ----------
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'robot.mpaint'); }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goTab(page, 'model');
  await goRight(page, 'history');
  s = await state();
  check(s.rows.join() === 'Base plate,Legs,Torso,Left arm,Helmet,Antenna' && (await steps()).length === 3 && (await groups()) === '0,1,2,3,5,6' && (await tris()) === TOTAL,
    `a project reopened has the names and the merge: ${s.rows.join()}; ${(await steps()).join(' | ')}`);

  // ---------- once the edited model exists, each refuses with the note ----------
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => window.modelPainter.shown === 'finished' || /couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goRight(page, 'history');
  const edited = await page.evaluate(() => { const m = window.modelPainter.loaded.model; return { shown: window.modelPainter.shown, names: m.groupNames, groups: [...new Set(m.faceGroup)].sort((a, b) => a - b).join() }; });
  check(edited.shown === 'finished' && edited.names?.[2] === 'Torso' && edited.names?.[5] === 'Helmet' && edited.groups === '0,1,2,3,5,6', `Make watertight carries the names and the merged part to the edited model: ${JSON.stringify(edited)}`);
  const before = await steps();
  await page.click(row(2));
  await page.click(row(5), { modifiers: ['Control'] });
  s = await state();
  check(s.picked.join() === '2,5' && (await page.getAttribute('#scene-part-merge', 'aria-disabled')) === 'true' && /Start from original/.test(await page.getAttribute('#scene-part-merge', 'title')), `rows still select, Merge says to start from the original: ${JSON.stringify(s)}`);
  const refused = async (what) => {
    await page.evaluate(() => document.getElementById('elements-note').classList.remove('refused'));
    await what();
    await page.waitForTimeout(150);
    return /Start from original/.test(await page.textContent('#elements-note')) && await page.evaluate(() => document.getElementById('elements-note').classList.contains('refused')) && !(await page.$('#scene-part-name'));
  };
  const r1 = await refused(() => page.click('#scene-part-merge', { force: true }));
  const r2 = await refused(() => page.dblclick(`${row(2)} .part-label`));
  const r3 = await refused(async () => { await page.focus('#clean-parts'); await page.keyboard.press('Delete'); });
  const r4 = await refused(() => page.click('#scene-part-faces', { force: true }));
  check(r1 && r2 && r3 && r4 && JSON.stringify(await steps()) === JSON.stringify(before) && (await state()).rows.length === 6,
    `Merge, a double-click to rename, Delete and Select its faces each refuse with the note: ${[r1, r2, r3, r4]}`);
  await page.focus('#clean-parts');
  await page.keyboard.press('Escape');
}
