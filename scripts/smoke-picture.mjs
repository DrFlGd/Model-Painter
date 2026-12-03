// Picture colour in the built app (called from smoke.mjs): painting from a
// photo of the model rendered from the model itself, so the result can be
// checked: the textured cube painted from its texture, a picture taken of it
// from the view, its paint taken off, then the picture added as a photo,
// lined up (it is the view, so Fit to the view is exact) and projected in
// the model's own colours; what the camera saw has to come back as it was,
// in one undo step. Then the camera solved from matched points lands where
// the view was, the colours suggested from the photo paint too, and Generate
// a picture explains itself with no generator set up and makes a picture with
// a local generator (answered by the test, no network) to project.

import { join } from 'node:path';
import { writeFileSync, readFileSync } from 'node:fs';

// the tabs down the left, by the names they had: Clean and Finish are parts of Repair now; Textures is the Texture
// tab's Basic part ('textures-advanced' its Advanced part); every fold opened, so the checks reach what is in them
const TAB_OF = { clean: 'repair', finish: 'repair', 'textures-advanced': 'textures' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  if (t === 'textures' || t === 'textures-advanced') await page.click(`#tex-subtabs button[data-sub="${t === 'textures' ? 'basic' : 'advanced'}"]`);
  await openFolds(page);
}
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });

