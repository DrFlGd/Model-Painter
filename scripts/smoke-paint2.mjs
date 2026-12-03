// Painting both sides at once and side by side, in the built app (called from smoke.mjs), on the textured 40 mm cube
// smoke.mjs writes (the quarters texture on every side) and the untextured body in a coat: the Symmetry control with the
// tools it applies to (hidden for Text and Image), a brush stroke mirrored across X colouring both halves of the front
// as one undo step, the plane drawn and the marker in the status bar, a fill with symmetry starting on both sides, and
// one side only with it off; then Side by side under the view (offered only with textures and paint), the textures
// left of the divider and the paint right of it (read off the canvas), the divider dragged, moved by the keys and
// double-clicked back to the middle, painting with it on, and stepping aside while the view can't be split.

const goTab = async (page, t) => {
  await page.click(`#tabs button[data-tab="${t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
};
const lookFrom = (page, view) => page.$eval(`#views button[data-view="${view}"]`, (b) => b.click());

export async function smokePaint2({ page, check, open }) {
  const info = await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  check(/12 triangles/.test(info), `the textured cube opens: ${info}`);
  await goTab(page, 'paint');
  await lookFrom(page, 'front');
  await page.waitForTimeout(200);
  const box = await page.locator('#stage > canvas').first().boundingBox();
  const mid = [box.x + box.width / 2, box.y + box.height / 2];
  const statusText = () => page.textContent('#status');
  const hint = () => page.textContent('#view-hint');
  const state = () => page.evaluate(() => { const p = window.modelPainter.paint; return JSON.stringify([Array.from(p.faceMaterial), [...p.codes.entries()].sort((a, b) => a[0] - b[0])]); });
  // the painted area (not colour 1) left and right of the cube's middle, from the paint baked into triangles
  const halves = () => page.evaluate(() => {
    const b = window.modelPainter.paint.baked(), P = b.mesh.positions, T = b.mesh.triangles;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
    const middle = (lo + hi) / 2, out = { left: 0, right: 0 };
    for (let i = 0; i < T.length / 3; i++) {
      if (b.faceMaterial[i] === 0) continue;
      const p = [0, 1, 2].map((k) => [P[T[i * 3 + k] * 3], P[T[i * 3 + k] * 3 + 1], P[T[i * 3 + k] * 3 + 2]]);
      const u = p[1].map((x, d) => x - p[0][d]), v = p[2].map((x, d) => x - p[0][d]);
      const a = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      if ((p[0][0] + p[1][0] + p[2][0]) / 3 < middle) out.left += a; else out.right += a;
    }
    return { left: Math.round(out.left * 10) / 10, right: Math.round(out.right * 10) / 10 };
  });
  const undo = async () => { await page.keyboard.press('Control+z'); await page.waitForTimeout(150); };
  const stroke = async (x0, x1, y) => {
    await page.mouse.move(x0, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 8, y);
    await page.mouse.up();
    await page.waitForTimeout(300);
  };
  const shown = (sel) => page.isVisible(sel);
  const start = await state();

  // ---------- the Symmetry control: shown for the tools it applies to, off at the start ----------
  await page.click('#paint-tools button[data-tool="brush"]');
  check(await shown('#symmetry-control') && (await page.getAttribute('#sym-off', 'aria-pressed')) === 'true' && !(await shown('#sym-plane-x')), 'the brush shows the Symmetry control, Off');
  await page.click('#paint-tools button[data-tool="text"]');
  const forText = await shown('#symmetry-control');
  await page.click('#paint-tools button[data-tool="image"]');
  const forImage = await shown('#symmetry-control');
  await page.click('#paint-tools button[data-tool="bucket"]');
  const forFill = await shown('#symmetry-control');
  await page.click('#paint-tools-rare button[data-tool="corners"]');
  const forCorners = await shown('#symmetry-control');
  check(!forText && !forImage && forFill && forCorners, `hidden for Text and Image (mirrored text is wrong), shown for Fill and Corners: ${JSON.stringify({ forText, forImage, forFill, forCorners })}`);

  // ---------- off: the brush paints one side ----------
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('4');
  await stroke(mid[0] - 70, mid[0] - 40, mid[1]);
  const one = await halves();
  check(one.left > 20 && one.right === 0, `with symmetry off a stroke on the left paints the left only: ${JSON.stringify(one)}`);
  await undo();
  check((await state()) === start, 'one undo takes it off');

  // ---------- across X: both sides, one undo step, the plane and the marker ----------
  await page.click('#sym-x');
  const marker = await page.textContent('#symmetry-marker').catch(() => '');
  const plane = await page.evaluate(() => { const out = []; window.modelPainter.stage.extras.traverse((o) => { if (o.name === 'symmetry-plane' || o.name === 'symmetry-edge') out.push(o.name); }); return out.join(','); });
  check((await page.getAttribute('#sym-x', 'aria-pressed')) === 'true' && marker === 'Symmetry: X' && /Symmetry: X/.test(await hint()) && plane === 'symmetry-plane,symmetry-edge' && await shown('#sym-plane-x'),
    `X pressed: the marker on the status bar (${marker}), the plane drawn (${plane}), its offset shown`);
  await stroke(mid[0] - 70, mid[0] - 40, mid[1]);
  const both = await halves();
  check(Math.abs(both.left - one.left) < one.left * 0.1 && Math.abs(both.right - both.left) < both.left * 0.1, `a stroke on the left colours the right too, the same: ${JSON.stringify(both)} (one side ${one.left})`);
  await undo();
  check((await state()) === start, 'one undo takes both sides off');
  // the plane moved off the middle: the mirrored stroke moves with it (−10 mm: the mirror image 20 mm further left)
  await page.fill('#sym-offset-x', '-10');
  await page.dispatchEvent('#sym-offset-x', 'change');
  await stroke(mid[0] - 70, mid[0] - 40, mid[1]);
  const moved = await halves();
  check(moved.left > both.left * 1.5 && moved.right < both.right * 0.6, `the plane moved 10 mm left: the mirrored stroke lands left of where it did: ${JSON.stringify(moved)}`);
  await undo();
  await page.fill('#sym-offset-x', '0');
  await page.dispatchEvent('#sym-offset-x', 'change');

  // ---------- a fill with symmetry: from the click and its mirror image ----------
  await stroke(mid[0] - 70, mid[0] - 50, mid[1] - 20); // two spots of colour 4, mirrored
  const spots = await page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => Math.round(a)));
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="colour"]');
  await page.keyboard.press('2');
  await page.mouse.click(mid[0] - 60, mid[1] - 20);
  await page.waitForTimeout(200);
  const filled = await page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => Math.round(a)));
  check(/in 2 places/.test(await statusText()) && filled[3] === 0 && Math.abs(filled[1] - spots[3]) <= 2, `the fill takes both spots, one clicked and its mirror: ${await statusText()} (colour 4 ${spots[3]} → colour 2 ${filled[1]} mm²)`);
  await undo();
  check(JSON.stringify(await page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => Math.round(a)))) === JSON.stringify(spots), 'one undo puts both back');
  await undo();
  // off again: one side only, the marker gone
  await page.click('#sym-off');
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('4');
  await stroke(mid[0] - 70, mid[0] - 40, mid[1]);
  const off = await halves();
  check(off.right === 0 && off.left > 20 && !/Symmetry/.test(await hint()), `Off: one side again, no marker: ${JSON.stringify(off)}`);
  await undo();

  // ---------- side by side: offered with textures and paint ----------
  const sbs = '#aid-side-by-side';
  check(await page.isDisabled(sbs) && /nothing is painted/.test(await page.getAttribute(sbs, 'title')), `with nothing painted it is not offered, and says why: ${await page.getAttribute(sbs, 'title')}`);
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.keyboard.press('3');
  await page.check('#fill-modes input[value="part"]');
  await page.mouse.click(...mid);
  await page.waitForTimeout(300);
  check(!(await page.isDisabled(sbs)), 'painted, it is offered');
  // a pixel of the canvas (CSS px from the view's left and top), drawn now
  const pixel = (fx, fy) => page.evaluate(([fx, fy]) => {
    const st = window.modelPainter.stage, gl = st.renderer.getContext(), k = st.renderer.getPixelRatio();
    st.drawNow();
    const px = new Uint8Array(4);
    gl.readPixels(Math.round(fx * st.width * k), Math.round((1 - fy) * st.height * k), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return Array.from(px.slice(0, 3));
  }, [fx, fy]);
  const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 6);
  const L = [0.42, 0.5], R = [0.58, 0.5];
  await page.click('#look button[data-look="original"]');
  const texL = await pixel(...L), texR = await pixel(...R);
  await page.click('#look button[data-look="painted"]');
  const paintL = await pixel(...L), paintR = await pixel(...R);
  await page.click(sbs);
  await page.waitForTimeout(200);
  const splitL = await pixel(...L), splitR = await pixel(...R);
  check(!same(texL, paintL) && same(splitL, texL) && same(splitR, paintR), `side by side: the texture left of the divider ${JSON.stringify(splitL)} (textured ${JSON.stringify(texL)}), the paint right of it ${JSON.stringify(splitR)} (painted ${JSON.stringify(paintR)})`);
  const labels = { left: await page.textContent('#split-label-left'), right: await page.textContent('#split-label-right') };
  check((await page.getAttribute(sbs, 'aria-pressed')) === 'true' && await shown('#split-handle') && labels.left === 'Textured' && labels.right === 'Painted' && await shown('#split-label-left') && (await page.getAttribute('#split-handle', 'aria-valuenow')) === '50',
    `the divider in the middle, labelled each side: ${JSON.stringify(labels)}`);
  check(await page.evaluate(() => [...document.querySelectorAll('#look button.active')].map((b) => b.dataset.look).join()) === 'original,painted', 'the bar under the view shows both looks on');
  // dragged: the paint reaches further left
  const handle = await page.locator('#split-handle').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(handle.x + handle.width / 2 - (box.width * 0.25 * i) / 5, handle.y + handle.height / 2);
  await page.mouse.up();
  const dragged = await page.evaluate(() => window.modelPainter.sideBySide.position);
  const afterDrag = await pixel(...L);
  check(Math.abs(dragged - 0.25) < 0.02 && same(afterDrag, paintL), `dragged to a quarter (${dragged.toFixed(3)}): the paint shows where the texture did ${JSON.stringify(afterDrag)}`);
  await page.focus('#split-handle');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  const keyed = await page.evaluate(() => window.modelPainter.sideBySide.position);
  await page.keyboard.press('Shift+ArrowLeft');
  const shifted = await page.evaluate(() => window.modelPainter.sideBySide.position);
  check(Math.abs(keyed - (dragged + 0.1)) < 1e-6 && Math.abs(shifted - (keyed - 0.1)) < 1e-6 && (await page.getAttribute('#split-handle', 'aria-valuenow')) === String(Math.round(shifted * 100)), `the arrow keys move it: ${dragged.toFixed(3)} → ${keyed.toFixed(3)} → ${shifted.toFixed(3)} (Shift: further)`);
  await page.dblclick('#split-handle');
  check((await page.evaluate(() => window.modelPainter.sideBySide.position)) === 0.5, 'a double-click puts it back in the middle');
  // painting with it on: on either side of the divider, it is one model
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('2');
  const before = await state();
  await stroke(mid[0] - box.width * 0.12, mid[0] - box.width * 0.08, mid[1] + 30);
  const leftPainted = await state();
  await stroke(mid[0] + box.width * 0.08, mid[0] + box.width * 0.12, mid[1] + 30);
  const rightPainted = await state();
  check(leftPainted !== before && rightPainted !== leftPainted && await page.evaluate(() => window.modelPainter.sideBySide.active), 'painting with it on works on both sides of the divider');
  // the View menu has it, ticked
  await page.click('#menu-view-button');
  const item = '#menu-view [data-press="aid-side-by-side"]';
  check((await page.getAttribute(item, 'aria-checked')) === 'true', 'View, Side by side is ticked');
  await page.click(item);
  check((await page.getAttribute(sbs, 'aria-pressed')) === 'false' && !(await shown('#split')), 'and turns it off');
  await page.click(sbs);
  // a view that can't be split (cut pieces shown hide the model): it steps aside, and comes back
  await page.evaluate(() => { window.modelPainter.stage.content.visible = false; window.modelPainter.stage.render(); });
  await page.waitForTimeout(150);
  const aside = { split: await shown('#split'), drawn: await page.evaluate(() => !!window.modelPainter.stage.split), title: await page.getAttribute(sbs, 'title') };
  await page.evaluate(() => { window.modelPainter.stage.content.visible = true; window.modelPainter.stage.render(); });
  await page.waitForTimeout(150);
  check(!aside.split && !aside.drawn && /steps aside while the cut pieces show/.test(aside.title) && await shown('#split'), `it steps aside while cut pieces show, and comes back: ${JSON.stringify(aside)}`);
  // one look chosen: that look alone
  await page.click('#look button[data-look="painted"]');
  check((await page.getAttribute(sbs, 'aria-pressed')) === 'false' && !(await shown('#split')), 'pressing a look shows that look alone');
  await page.click(sbs);

  // ---------- a model without textures: not offered ----------
  await open(['coat.obj']);
  await goTab(page, 'paint');
  await page.click('#fill-all');
  await page.waitForTimeout(200);
  check(await page.isDisabled(sbs) && (await page.getAttribute(sbs, 'aria-pressed')) === 'false' && /no textures/.test(await page.getAttribute(sbs, 'title')) && !(await page.evaluate(() => !!window.modelPainter.stage.split)),
    `without textures it is not offered (and went off): ${await page.getAttribute(sbs, 'title')}`);
}
