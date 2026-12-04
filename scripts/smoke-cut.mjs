// The Cut tab, in the built app (called from smoke.mjs): a box 40 × 30 × 40 opened. Its directions (X, Y, Z and Free
// cut, no Facing me) and handles: an axis cut slid by its arrow only along its axis, with no rings and no yellow
// middle; a cut turned free through the same place, its three rings up, its angles typed in the card, turned by
// dragging its X ring (5° steps), and slid by its yellow middle the way it faces. The rail's Add a cut, Cut list and
// Cut it; the cut's card at the top left of the view, folded and opened, put down by Escape, its ×, and a click on
// nothing; a plane hidden by its eye and a cut taken away by its ×. Then Cut it as a step: recorded by a recipe,
// listed in History with its icon, Edited lit, the pieces as parts in Scene, Original | Edited comparing, the cut
// model painted (and its pieces with it), Remesh taking it, Print Review measuring its walls, a repair keeping the
// pieces, Each piece saving them, Undo and Redo, and a project keeping the cut; last, the recipe cutting a fresh box
// the same way.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
}

/** A box from lo to hi as an ASCII STL, its sides facing out. */
function boxStl(lo, hi) {
  const v = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]], [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return `solid box\n${f.map((t) => `facet normal 0 0 0\n outer loop\n${t.map((i) => `  vertex ${v[i].join(' ')}`).join('\n')}\n endloop\nendfacet`).join('\n')}\nendsolid box\n`;
}

const near = (a, b, eps = 1e-3) => a.every((x, i) => Math.abs(x - b[i]) <= eps);