export async function smokePicture({ page, check, open, out }) {
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await goTab(page, 'textures');
  await page.evaluate(() => { document.getElementById('paint-result').textContent = ''; });
  await page.click('#paint-textures');
  await page.waitForFunction(() => /Painted in|failed/.test(document.getElementById('paint-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });

  // a view from the front right, above, and a picture of the paint from it (the plate left out)
  const W = await page.evaluate(() => {
    const st = window.modelPainter.stage;
    st.camera.position.set(75, -115, 85);
    st.controls.target.set(0, 0, 20);
    st.controls.update();
    return { w: st.width, h: st.height };
  });
  await page.waitForTimeout(100);
  const shot = await page.evaluate(() => {
    const mp = window.modelPainter, st = mp.stage;
    st.setPlateVisible(false);
    st.beforeDraw?.();
    st.renderer.render(st.scene, st.camera);
    const url = st.renderer.domElement.toDataURL('image/png');
    st.setPlateVisible(true);
    st.render();
    return url;
  });
  const photoPath = join(out, 'cube-photo.png');
  writeFileSync(photoPath, Buffer.from(shot.split(',')[1], 'base64'));
  check(readFileSync(photoPath).length > 2000, `a picture of the painted cube from the view (${W.w} × ${W.h})`);

  // what the camera sees of the paint: each triangle facing it, sampled at points over it
  const sampleSeen = () => page.evaluate(() => {
    const mp = window.modelPainter, p = mp.paint, st = mp.stage;
    const N = p.faceNormals, P = p.mesh.positions, T = p.mesh.triangles, c = st.camera.position;
    const W = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6], [0.45, 0.45, 0.1], [0.1, 0.45, 0.45], [0.45, 0.1, 0.45]];
    const out = [];
    for (let f = 0; f < p.count; f++) {
      const m = [0, 1, 2].map((d) => (P[T[f * 3] * 3 + d] + P[T[f * 3 + 1] * 3 + d] + P[T[f * 3 + 2] * 3 + d]) / 3);
      const to = [c.x - m[0], c.y - m[1], c.z - m[2]], l = Math.hypot(...to);
      if ((N[f * 3] * to[0] + N[f * 3 + 1] * to[1] + N[f * 3 + 2] * to[2]) / l < 0.3) continue;
      out.push(...W.map((w) => p.colourAt(f, w)));
    }
    return out;
  });
  const before = await sampleSeen();
  const palette = await page.evaluate(() => window.modelPainter.palette.length);
  // the paint taken off
  await page.evaluate(() => { const p = window.modelPainter.paint; p.snapshot('clear'); p.restore(new Uint8Array(p.count), new Map(), true); });

  // Paint from a photo (on the Texture tab's Advanced part): the picture added, lined up as it is (it is the view), in the model's own colours
  await goTab(page, 'textures-advanced');
  await page.click('#photo-paint');
  check(await page.isVisible('#photo-panel'), 'Paint from a photo opens its panel over the view');
  await page.setInputFiles('#photo-file', photoPath);
  await page.waitForSelector('#photo-list .photo-item.active');
  check(await page.isVisible('.photo-layer canvas'), 'the photo lies over the view');
  await page.click('#photo-keep-lineup');
  check(/Lined up with the view/.test(await page.textContent('#photo-list')), 'Use this line-up lines it up');
  await page.check('input[name="photo-palette"][value="current"]');
  await page.click('#photo-paint-go');
  await page.waitForFunction(() => /Painted from|failed/.test(document.getElementById('photo-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });
  const result = await page.textContent('#photo-result');
  const after = await sampleSeen();
  const agree = before.filter((c, i) => c === after[i]).length / Math.max(before.length, 1);
  const last = await page.evaluate(() => window.modelPainter.photoTool.last);
  check(/Painted from the photo/.test(result) && last.changed > 0 && last.palette.length === palette, `painted from the photo: ${result}`);
  check(before.length >= 4 * 7 && agree >= 0.85, `what the camera saw comes back as it was: ${(agree * 100).toFixed(0)}% of ${before.length} points`);
  // one undo step takes it off again
  await page.click('#undo');
  const undone = await page.evaluate(() => { const p = window.modelPainter.paint; return p.codes.size === 0 && p.faceMaterial.every((m) => m === 0); });
  check(undone, 'one undo takes the photo\'s paint off');
  await page.click('#redo');

  // the camera solved from matched points (the cube's corners, where the view has them) lands where the view was
  const solved = await page.evaluate(() => {
    const mp = window.modelPainter, st = mp.stage, tool = mp.photoTool;
    const before = st.camera.position.toArray();
    const corners = [];
    for (const x of [-20, 20]) for (const y of [-20, 20]) for (const z of [0, 40]) corners.push([x, y, z]);
    const v = st.camera.position.clone();
    for (const c of corners) {
      v.set(c[0], c[1], c[2]).project(st.camera);
      tool.addPair([((v.x + 1) / 2) * st.width, ((1 - v.y) / 2) * st.height], c);
    }
    const ok = tool.solve();
    const p = tool.photos[0];
    return { ok, how: p.how, overlay: p.overlay, moved: Math.hypot(...st.camera.position.toArray().map((x, i) => x - before[i])) };
  });
  check(solved.ok && /Solved from 8 points, within 0\.\d px/.test(solved.how) && solved.moved < 1 && Math.abs(solved.overlay.scale - 1) < 0.01 && Math.abs(solved.overlay.angle) < 0.01,
    `the camera solved from 8 matched points is the view's: ${solved.how}, view moved ${solved.moved.toFixed(2)} mm, ${JSON.stringify(solved.overlay)}`);
  await page.click('#photo-mode-points');
  const pairs = await page.locator('#photo-pairs li').count();
  check(pairs === 8 && await page.isVisible('#photo-points') && (await page.locator('.photo-marker').count()) > 0, `Match points lists the 8 pairs and marks them on the model (${pairs})`);
  await page.screenshot({ path: join(out, 'photo-points.png') });
  // the colours suggested from the photo
  await page.check('input[name="photo-palette"][value="suggest"]');
  await page.fill('#photo-colours', '4');
  await page.dispatchEvent('#photo-colours', 'change');
  await page.evaluate(() => { document.getElementById('photo-result').textContent = ''; });
  await page.click('#photo-paint-go');
  await page.waitForFunction(() => /Painted from|failed/.test(document.getElementById('photo-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });
  const suggested = await page.evaluate(() => window.modelPainter.photoTool.last);
  check(/Painted from/.test(await page.textContent('#photo-result')) && suggested.palette.length >= palette && suggested.palette.length <= 16, `and in colours suggested from it: ${suggested.palette.join(' ')}`);
  await page.screenshot({ path: join(out, 'paint-from-photo.png') });

  // Generate a picture: with nothing set up it says how to set one up
  await page.evaluate(() => localStorage.removeItem('model-workshop-ai'));
  await page.click('#ai-generate');
  await page.waitForSelector('dialog#ai-generate');
  const note = await page.textContent('#ai-note');
  check(/No picture generator is set up yet/.test(note) && await page.isVisible('#ai-provider') && await page.isDisabled('#ai-go'), `Generate a texture explains how to add a generator: ${note}`);
  check(/browser's storage/.test(await page.textContent('#ai-settings')), 'and warns where a browser keeps the key');
  // a local generator (Automatic1111), answered here: the request it makes, and the picture back to project
  const asked = [];
  await page.route('http://127.0.0.1:7860/**', async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    asked.push({ url: req.url(), body: req.postDataJSON() });
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ images: [readFileSync(photoPath).toString('base64')] }) });
  });
  await page.selectOption('#ai-provider', 'automatic1111');
  await page.click('#ai-save');
  await page.fill('#ai-prompt', 'the cube in its colours');
  await page.selectOption('#ai-kind', 'front');
  await page.click('#ai-go');
  await page.waitForFunction(() => /Here it is|No picture/.test(document.getElementById('ai-status').textContent), null, { timeout: 30000 });
  const said = await page.textContent('#ai-status');
  check(/Here it is/.test(said) && await page.isVisible('#ai-picture') && asked.length === 1 && /front view/.test(asked[0].body.prompt) && asked[0].body.tiling === false,
    `a picture from a local generator: ${said} (${asked.length} request: ${asked[0]?.url})`);
  await page.click('#ai-project');
  await page.waitForFunction(() => document.querySelectorAll('#photo-list .photo-item').length === 2, null, { timeout: 15000 });
  check(true, 'and Project it as a photo adds it to the photos to line up');
  await page.unroute('http://127.0.0.1:7860/**');
  await page.evaluate(() => localStorage.removeItem('model-workshop-ai'));
  await page.click('#photo-panel header button');
  check(!(await page.isVisible('#photo-panel')), 'the photo panel closes');
}
