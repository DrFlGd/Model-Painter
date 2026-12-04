// History as one list, and Original | Edited (history-view.ts, main.ts), in the built app (called from smoke.mjs). A
// rigged column is opened: Edited waits; posed, Edited lights up and Original shows the column as opened, standing
// upright, in place of the work. Opened again and painted with a stroke, Edited lights up too. Then a mixed sequence
// (a brush stroke, a bone turned on Pose, Resize, a repair on Repair, a fill) is listed in the order it was done, each
// with its tool's icon; Ctrl+Z undoes it step by step from the last, whatever each was, and Ctrl+Y does it again; a
// click on an earlier step goes back to it, and on the last forward again; the repair's × takes it away on its own (a
// step of its own, undone by Ctrl+Z). Last, the project saved and opened again lists its steps, Edited lit, Original
// still the column as opened, and the repair's × still there.

const RIG = 'rigged.glb';

export async function smokeHistory({ page, check, open }) {
  const goTab = async (t) => {
    await page.click(`#tabs button[data-tab="${t}"]`);
    await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
  };
  const blur = () => page.evaluate(() => { document.activeElement?.blur?.(); });
  const rows = () => page.$$eval('#history li', (ls) => ls.map((l) => `${l.querySelector('.history-icon .ic')?.dataset.ic}:${l.querySelector('.history-label')?.textContent}${l.classList.contains('current') ? '*' : ''}${l.classList.contains('undone') ? '~' : ''}`));
  const settle = () => page.waitForTimeout(250);
  /** the work as it is: its paint, the spine's turn, its size, its repairs */
  const state = () => page.evaluate(() => {
    const mp = window.modelPainter, p = mp.paint, s = mp.sources.host.session()?.state ?? mp.loaded.source?.state;
    return {
      paint: p && p.faceMaterial.some((m) => m !== 0) ? Array.from(p.faceMaterial).join('') : 'none',
      spine: s?.pose.bones.Spine?.[0] ?? 0,
      scale: +mp.loaded.scale.toFixed(6),
      steps: s?.clean.steps.length ?? 0,
    };
  });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const bar = () => page.evaluate(() => ({
    edited: !document.getElementById('show-edited').disabled, editedOn: document.getElementById('show-edited').getAttribute('aria-pressed') === 'true',
    originalOn: document.getElementById('show-original').getAttribute('aria-pressed') === 'true',
  }));
  const turnSpine = async (deg) => {
    await goTab('pose');
    await page.click('#pose-bones li[data-bone="1"]');
    await page.evaluate((d) => { const r = document.getElementById('pose-x'); r.value = String(d); r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); }, deg);
    await page.waitForFunction((d) => window.modelPainter.sources.host.session()?.state.pose.bones.Spine?.[0] === d, deg, { timeout: 20000 });
    await settle();
  };
  const canvasMid = async () => { const b = await page.locator('#stage > canvas').first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const stroke = async (colour) => {
    await goTab('paint');
    await page.click('#paint-tools button[data-tool="brush"]');
    await blur();
    await page.keyboard.press(String(colour));
    const [x, y] = await canvasMid();
    await page.mouse.move(x - 20, y - 30);
    await page.mouse.down();
    for (let i = 0; i < 12; i++) await page.mouse.move(x - 20 + i * 4, y - 30 + i * 5);
    await page.mouse.up();
    await settle();
  };
  const fill = async (colour) => {
    await goTab('paint');
    await page.click('#paint-tools button[data-tool="bucket"]');
    await page.check('#fill-modes input[value="part"]');
    await blur();
    await page.keyboard.press(String(colour));
    const [x, y] = await canvasMid();
    await page.mouse.click(x, y + 10);
    await settle();
  };

  // ---------- a pose lights Edited, and Original shows the model as opened ----------
  let info = await open([RIG]);
  check(/84 triangles/.test(info ?? ''), `the rigged column opens: ${info}`);
  await page.click('#history-tab-button');
  await settle();
  let b = await bar();
  check(!b.edited && b.originalOn && same(await rows(), ['opened:Opened*']), `opened: Edited waits, History lists Opened only: ${JSON.stringify(b)} ${(await rows()).join(' | ')}`);
  await turnSpine(90);
  b = await bar();
  check(b.edited && b.editedOn && !b.originalOn, `after a pose Edited is lit and shown: ${JSON.stringify(b)}`);
  await page.click('#show-original');
  await settle();
  let seen = await page.evaluate(() => ({ comparing: window.modelPainter.comparing, opened: window.modelPainter.opened, work: window.modelPainter.loaded.textured.object.visible || !!window.modelPainter.paint?.object.visible }));
  check(seen.comparing && seen.opened?.shown && !seen.work && seen.opened.size[2] > 99 && seen.opened.size[1] < 21 && (await bar()).originalOn,
    `Original shows the column as opened, standing upright, in place of the posed one: ${JSON.stringify(seen)}`);
  await page.click('#show-edited');
  seen = await page.evaluate(() => ({ comparing: window.modelPainter.comparing, opened: window.modelPainter.opened, work: window.modelPainter.loaded.textured.object.visible || !!window.modelPainter.paint?.object.visible }));
  check(!seen.comparing && !seen.opened?.shown && seen.work, `Edited shows the posed column again: ${JSON.stringify(seen)}`);

  // ---------- a paint stroke lights Edited ----------
  info = await open([RIG]);
  b = await bar();
  check(!b.edited, 'opened again, Edited waits');
  const s0 = await state();
  await stroke(3);
  const s1 = await state();
  b = await bar();
  check(s1.paint !== 'none' && b.edited && b.editedOn, `after a paint stroke Edited is lit: ${JSON.stringify(b)}`);
  await page.click('#show-original');
  await settle();
  seen = await page.evaluate(() => ({ comparing: window.modelPainter.comparing, opened: window.modelPainter.opened, paint: !!window.modelPainter.paint?.object.visible }));
  check(seen.comparing && seen.opened?.shown && !seen.paint && seen.opened.triangles === 84, `Original shows the column as opened, without the paint: ${JSON.stringify(seen)}`);
  await page.click('#show-edited');

  // ---------- a mixed sequence: brush (done), pose, resize, repair, fill ----------
  await turnSpine(90);
  const s2 = await state();
  await goTab('model');
  await page.fill('#size-height', '50');
  await page.dispatchEvent('#size-height', 'change');
  await page.keyboard.press('Escape');
  await settle();
  const s3 = await state();
  await goTab('repair');
  await page.click('#clean-fix');
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.clean.steps.length === 1, null, { timeout: 20000 });
  await settle();
  const s4 = await state();
  await fill(2);
  const s5 = await state();
  const states = [s0, s1, s2, s3, s4, s5];
  check(s2.spine === 90 && s3.scale !== s2.scale && s4.steps === 1 && s5.paint !== s4.paint, `each step changed the work: ${JSON.stringify(states.map((s) => [s.spine, s.scale, s.steps, s.paint.length]))}`);
  await page.click('#history-tab-button');
  await settle();
  const listed = await rows();
  check(listed.length === 6 && listed[0] === 'opened:Opened' && /^brush:Brush · colour 3$/.test(listed[1]) && listed[2] === 'pose:Turned Spine' && /^resize:Resized to 50 mm tall$/.test(listed[3])
    && listed[4] === 'normals:Flipped faces turned the right way' && /^wholePart:Fill part · colour 2\*$/.test(listed[5]),
  `History lists every step in the order done, each with its tool's icon: ${listed.join(' | ')}`);
  check((await page.locator('#history li').nth(4).locator('.history-x').count()) === 1 && (await page.locator('#history li .history-x').count()) === 1, 'the repair has a × to take it away');

  // Ctrl+Z undoes the last thing done, whatever it was, step by step; Ctrl+Y does them again in order
  await blur();
  let order = true;
  const trail = [];
  for (let k = 4; k >= 0; k--) {
    await page.keyboard.press('Control+z');
    await settle();
    const now = await state();
    trail.push(`${now.spine}/${now.scale}/${now.steps}/${now.paint === 'none' ? '-' : now.paint === s1.paint ? 'P1' : now.paint === s5.paint ? 'P5' : '?'}`);
    if (!same(now, states[k])) order = false;
  }
  check(order, `Ctrl+Z undoes fill, repair, resize, pose and the stroke, in that order: ${trail.join(' → ')}`);
  b = await bar();
  check(!b.edited && (await rows())[0] === 'opened:Opened*' && (await rows()).slice(1).every((r) => r.endsWith('~')) && await page.isDisabled('#undo'),
    `all undone: Edited waits again, Opened is current and the steps are listed undone: ${(await rows()).join(' | ')}`);
  order = true;
  for (let k = 1; k <= 5; k++) {
    await page.keyboard.press('Control+y');
    await settle();
    if (!same(await state(), states[k])) order = false;
  }
  check(order && (await bar()).edited && (await rows())[5].endsWith('*'), `Ctrl+Y does them again in order: ${(await rows()).join(' | ')}`);

  // a click on an earlier step goes back to it; on the last, forward again
  await page.locator('#history li').nth(2).locator('.history-step').click();
  await settle();
  check(same(await state(), s2) && (await rows())[2].endsWith('*') && (await rows())[3].endsWith('~'), `a click on the pose goes back to just after it: ${(await rows()).join(' | ')}`);
  await page.locator('#history li').nth(5).locator('.history-step').click();
  await settle();
  check(same(await state(), s5), 'a click on the last step goes forward to it');

  // the repair's × takes it away on its own, as a step of its own
  await page.locator('#history li').nth(4).locator('.history-x').click();
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.clean.steps.length === 0, null, { timeout: 20000 });
  await settle();
  const away = await state(), afterX = await rows();
  check(away.steps === 0 && away.spine === 90 && away.scale === s5.scale && away.paint === s5.paint && afterX.length === 7 && /^close:Taken away: Flipped faces/.test(afterX[6]) && !(await page.locator('#history li').nth(4).locator('.history-x').count()),
    `the × takes the repair away, the pose, size and paint kept: ${afterX.join(' | ')}`);
  await blur();
  await page.keyboard.press('Control+z');
  await settle();
  check(same(await state(), s5), 'Ctrl+Z puts the repair back');

  // ---------- a project keeps its History ----------
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'history.mpaint'); }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await page.click('#history-tab-button');
  await settle();
  const reopened = await rows();
  check(same(await state(), s5) && reopened.length === 6 && reopened[0] === 'opened:Opened' && reopened[2] === 'pose:Turned Spine' && reopened[4] === 'normals:Flipped faces turned the right way' && /^wholePart:Fill part · colour 2\*$/.test(reopened[5]),
    `a project opened again lists its steps: ${reopened.join(' | ')}`);
  b = await bar();
  check(b.edited && b.editedOn && (await page.locator('#history li').nth(4).locator('.history-x').count()) === 1, `Edited is lit, and the repair still has its ×: ${JSON.stringify(b)}`);
  await page.click('#show-original');
  await settle();
  seen = await page.evaluate(() => ({ comparing: window.modelPainter.comparing, opened: window.modelPainter.opened, work: window.modelPainter.loaded.textured.object.visible || !!window.modelPainter.paint?.object.visible }));
  check(seen.comparing && seen.opened?.shown && !seen.work && seen.opened.size[2] > 3 * seen.opened.size[1], `Original is still the column as opened, upright: ${JSON.stringify(seen)}`);
  await page.click('#show-edited');
  await blur();
  await page.keyboard.press('Control+z');
  check(same(await state(), s5) && await page.isDisabled('#undo'), 'Undo starts from the project as opened: the steps before are listed, not undone');
  await stroke(4);
  await page.keyboard.press('Control+z');
  await settle();
  check(same(await state(), s5), 'and what is done after it is undone as ever');
}
