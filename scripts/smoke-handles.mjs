// Handles on the parts in Scene, in the built app (called from smoke.mjs): the robot of smoke-parts.mjs, its head
// selected. Move, Turn and Size waiting for a selection (and saying why); the head moved by the numbers under the view,
// by dragging an arrow in the view (on Paint, where the brush must not paint too), turned and sized by the numbers and
// by the keys R and S, dropped to the bed; each a step on History with the head's box where it should be and the body's
// where it was; a step taken away on History and with Undo; the handles whole under Section; Escape putting them down;
// a part left out offering none; a project reopened with the moves; and, once the edited model exists, refusing.

import { partsFixtures } from './smoke-parts.mjs';

const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
}
const HEAD = 5, BODY = 2;
const near = (a, b, eps = 0.05) => a.every((x, i) => Math.abs(x - b[i]) <= eps);

/** The box of a part as the view shows it (mm), [min…, max…]. */
const box = (page, g) => page.evaluate((g) => {
  const m = window.modelPainter.loaded.model, P = m.mesh.positions, T = m.mesh.triangles;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let f = 0; f < m.faceGroup.length; f++) if (m.faceGroup[f] === g) for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) { const v = P[T[f * 3 + k] * 3 + d]; lo[d] = Math.min(lo[d], v); hi[d] = Math.max(hi[d], v); }
  return [...lo, ...hi];
}, g);
const size = (b) => [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
const mid = (b) => [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
// the steps on History whose repairs are on the model now (each has its ×)
const steps = async (page) => (await page.waitForTimeout(200), page.$$eval('#history li.removable .history-label', (ls) => ls.map((l) => l.textContent)));
const waitSteps = (page, n) => page.waitForFunction((n) => document.querySelectorAll('#history li.removable').length === n, n, { timeout: 30000 });

/** Where on the page an axis handle of the handles is (scanning out from their middle along it), or null. */
const handleAt = (page, axis) => page.evaluate((axis) => {
  const h = window.modelPainter.handles, st = window.modelPainter.stage, c = h.controls;
  const r = st.renderer.domElement.getBoundingClientRect();
  const d = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[axis];
  const at = (t) => { const p = h.pivot.position.clone(); p.x += d[0] * t; p.y += d[1] * t; p.z += d[2] * t; return p.project(st.camera); };
  for (let t = 2; t < 400; t += 0.5) {
    const v = at(t);
    c.pointerHover({ x: v.x, y: v.y, button: 0 });
    if (c.axis === axis) {
      const w = at(t + 10);
      const px = (q) => [r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height];
      const [x, y] = px(v), [x2, y2] = px(w);
      const l = Math.hypot(x2 - x, y2 - y) || 1;
      c.pointerHover(null);
      c.axis = null;
      return { x, y, dx: (x2 - x) / l, dy: (y2 - y) / l };
    }
  }
  return null;
}, axis);

export async function smokeHandles({ page, check, open, out, shot = null }) {
  partsFixtures(out);
  const info = await open(['robot.glb']);
  check(/robot/.test(info), `the robot opens for the handles: ${info}`);
  await goTab(page, 'model');
  await goRight(page, 'history');
  const row = (g) => `#clean-parts li[data-part="${g}"]`;
  const mode = () => page.evaluate(() => window.modelPainter.handles.mode);

  // ---------- nothing selected: they wait, and say why ----------
  const waiting = await page.evaluate(() => ['move', 'turn', 'size', 'drop'].map((m) => { const b = document.getElementById(`scene-part-${m}`); return `${b.disabled}:${b.title}`; }));
  check(waiting.every((w) => /^true:.*select a part first/.test(w)), `Move, Turn, Size and Drop wait for a part, saying why: ${waiting.join(' | ')}`);
  await page.keyboard.press('w');
  check((await mode()) === null && /Select a part in Scene first/.test(await page.textContent('#status')), 'W with nothing selected says to select a part');

  // ---------- Move by the numbers ----------
  await page.click(`${row(HEAD)} .part-name`);
  const head0 = await box(page, HEAD), body0 = await box(page, BODY);
  await page.click('#scene-part-move');
  const up = await page.evaluate(() => {
    const h = window.modelPainter.handles;
    return { mode: h.mode, attached: h.controls.object === h.pivot, pressed: document.getElementById('scene-part-move').getAttribute('aria-pressed'), bar: !document.getElementById('handles-bar').classList.contains('hidden'),
      name: document.getElementById('handles-name').textContent, unit: document.getElementById('handles-unit').textContent, at: h.pivot.position.toArray(), noSection: h.controls.getHelper().userData.noSection };
  });
  check(up.mode === 'move' && up.attached && up.pressed === 'true' && up.bar && up.name === 'Move by' && up.unit === 'mm' && near(up.at, mid(head0), 0.01) && up.noSection,
    `Move puts arrows on the head's middle, the numbers under the view: ${JSON.stringify(up)}`);
  check(/Drag an arrow/.test(await page.textContent('#view-hint')) && /Esc: put the handles down/.test(await page.textContent('#view-hint')), `the status bar says what the handles do: ${await page.textContent('#view-hint')}`);
  if (shot) await shot('handles-move');
  await page.fill('#handles-x', '10');
  await page.fill('#handles-y', '-5');
  if (shot) await shot('handles-numbers', { bar: true });
  await page.press('#handles-y', 'Enter');
  await waitSteps(page, 1);
  let head = await box(page, HEAD), body = await box(page, BODY);
  check((await steps(page))[0] === 'Part moved: Head, X 10, Y -5 mm' && near(head, head0.map((v, i) => v + [10, -5, 0][i % 3])) && near(body, body0, 1e-3)
    && (await page.inputValue('#handles-x')) === '0' && (await mode()) === 'move' && near(await page.evaluate(() => window.modelPainter.handles.pivot.position.toArray()), mid(head), 0.01),
  `Enter moves the head 10 mm along X and 5 back along Y, one step; the body stays; the handles follow: ${(await steps(page)).join(' | ')} ${JSON.stringify(head)}`);
  if (shot) await shot('handles-moved');

  // ---------- Move by dragging an arrow, on Paint: the brush paints nothing ----------
  await goTab(page, 'paint');
  await page.$eval('#views button[data-view="iso"]', (b) => b.click());
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => { const p = window.modelPainter.paint; return p ? Array.from(p.faceMaterial).join() : 'none'; });
  const at = await handleAt(page, 'X');
  check(!!at, `the X arrow is found in the view: ${JSON.stringify(at)}`);
  if (at) {
    const head1 = await box(page, HEAD);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(at.x + at.dx * i * 10, at.y + at.dy * i * 10);
    const ghost = await page.evaluate(() => { const h = window.modelPainter.handles; return { visible: h.ghost.visible, moved: h.ghost.matrix.elements[12] }; });
    if (shot) await shot('handles-dragging', { once: true });
    await page.mouse.up();
    await waitSteps(page, 2);
    head = await box(page, HEAD); body = await box(page, BODY);
    const d = head.map((v, i) => v - head1[i]);
    const after = await page.evaluate(() => { const p = window.modelPainter.paint; return p ? Array.from(p.faceMaterial).join() : 'none'; });
    check(ghost.visible && ghost.moved > 1 && d[0] > 1 && Math.abs(d[0] - d[3]) < 1e-3 && Math.abs(d[1]) < 1e-3 && Math.abs(d[2]) < 1e-3 && near(body, body0, 1e-3) && /^Part moved: Head, [\d.]+ mm along X$/.test((await steps(page))[1]),
      `dragging the X arrow shows a copy following it, then moves the head along X only (${d[0].toFixed(2)} mm), the body still: ${(await steps(page))[1]}; ghost ${JSON.stringify(ghost)}`);
    check(before === after && (await page.evaluate(() => window.modelPainter.stage.controls.enabled)), `the brush painted nothing, and the view's own controls are back (${before === 'none' ? 'no paint' : 'paint unchanged'})`);
  }
  // the head painted colour 3, for the paint to follow it below
  await page.evaluate(() => {
    const mp = window.modelPainter, p = mp.paint, G = mp.loaded.model.faceGroup;
    const f = Array.from(G).indexOf(5);
    p.snapshot();
    p.bucket(f, [1 / 3, 1 / 3, 1 / 3], 2, { mode: 'part' });
  });
  const painted = () => page.evaluate(() => { const mp = window.modelPainter, G = mp.loaded.model.faceGroup, M = mp.paint.faceMaterial; let head = 0, other = 0; for (let f = 0; f < G.length; f++) { if (G[f] === 5 && M[f] === 2) head++; if (G[f] !== 5 && M[f] === 2) other++; } return { head, other }; });
  const paint0 = await painted();
  await goTab(page, 'model');
  await goRight(page, 'history');

  // ---------- Turn and Size by the keys and the numbers ----------
  await page.keyboard.press('r');
  check((await mode()) === 'turn' && (await page.textContent('#handles-name')) === 'Turn by' && (await page.textContent('#handles-unit')) === '°', 'R turns the handles to rings');
  if (shot) await shot('handles-turn');
  const head2 = await box(page, HEAD);
  await page.fill('#handles-z', '90');
  await page.press('#handles-z', 'Enter');
  await waitSteps(page, 3);
  await page.evaluate(() => document.activeElement?.blur());
  head = await box(page, HEAD);
  check((await steps(page))[2] === 'Part turned: Head, 90° round Z' && near(size(head), [size(head2)[1], size(head2)[0], size(head2)[2]]) && near(mid(head), mid(head2)) && near(await box(page, BODY), body0, 1e-3),
    `90 round Z turns the head about its middle (its width and depth swapped): ${JSON.stringify(size(head2))} to ${JSON.stringify(size(head))}`);
  const paint1 = await painted();
  check(paint0.head === 192 && paint0.other === 0 && paint1.head === 192 && paint1.other === 0, `the head's paint stays on its faces when it turns: ${JSON.stringify([paint0, paint1])}`);
  await page.keyboard.press('s');
  check((await mode()) === 'size' && (await page.textContent('#handles-unit')) === '%' && await page.isVisible('#handles-same'), 'S turns them to sizing, Same on every axis offered');
  if (shot) await shot('handles-size');
  await page.fill('#handles-x', '150');
  await page.dispatchEvent('#handles-x', 'input');
  check((await page.inputValue('#handles-y')) === '150' && (await page.inputValue('#handles-z')) === '150', 'one number sizes every way while Same on every axis is on');
  await page.click('#handles-apply');
  await waitSteps(page, 4);
  const head3 = await box(page, HEAD);
  check((await steps(page))[3] === 'Part sized: Head, to 150%' && near(size(head3), size(head).map((v) => v * 1.5)) && near(mid(head3), mid(head)),
    `Apply sizes it to 150% about its middle: ${JSON.stringify(size(head3))}`);

  // ---------- Drop to the bed, and taking steps away ----------
  await page.click('#scene-part-drop');
  await waitSteps(page, 5);
  head = await box(page, HEAD);
  check((await steps(page))[4] === 'Part dropped to the bed: Head' && Math.abs(head[2]) < 1e-3 && near(size(head), size(head3)) && near(await box(page, BODY), body0, 1e-3),
    `Drop to the bed puts the head's lowest point on the bed: ${JSON.stringify(head)}`);
  await page.locator('#history li.removable .history-x').nth(4).click();
  await waitSteps(page, 4);
  check(near(await box(page, HEAD), head3, 1e-3), 'taken away on History, the head is where it was before the drop');
  await page.keyboard.press('Control+z');
  await waitSteps(page, 5);
  check(Math.abs((await box(page, HEAD))[2]) < 1e-3, 'Undo brings the drop back (taking it away was a step too)');
  await page.keyboard.press('Control+z');
  await waitSteps(page, 4);

  // ---------- under Section: the handles whole; Escape puts them down ----------
  await page.click('#aid-section');
  check(await page.evaluate(() => { const h = window.modelPainter.handles.controls.getHelper(); let cut = false; h.traverse((o) => { const m = o.material; for (const x of Array.isArray(m) ? m : m ? [m] : []) if (x.clippingPlanes?.length) cut = true; }); return !cut; }), 'with Section on, the handles are not cut');
  await page.click('#aid-section');
  await page.keyboard.press('Escape');
  check((await mode()) === null && await page.isHidden('#handles-bar') && (await page.getAttribute('#scene-part-size', 'aria-pressed')) === 'false' && !(await page.evaluate(() => window.modelPainter.handles.controls.object)), 'Escape puts the handles down');
  // Measure and the handles take turns
  await page.keyboard.press('w');
  await page.keyboard.press('m');
  check((await mode()) === null && await page.evaluate(() => window.modelPainter.measurer.active), 'Measure puts the handles down');
  await page.keyboard.press('w');
  check((await mode()) === 'move' && !(await page.evaluate(() => window.modelPainter.measurer.active)), 'and W puts Measure down');
  await page.keyboard.press('Escape');

  // ---------- a part left out offers no handles ----------
  await page.click(`${row(HEAD)} .part-name`);
  await page.click('#scene-part-leave');
  await page.waitForFunction(() => document.querySelector('#clean-parts li[data-part="5"]')?.classList.contains('off'), null, { timeout: 30000 });
  await page.click(`${row(HEAD)} .part-name`);
  check(await page.isDisabled('#scene-part-move') && /left out/.test(await page.getAttribute('#scene-part-move', 'title')), `a part left out: Move waits, saying why: ${await page.getAttribute('#scene-part-move', 'title')}`);
  await page.click('#scene-part-leave');
  await page.waitForFunction(() => !document.querySelector('#clean-parts li[data-part="5"]')?.classList.contains('off'), null, { timeout: 30000 });

  // ---------- a project keeps the moves ----------
  const keep = { head: await box(page, HEAD), body: await box(page, BODY), steps: await steps(page) };
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'robot.mpaint'); }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goTab(page, 'model');
  await goRight(page, 'history');
  check(JSON.stringify(await steps(page)) === JSON.stringify(keep.steps) && near(await box(page, HEAD), keep.head, 1e-3) && near(await box(page, BODY), keep.body, 1e-3),
    `a project reopened has the moves, the parts where they were: ${(await steps(page)).join(' | ')}`);
  // and taking the first move away there: the head elsewhere (the turn and size after it are about where its middle was), its size kept, the body still
  const was = await box(page, HEAD);
  await page.locator('#history li.removable .history-x').nth(0).click();
  await waitSteps(page, 3);
  const now = await box(page, HEAD);
  check(!near(now, was) && near(size(now), size(was), 1e-3) && near(await box(page, BODY), keep.body, 1e-3), `reopened, the first move taken away: the head moved back, its size kept, the body still: ${JSON.stringify(now)}`);

  // ---------- once the edited model exists, they refuse ----------
  await page.click('#tabs button[data-tab="repair"]');
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
  await page.click('#finish-run');
  await page.waitForFunction(() => window.modelPainter.shown === 'finished' || /couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goRight(page, 'history');
  await page.click(`${row(HEAD)} .part-name`);
  check((await page.getAttribute('#scene-part-move', 'aria-disabled')) === 'true' && /Start from original/.test(await page.getAttribute('#scene-part-move', 'title')), 'with the edited model shown, Move says to start from the original');
  await page.click('#scene-part-move', { force: true });
  check((await mode()) === null && /Start from original/.test(await page.textContent('#elements-note')), 'and pressed, it refuses with the note');
  await page.focus('#clean-parts');
  await page.keyboard.press('Escape');
}