/** Where on the page a point of the world is. */
const screenOf = (page, p) => page.evaluate((p) => {
  const st = window.modelPainter.stage;
  const v = st.camera.position.clone().set(p[0], p[1], p[2]).project(st.camera);
  const r = st.renderer.domElement.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, p);

/** Where on the page a part of the chosen cut's handles is: 'arrow' (its tip) or 'centre', or null. */
const partAt = (page, part) => page.evaluate((part) => {
  const st = window.modelPainter.stage;
  let best = null;
  st.extras.traverse((o) => { if (o.userData?.part === part && o.type === 'Mesh' && (!best || o.position.z > best.position.z)) best = o; });
  if (!best) return null;
  const v = best.getWorldPosition(best.position.clone()).project(st.camera);
  const r = st.renderer.domElement.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, part);

/** Where on the page a free cut's ring for `axis` is, scanning round its middle, with the way round it on the page. */
const ringAt = (page, axis) => page.evaluate((axis) => {
  const mp = window.modelPainter, st = mp.stage, rings = mp.cut.planes.rings;
  const r = st.renderer.domElement.getBoundingClientRect();
  const c = rings.object.getWorldPosition(rings.object.position.clone()).project(st.camera);
  const cx = r.left + ((c.x + 1) / 2) * r.width, cy = r.top + ((1 - c.y) / 2) * r.height;
  for (let rad = 20; rad < 400; rad += 3) for (let a = 0; a < 360; a += 4) {
    const t = (a * Math.PI) / 180, x = cx + rad * Math.cos(t), y = cy + rad * Math.sin(t);
    rings.pointerHover({ x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1, button: 0 });
    if (rings.axis === axis) {
      rings.axis = null;
      return { x, y, tx: -Math.sin(t), ty: Math.cos(t) };
    }
  }
  rings.axis = null;
  return null;
}, axis);

async function drag(page, [x, y], dx, dy) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx * 0.5, y + dy * 0.5, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

export async function smokeCut({ page, check, open, out, shot = null }) {
  writeFileSync(join(out, 'cut-box.stl'), boxStl([0, 0, 0], [40, 30, 40]));
  writeFileSync(join(out, 'cut-box2.stl'), boxStl([0, 0, 0], [40, 30, 40]));
  const info = await open(['cut-box.stl']);
  check(/12 triangles/.test(info), `the box opens for cutting: ${info}`);
  const cuts = () => page.evaluate(() => window.modelPainter.cut.planesState());
  const say = () => page.textContent('#status');
  await goTab(page, 'cut');

  // ---------- the rail and the directions ----------
  const rail = await page.$$eval('#rail-map .rail-btn', (bs) => bs.map((b) => b.textContent.trim()));
  check(JSON.stringify(rail) === '["Add a cut","Cut list","Cut it"]', `the rail of Cut: Add a cut, Cut list, Cut it: ${JSON.stringify(rail)}`);
  const ways = await page.$$eval('#cut-add button', (bs) => bs.map((b) => b.dataset.axis));
  const dirs = await page.$$eval('#cut-dir button', (bs) => bs.map((b) => b.dataset.dir));
  const facing = await page.evaluate(() => /Facing me/i.test(document.getElementById('tab-cut').textContent + document.getElementById('cut-card').textContent));
  check(JSON.stringify(ways) === '["x","y","z","free"]' && JSON.stringify(dirs) === '["x","y","z","free"]' && !facing, `the directions are X, Y, Z and Free cut, with no Facing me: ${ways} / ${dirs}`);
  check(await page.isHidden('#cut-card'), 'with no cut chosen, there is no card');

  // ---------- an axis cut: its arrow slides it along X only ----------
  await page.click('#cut-add button[data-axis="x"]');
  const x0 = (await cuts()).cuts[0];
  check(JSON.stringify(x0.normal) === '[1,0,0]' && near(x0.point, [0, 0, 20]) && /X at 0\.0 mm/.test(await page.textContent('#cut-list')),
    `a cut across X through the middle: ${JSON.stringify(x0)} ${await page.textContent('#cut-list')}`);
  const axisHandles = await page.evaluate(() => {
    let centre = 0, knob = 0;
    window.modelPainter.stage.extras.traverse((o) => { if (o.userData?.part === 'centre') centre++; if (o.userData?.part === 'knob') knob++; });
    return { centre, knob, rings: window.modelPainter.cut.planes.ringsUp };
  });
  check(axisHandles.centre === 0 && axisHandles.knob === 0 && !axisHandles.rings, `an axis cut has its arrow only: no rings, no yellow middle, no ball facing the view: ${JSON.stringify(axisHandles)}`);
  {
    const tip = await partAt(page, 'arrow');
    const [px, py] = await screenOf(page, x0.point), [qx, qy] = await screenOf(page, [x0.point[0] + 10, x0.point[1], x0.point[2]]);
    const l = Math.hypot(qx - px, qy - py) || 1;
    // along the arrow on the page, and a little across it: it still only slides along X
    await drag(page, tip, ((qx - px) / l) * 50 + 15, ((qy - py) / l) * 50 + 15);
  }
  const x1 = (await cuts()).cuts[0];
  check(JSON.stringify(x1.normal) === '[1,0,0]' && x1.point[0] > 1 && x1.point[0] <= 20 && near(x1.point.slice(1), [0, 20]) && new RegExp(`X at ${x1.point[0].toFixed(1)} mm`).test(await page.textContent('#cut-list')),
    `dragging its arrow slides it along X only: ${JSON.stringify(x1)} ${await page.textContent('#cut-list')}`);
  await page.fill('#cut-position-num', '12');
  await page.dispatchEvent('#cut-position-num', 'change');
  check(near((await cuts()).cuts[0].point, [12, 0, 20]) && (await page.textContent('#cut-position-label')) === 'X at', `typed, X at 12 mm: ${JSON.stringify((await cuts()).cuts[0])}`);

  // ---------- the card: top left of the view, folded, put down ----------
  const where = await page.evaluate(() => {
    const c = document.getElementById('cut-card').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect();
    return { left: c.left - s.left, top: c.top - s.top, w: c.width, title: document.getElementById('cut-card-title').textContent };
  });
  check(await page.isVisible('#cut-card') && where.left >= 4 && where.left <= 24 && where.top >= 4 && where.top <= 80 && where.w < 340 && where.title === 'Cut 1',
    `the chosen cut's card is at the top left of the view: ${JSON.stringify(where)}`);
  shot && await page.screenshot({ path: join(shot, 'cut-card-axis.png') });
  await page.click('#cut-card-fold');
  const folded = await page.evaluate(() => ({ h: document.getElementById('cut-card').getBoundingClientRect().height, body: !document.getElementById('cut-card-body').classList.contains('hidden'), kept: localStorage.getItem('model-painter-cut-card') }));
  await page.click('#cut-card-fold');
  check(folded.h < 50 && !folded.body && folded.kept === 'folded' && await page.isVisible('#cut-dir'), `the chevron folds the card to its title, and opens it: ${JSON.stringify(folded)}`);
  await page.keyboard.press('Escape');
  check(await page.isHidden('#cut-card') && (await cuts()).selected === -1, 'Escape puts the cut down, its card gone');
  await page.click('#cut-list li[data-cut="0"]');
  await page.click('#cut-card-close');
  check(await page.isHidden('#cut-card') && (await cuts()).cuts.length === 1, 'the card\'s × puts it down too, the cut kept');
  await page.click('#cut-list li[data-cut="0"]');
  {
    const v = await page.locator('#stage > canvas').first().boundingBox();
    const at = [v.x + v.width * 0.8, v.y + v.height * 0.5];
    await page.mouse.click(...at);
  }
  check(await page.isHidden('#cut-card'), 'and so does a click on nothing in the view');
  shot && await page.screenshot({ path: join(shot, 'cut-list.png') });

  // ---------- a cut turned free: rings, angles, its yellow middle ----------
  await page.click('#cut-list li[data-cut="0"]');
  await page.click('#cut-dir button[data-dir="z"]');
  const z0 = (await cuts()).cuts[0];
  check(JSON.stringify(z0.normal) === '[0,0,1]' && /Z at 20\.0 mm/.test(await page.textContent('#cut-list')), `Z squares it across Z: ${await page.textContent('#cut-list')}`);
  await page.click('#cut-dir button[data-dir="free"]');
  const f0 = (await cuts()).cuts[0];
  const freeHandles = await page.evaluate(() => {
    let centre = 0;
    window.modelPainter.stage.extras.traverse((o) => { if (o.userData?.part === 'centre' && o.visible) centre++; });
    return { centre, rings: window.modelPainter.cut.planes.ringsUp, angles: !document.getElementById('cut-angles').classList.contains('hidden') };
  });
  check(f0.dir === 'free' && JSON.stringify(f0.normal) === '[0,0,1]' && near(f0.point, z0.point) && freeHandles.centre === 1 && freeHandles.rings && freeHandles.angles && /Free cut/.test(await page.textContent('#cut-list')),
    `Free cut keeps the plane where it was, with three rings, a yellow middle and its angles in the card: ${JSON.stringify({ f0, freeHandles })}`);
  await page.fill('#cut-turn-x', '30');
  await page.dispatchEvent('#cut-turn-x', 'change');
  const f1 = (await cuts()).cuts[0];
  check(near(f1.normal, [0, -0.5, Math.sqrt(3) / 2], 1e-4) && JSON.stringify(f1.turn) === '[30,0,0]', `30° typed round X turns it: ${JSON.stringify(f1)}`);
  await page.fill('#cut-turn-x', '0');
  await page.dispatchEvent('#cut-turn-x', 'change');
  shot && await page.screenshot({ path: join(shot, 'cut-free-rings.png') });
  // its X ring dragged: turned round X, in 5° steps
  const ring = await ringAt(page, 'X');
  check(!!ring, `its X ring is found round its middle: ${JSON.stringify(ring)}`);
  if (ring) {
    await drag(page, [ring.x, ring.y], ring.tx * 70, ring.ty * 70);
    const f2 = (await cuts()).cuts[0];
    check(Math.abs(f2.turn[0]) >= 5 && f2.turn[0] % 5 === 0 && f2.turn[1] === 0 && f2.turn[2] === 0 && Math.abs(f2.normal[0]) < 1e-6 && Math.abs(f2.normal[1]) > 0.05 && (await page.inputValue('#cut-turn-x')) === String(f2.turn[0]),
      `dragging the red ring turns it round X, 5° at a time: ${JSON.stringify(f2)} ${await page.inputValue('#cut-turn-x')}`);
  }
  // its yellow middle slides it the way it faces
  {
    const f = (await cuts()).cuts[0];
    const ball = await partAt(page, 'centre');
    const [px, py] = await screenOf(page, f.point), [qx, qy] = await screenOf(page, f.point.map((v, i) => v + f.normal[i] * 10));
    const l = Math.hypot(qx - px, qy - py) || 1;
    await drag(page, ball, ((qx - px) / l) * 40, ((qy - py) / l) * 40);
    const g = (await cuts()).cuts[0];
    const d = g.point.map((v, i) => v - f.point[i]), along = d.reduce((a, v, i) => a + v * f.normal[i], 0);
    const across = Math.hypot(...d.map((v, i) => v - along * f.normal[i]));
    check(JSON.stringify(g.turn) === JSON.stringify(f.turn) && along > 1 && across < 0.05, `dragging its yellow middle slides it the way it faces, not turning it: ${along.toFixed(2)} mm along, ${across.toFixed(3)} across`);
  }
  // the eye hides its plane; × takes a cut away
  await page.click('#cut-add button[data-axis="y"]');
  check((await page.locator('#cut-list li').count()) === 2 && /Y at 0\.0 mm/.test(await page.textContent('#cut-list li[data-cut="1"]')), `a second cut, across Y: ${await page.textContent('#cut-list')}`);
  await page.click('#cut-list li[data-cut="1"] .cut-row-eye');
  const hidden = await page.evaluate(() => ({ hidden: window.modelPainter.cut.planesState().cuts[1].hidden, off: document.querySelector('#cut-list li[data-cut="1"]').classList.contains('off') }));
  check(hidden.hidden && hidden.off, `its eye hides its plane in the view: ${JSON.stringify(hidden)}`);
  await page.click('#cut-list li[data-cut="1"] .cut-row-remove');
  check((await page.locator('#cut-list li').count()) === 1, 'its × takes it away');

  // ---------- Cut it: a step on the model ----------
  await page.click('#cut-list li[data-cut="0"]');
  await page.click('#cut-dir button[data-dir="z"]');
  await page.fill('#cut-position-num', '20');
  await page.dispatchEvent('#cut-position-num', 'change');
  // pegs, whatever joint was chosen last (a new cut takes it)
  await page.click('#cut-joint button[data-joint="pegs"]');
  await goRight(page, 'export');
  await page.click('#recipe-record');
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.click('#cut-run');
  await page.waitForFunction(() => /^Cut into|couldn't|stopped/.test(document.getElementById('status').textContent), null, { timeout: 180000 });
  check(/^Cut into 2 pieces in .* s, after making it watertight/.test(await say()), `with no edited model, Cut it makes it watertight, then cuts it: ${await say()}`);
  check(/Recording: 2 steps\. Cut it with 1 plane \(pegs\)\./.test(await page.textContent('#recipe-info')), `the recipe records the cut: ${await page.textContent('#recipe-info')}`);
  await page.click('#recipe-record');
  await page.waitForSelector('#recipe-name-dialog');
  await page.fill('#recipe-name', 'Cut in half');
  await page.click('#recipe-name-ok');
  await page.waitForFunction(() => /Kept the recipe/.test(document.getElementById('recipe-info').textContent));
  const after = async () => page.evaluate(() => {
    const mp = window.modelPainter, m = mp.loaded.model;
    return {
      shown: mp.shown, groups: [...new Set(m.faceGroup)].sort().join(), pieces: (m.pieces ?? []).map((p) => `${p.name}:${p.kind}`).join(),
      edited: !document.getElementById('show-edited').disabled && document.getElementById('show-edited').getAttribute('aria-pressed') === 'true',
      planes: mp.cut.planesState().cuts.length,
    };
  });
  const cut = await after();
  check(cut.shown === 'finished' && cut.groups === '0,1' && cut.pieces === 'Piece 1:piece,Piece 2:piece' && cut.edited && cut.planes === 0,
    `the cut model is the edited model, lit as Edited, each piece a part of it: ${JSON.stringify(cut)}`);
  await goRight(page, 'history');
  await page.waitForTimeout(200);
  const hist = await page.evaluate(() => {
    const li = document.querySelector('#history li.current');
    return {
      current: li && `${li.querySelector('.history-icon .ic')?.dataset.ic}:${li.querySelector('.history-label').textContent}`, tip: li?.querySelector('.history-step').title,
      listed: window.modelPainter.modelSteps,
      scene: [...document.querySelectorAll('#clean-parts li[data-piece]')].map((li) => li.querySelector('.part-label').textContent),
    };
  });
  check(/^cut:(Made watertight, c|C)ut into 2 pieces$/.test(hist.current) && /^Cut into 2 pieces, 1 plane, pegs\./.test(hist.tip) && hist.listed.length === 1 && /^Cut into 2 pieces, 1 plane, pegs$/.test(hist.listed[0]),
    `History lists the cut as a step, with its icon: ${JSON.stringify(hist)}`);
  check(JSON.stringify(hist.scene) === '["Piece 1","Piece 2"]', `Scene lists the pieces as parts: ${JSON.stringify(hist.scene)}`);
  shot && await page.screenshot({ path: join(shot, 'cut-step.png') });
  // Original | Edited: the box as opened, and the cut model again
  await page.click('#show-original');
  await page.mouse.move(10, 10);
  const orig = await page.evaluate(() => {
    const mp = window.modelPainter, o = mp.opened;
    return { comparing: mp.comparing, original: !!o?.shown, uncut: !!o && o.triangles < mp.loaded.model.mesh.triangles.length / 3 };
  });
  await page.click('#show-edited');
  const ed = await page.evaluate(() => ({ comparing: window.modelPainter.comparing, shown: window.modelPainter.shown }));
  check(orig.comparing && orig.original && orig.uncut && !ed.comparing && ed.shown === 'finished', `Original shows the box uncut to compare, Edited the cut one: ${JSON.stringify({ orig, ed })}`);
  // painted: the cut model and its pieces with it
  await goTab(page, 'paint');
  if (await page.locator('#palette .swatch:nth-child(2) .swatch-pick').count()) await page.click('#palette .swatch:nth-child(2) .swatch-pick');
  await page.click('#fill-all');
  const painted = await page.evaluate(() => {
    const mp = window.modelPainter, f = mp.paint.faceMaterial;
    const c = f[0];
    return { all: Array.from(f).every((v) => v === c), c, pieces: mp.cut.pieces.map((p) => Array.from(p.model.paint.colour).every((v) => v === c)) };
  });
  check(painted.all && painted.pieces.length === 2 && painted.pieces.every(Boolean), `the cut model is painted, its pieces with it: ${JSON.stringify(painted)}`);
  await goTab(page, 'relief');
  check(await page.isHidden('#relief-need'), 'Remesh takes the cut model as it is');
  // Print Review measures the cut model's walls
  await goTab(page, 'print');
  await page.click('#check-walls');
  await page.waitForSelector('#walls-result');
  check(/wall/i.test(await page.textContent('#walls-result')), `Print Review checks the cut model's walls: ${await page.textContent('#walls-result')}`);
  await page.click('#check-clear');
  // a repair on the cut model keeps its pieces
  await goTab(page, 'repair');
  await page.fill('#finish-flatten-mm', '0.5');
  await page.dispatchEvent('#finish-flatten-mm', 'change');
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.click('#repair-flatten-run');
  await page.waitForFunction(() => /^Bottom cut flat|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const repaired = await after();
  check(/^Bottom cut flat/.test(await say()) && repaired.groups === '0,1' && repaired.pieces === 'Piece 1:piece,Piece 2:piece', `a repair on the cut model keeps its pieces: ${await say()} ${JSON.stringify(repaired)}`);
  await page.click('#undo');
  check((await after()).pieces === 'Piece 1:piece,Piece 2:piece' && (await page.evaluate(() => window.modelPainter.modelSteps.length)) === 1, 'and Undo takes the repair back');
  // Each piece under Export saves them one by one
  await goRight(page, 'export');
  await page.click('#export-what button[data-what="pieces"]');
  const [stls] = await Promise.all([page.waitForEvent('download'), page.click('#export-stl')]);
  check(/pieces/.test(stls.suggestedFilename()), `Each piece saves the pieces: ${stls.suggestedFilename()}`);
  await page.click('#export-what button[data-what="model"]');
  // Undo and Redo: the paint taken back, then the cut with its plane, and made again
  await page.click('#undo');
  check((await after()).pieces === 'Piece 1:piece,Piece 2:piece', 'Undo takes the paint back first');
  await page.click('#undo');
  const undone = await after();
  check(undone.shown === 'original' && !undone.pieces && undone.planes === 1 && !(await page.evaluate(() => !!window.modelPainter.other)), `Undo takes the cut back (and the watertight model made for it), its plane back: ${JSON.stringify(undone)}`);
  await page.click('#redo');
  check((await after()).pieces === 'Piece 1:piece,Piece 2:piece' && (await after()).planes === 0, `Redo cuts it again: ${JSON.stringify(await after())}`);
  // a project keeps the cut model, its pieces and the step
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#project-file')]);
  const file = join(out, 'cut-box.mpaint');
  await dl.saveAs(file);
  await open(['cut-box2.stl']);
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.setInputFiles('#model-file', file);
  await page.waitForFunction(() => /as it was saved|couldn't|:/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goRight(page, 'history');
  const back = await after();
  await page.waitForTimeout(200);
  const backList = await page.evaluate(() => window.modelPainter.modelSteps);
  const backRow = await page.$eval('#history li:last-child', (li) => `${li.querySelector('.history-icon .ic')?.dataset.ic}:${li.querySelector('.history-label').textContent}`);
  check(/is open as it was saved, cut into its pieces/.test(await say()) && back.pieces === 'Piece 1:piece,Piece 2:piece' && back.shown === 'finished'
    && (await page.$$eval('#clean-parts li[data-piece]', (l) => l.length)) === 2 && /^cut:(Made watertight, c|C)ut into 2 pieces$/.test(backRow) && backList.length === 1,
    `the project opens cut into its pieces, the step in History: ${await say()} ${JSON.stringify(back)} ${backList} ${backRow}`);
  await goRight(page, 'export');
  // the recipe cuts a fresh box the same way
  await open(['cut-box2.stl']);
  await page.click('#recipes');
  await page.waitForSelector('#recipes-dialog .recipe');
  await page.locator('#recipes-dialog .recipe').filter({ hasText: 'Cut in half' }).first().locator('.recipe-apply').click();
  await page.waitForFunction(() => /steps? done|couldn't be applied/.test(document.getElementById('recipe-info').textContent), null, { timeout: 180000 });
  const replayed = await after();
  check(/2 steps done/.test(await page.textContent('#recipe-info')) && replayed.pieces === 'Piece 1:piece,Piece 2:piece', `the recipe cuts another box the same way: ${await page.textContent('#recipe-info')} ${JSON.stringify(replayed)}`);
  const spans = await page.evaluate(() => {
    const m = window.modelPainter.loaded.model, P = m.mesh.positions, T = m.mesh.triangles;
    const z = [[Infinity, -Infinity], [Infinity, -Infinity]];
    for (let f = 0; f < m.faceGroup.length; f++) for (let k = 0; k < 3; k++) { const v = P[T[f * 3 + k] * 3 + 2], s = z[m.faceGroup[f]]; s[0] = Math.min(s[0], v); s[1] = Math.max(s[1], v); }
    return z.sort((a, b) => a[0] - b[0]).map((s) => s.map((v) => Math.round(v * 10) / 10));
  });
  // the lower piece reaches the cut at 20 mm (a peg 6 mm past it), the upper one from it (a hole 6 mm into it)
  check(spans[0][0] === 0 && spans[0][1] >= 20 && spans[0][1] <= 26.5 && spans[1][1] === 40 && spans[1][0] >= 13.5 && spans[1][0] <= 20, `at the same height: ${JSON.stringify(spans)}`);
}

