// The view's controls and the right panel's Scene tab, in the built app (called from smoke.mjs), on the body in a
// coat with a cape that smoke.mjs writes (3 parts, the cape an open sheet): the view cube (a face clicked looks from
// that side, the faces turned away hidden, the old Look from buttons still pressed by the View menu and the keys),
// Wireframe and Overhangs under the view, the parts listed in Scene with an eye that leaves one out and puts it back
// (refused, with the note, once the edited model exists), the Model section's numbers and badges (Not watertight yet,
// a button to Make watertight; the bed; the thin walls once checked; Watertight after Make watertight), the History
// timeline stepping back through the paint, and Export.

const TAB_OF = { clean: 'repair', finish: 'repair' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
}
const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);

export async function smokeScene({ page, check, open }) {
  const info = await open(['coat.obj']);
  check(/56 triangles/.test(info), `the body in a coat opens: ${info}`);
  await goTab(page, 'model');
  await goRight(page, 'history');

  // ---------- the view cube ----------
  const looking = () => page.evaluate(() => { const st = window.modelPainter.stage; const d = st.camera.position.clone().sub(st.controls.target).normalize(); return [d.x, d.y, d.z].map((v) => Math.round(v * 100) / 100); });
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.02);
  const faces = () => page.$$eval('#views .cube-face', (bs) => Object.fromEntries(bs.map((b) => [b.dataset.view, !b.classList.contains('away')])));
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(150);
  const iso = await faces();
  check(iso.front && iso.right && iso.top && !iso.back && !iso.left && !iso.bottom, `from the iso view the cube shows its front, right and top: ${JSON.stringify(iso)}`);
  // a real click on the face where it is drawn
  await page.click('#views .cube-face[data-view="right"]');
  await page.waitForTimeout(150);
  check(near(await looking(), [1, 0, 0]) && (await faces()).right && !(await faces()).front, `clicking the cube's Right face looks from the right: ${JSON.stringify(await looking())}, ${JSON.stringify(await faces())}`);
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(150);
  await page.click('#views .cube-face[data-view="top"]');
  await page.waitForTimeout(150);
  check(near(await looking(), [0, 0, 1]), `and its Top face from above: ${JSON.stringify(await looking())}`);
  // the faces turned away are still the buttons the View menu presses, and Bottom is new
  await page.$eval('#views button[data-view="bottom"]', (b) => b.click());
  await page.waitForTimeout(150);
  check(near(await looking(), [0, 0, -1]) && (await faces()).bottom, `Bottom, pressed as the View menu presses it, looks from below: ${JSON.stringify(await looking())}`);
  await page.$eval('#views button[data-view="back"]', (b) => b.click());
  await page.waitForTimeout(150);
  check(near(await looking(), [0, 1, 0]), `and Back from the back: ${JSON.stringify(await looking())}`);
  await page.keyboard.press('Control+Numpad7');
  await page.waitForTimeout(150);
  check(near(await looking(), [0, 0, -1]), 'Ctrl + numpad 7 looks from below');
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(150);
  check(await page.isVisible('#view-fit') && await page.isVisible('#view-move') && (await page.locator('#views [data-view]').count()) === 7, 'Fit and Move under the cube, with Iso');

  // ---------- Wireframe and Overhangs ----------
  const extras = () => page.evaluate(() => { const out = {}; window.modelPainter.stage.extras.traverse((o) => { if (o.name === 'wireframe') out.wire = o.geometry.index.count; if (o.name === 'print-check-overlay') out.heat = o.geometry.attributes.position.count / 3; }); return out; });
  check(await page.isVisible('#view-aids') && (await page.getAttribute('#aid-wireframe', 'aria-pressed')) === 'false', 'the display aids show under the view with a model');
  await page.click('#aid-wireframe');
  await page.waitForTimeout(150);
  check((await extras()).wire === 56 * 6 && (await page.getAttribute('#aid-wireframe', 'aria-pressed')) === 'true', `Wireframe draws every triangle's three edges: ${JSON.stringify(await extras())}`);
  await page.click('#look button[data-look="untextured"]');
  await page.waitForTimeout(100);
  check((await extras()).wire === 56 * 6, 'and stays over another way of showing it');
  await page.click('#look button[data-look="original"]');
  await page.click('#aid-overhangs');
  await page.waitForTimeout(150);
  const both = await extras();
  check(both.heat > 0 && both.wire === 56 * 6 && /Overhangs: .*lean out more than 45°/.test(await page.textContent('#status')), `Overhangs shades the faces leaning out, over the wireframe: ${JSON.stringify(both)}; ${await page.textContent('#status')}`);
  await page.click('#aid-wireframe');
  await page.click('#aid-overhangs');
  await page.waitForTimeout(150);
  check(JSON.stringify(await extras()) === '{}' && (await page.getAttribute('#aid-overhangs', 'aria-pressed')) === 'false', 'both off again: nothing drawn over the model');

  // ---------- Scene: the parts and their eyes ----------
  const tris = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  check((await page.locator('#clean-parts li').count()) === 3 && (await page.textContent('#scene-parts-count')) === '3' && (await page.locator('#clean-parts li .eye[aria-pressed="true"]').count()) === 3,
    `Scene lists the 3 parts, each with its eye open: ${await page.textContent('#clean-parts')}`);
  const cape = '#clean-parts li[data-part="2"]';
  check(/^Hide /.test(await page.getAttribute(`${cape} .eye`, 'aria-label')) && (await page.getAttribute(`${cape} .eye`, 'title')) === 'Hide this part in the view', `the eye says what it does: ${await page.getAttribute(`${cape} .eye`, 'title')}`);
  // the eye hides the part in the view only: the model keeps it
  await page.click(`${cape} .eye`);
  const hidden = await page.evaluate(() => ({ n: window.modelPainter.selectTool.hiddenCount(), stats: document.getElementById('select-stats').textContent }));
  check((await page.getAttribute(`${cape} .eye`, 'aria-pressed')) === 'false' && hidden.n === 32 && (await tris()) === 56 && /32 faces hidden/.test(hidden.stats),
    `its eye shut, the cape is hidden in the view and still in the model (${await tris()} triangles): ${JSON.stringify(hidden)}`);
  await page.click(`${cape} .eye`);
  check((await page.getAttribute(`${cape} .eye`, 'aria-pressed')) === 'true' && (await page.evaluate(() => window.modelPainter.selectTool.hiddenCount())) === 0, 'opened again, it shows');
  // Leave out on the bar over the list takes it out of the model, and puts it back
  await page.click(`${cape} .part-name`);
  await page.click('#scene-part-leave');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 24, null, { timeout: 30000 });
  check(await page.evaluate((s) => document.querySelector(s).classList.contains('off'), cape) && /left out/.test(await page.textContent(cape)) && (await page.getAttribute('#scene-part-leave', 'aria-label')) === 'Put back',
    `left out, the cape is out of the model (${await tris()} triangles) and still listed`);
  await page.click('#scene-part-leave');
  await page.waitForFunction(() => window.modelPainter.loaded.model.mesh.triangles.length / 3 === 56, null, { timeout: 30000 });
  check(!(await page.evaluate((s) => document.querySelector(s).classList.contains('off'), cape)), 'put back, it is in the model again');
  await page.keyboard.press('Escape');

  // ---------- Model: the numbers and the badges ----------
  const numbers = () => page.$$eval('#scene-numbers .scene-number', (ds) => Object.fromEntries(ds.map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])));
  const badges = () => page.$$eval('#scene-badges .badge', (bs) => bs.map((b) => `${b.dataset.badge}:${b.className.split(' ')[1]}:${b.textContent}:${b.tagName}`));
  await page.waitForTimeout(100);
  const n0 = await numbers();
  check(n0.Size === '30.0 × 50.0 × 32.0 mm' && n0.Triangles === '56' && n0.Parts === '3' && n0.Materials === '1', `Model gives its size, triangles, materials and parts: ${JSON.stringify(n0)}`);
  const b0 = await badges();
  check(b0[0] === 'watertight:warn:Not watertight yet:BUTTON' && /^bed:ok:Fits the printer's bed:SPAN$/.test(b0[1]) && b0.length === 2, `and badges: not watertight yet (a button), fits the bed: ${b0.join(' / ')}`);
  await page.click('#scene-badges [data-badge="watertight"]');
  await page.waitForTimeout(200);
  check(await page.isVisible('#tab-repair') && await page.isVisible('#finish-run') && (await page.evaluate(() => document.activeElement?.id)) === 'finish-run', 'Not watertight yet goes to Make watertight on Repair');
  // too big for the bed: a button to Cut
  await goTab(page, 'model');
  await page.fill('#size-height', '400');
  await page.dispatchEvent('#size-height', 'change');
  await page.waitForTimeout(150);
  const big = await badges();
  check(big.includes("bed:err:Too big for the bed:BUTTON"), `sized to 400 mm it is too big for the bed: ${big.join(' / ')}`);
  await page.click('#scene-badges [data-badge="bed"]');
  check(await page.isVisible('#tab-cut'), 'and the badge goes to Cut');
  await goTab(page, 'model');
  await page.fill('#size-height', '50');
  await page.dispatchEvent('#size-height', 'change');
  // the thin walls, once checked on Print Review
  await goTab(page, 'print');
  await page.click('#check-walls');
  await page.waitForFunction(() => document.getElementById('walls-result'), null, { timeout: 30000 });
  await page.waitForTimeout(150);
  const walls = (await badges()).find((b) => b.startsWith('walls:'));
  check(!!walls && /walls:(ok|warn):/.test(walls), `the thin-wall check gives a badge: ${walls} (${await page.textContent('#walls-result')})`);
  await goTab(page, 'model');
  await page.fill('#size-height', '51');
  await page.dispatchEvent('#size-height', 'change');
  await page.waitForTimeout(150);
  check(!(await badges()).some((b) => b.startsWith('walls:')), 'resized, the walls badge goes until checked again');
  // Make watertight
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => window.modelPainter.shown === 'finished' || /couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(200);
  const b1 = await badges(), n1 = await numbers();
  check(b1[0] === 'watertight:ok:Watertight:SPAN' && Number(n1.Triangles.replace(/,/g, '')) === await tris(), `after Make watertight: ${b1.join(' / ')}; ${JSON.stringify(n1)}`);

  // Leave out refuses on the edited model, and says why
  await goRight(page, 'history');
  const before = await tris();
  await page.click(`${cape} .part-name`);
  check((await page.getAttribute('#scene-part-leave', 'aria-disabled')) === 'true', 'with the edited model shown Leave out is not to be used');
  // (aria-disabled: Playwright waits for it to be enabled, so the click is forced, as a person's click goes through)
  await page.click('#scene-part-leave', { force: true });
  await page.waitForTimeout(200);
  check((await tris()) === before && !(await page.evaluate((s) => document.querySelector(s).classList.contains('off'), cape)) && /Start from original/.test(await page.textContent('#elements-note')) && await page.evaluate(() => document.getElementById('elements-note').classList.contains('refused')),
    `clicked, it refuses with the note: ${await page.textContent('#elements-note')}`);
  await page.keyboard.press('Escape');

  // ---------- History: one list of every step ----------
  const rows = () => page.$$eval('#history li', (ls) => ls.map((l) => `${l.querySelector('.history-icon .ic')?.dataset.ic}:${l.querySelector('.history-label').textContent}${l.classList.contains('current') ? '*' : ''}`));
  await page.waitForTimeout(200);
  const steps = await rows();
  check(steps.join(' → ') === 'opened:Opened → eyeOff:Left a part out → eye:Put a part back → resize:Resized to 400 mm tall → resize:Resized to 50 mm tall → resize:Resized to 51 mm tall → watertight:Made watertight*',
    `every step on one list in the order taken, each its icon, the current marked: ${steps.join(' → ')}`);
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="flat"]');
  const box = await page.locator('#stage > canvas').first().boundingBox();
  const mid = [box.x + box.width / 2, box.y + box.height / 2];
  await page.keyboard.press('2');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  await page.keyboard.press('3');
  await page.mouse.click(...mid);
  await page.waitForFunction((n) => document.querySelectorAll('#history li .history-icon').length === n + 2, steps.length, { timeout: 5000 }).catch(() => {});
  const icons = await page.$$eval('#history li .history-icon .ic', (is) => is.map((i) => i.dataset.ic));
  check(icons.length === steps.length + 2 && icons.at(-3) === 'watertight' && icons.at(-2) === 'fill' && icons.at(-1) === 'fill' && (await page.locator('#history li.current .history-label').textContent()) === 'Fill · colour 3',
    `the paint's steps follow, each its icon: ${icons.join(', ')}`);
  await page.locator('#history li .history-step').nth(steps.length).click();
  await page.waitForTimeout(200);
  check((await page.locator('#history li.undone').count()) === 1 && (await page.locator('#history li.current .history-label').textContent()) === 'Fill · colour 2', 'clicking a step on the list goes back to it');

  // ---------- Export ----------
  await page.click('#export-tab-button');
  check(await page.isVisible('#rtab-export') && await page.isHidden('#rtab-history') && (await page.getAttribute('#export-tab-button', 'aria-selected')) === 'true' && (await page.locator('#export-3mf > svg.ic').count()) === 1 && (await page.locator('#export-slicer > svg.ic').count()) === 1,
    'Export shows its buttons, each with its icon');
  await page.click('#right-collapse');
  check(await page.isHidden('#right-body'), 'the panel shuts');
  await page.click('#right-collapse');
  check(await page.isVisible('#export-3mf'), 'and opens on Export again');
  await page.click('#history-tab-button');
  check(await page.isVisible('#scene-parts') && await page.isVisible('#scene-model') && await page.isVisible('#scene-history'), 'Scene holds Scene, Model and History');
  await goRight(page, 'export');
}
