// Run each tool through Preview/Apply or Paint, with the same shared face mask.
export async function smokeSelectionTools({ page, check, open, goTab }) {
  const selectFirst = () => page.evaluate(() => {
    const tool = window.modelPainter.selectTool;
    tool.mask.fill(0);
    tool.mask[0] = 1;
    tool.render();
  });
  const colours = () => page.evaluate(() => {
    const p = window.modelPainter.paint;
    return Array.from(window.modelPainter.loaded.model.faceMaterial, (_, f) => [p?.faceMaterial[f] ?? 0, p?.codes.get(f) ?? '']);
  });
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await selectFirst();
  await goTab(page, 'textures');
  const before = await colours();
  check(await page.textContent('#paint-textures') === 'Paint selection from textures', 'Texture names the selection');
  await page.click('#paint-textures');
  await page.waitForFunction(() => /Selection painted/.test(document.getElementById('paint-result').textContent));
  const painted = await colours();
  check(JSON.stringify(painted[0]) !== JSON.stringify(before[0]) && JSON.stringify(painted.slice(1)) === JSON.stringify(before.slice(1)), 'only the selected triangle took texture paint');
  await page.click('#undo');
  check(JSON.stringify(await colours()) === JSON.stringify(before), 'Undo restores the paint before painting the selection');
  await page.click('#redo');
  check(JSON.stringify(await colours()) === JSON.stringify(painted), 'Redo restores the texture paint on the selection');

  for (const tool of ['Displace', 'Bump']) {
    await open(tool === 'Displace' ? ['plate-height.glb'] : ['cube.obj', 'cube.mtl', 'quarters.png']);
    if (tool === 'Bump') {
      await goTab(page, 'finish');
      await page.click('#finish-run');
      await page.waitForFunction(() => window.modelPainter.shown === 'finished');
    }
    const count = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
    const original = await count();
    await selectFirst();
    await goTab(page, 'relief');
    const id = tool === 'Bump' ? '#relief-texture-run' : '#relief-displace-run';
    check(await page.textContent(id) === tool + ' selection', tool + ' names the selection');
    await page.fill(tool === 'Bump' ? '#relief-vertices' : '#relief-d-vertices', '10');
    if (tool === 'Displace') {
      await page.click('#displace-view-on');
      await page.waitForFunction(() => window.modelPainter.displaceView.state().ready);
      const visible = await page.evaluate(() => {
        const view = window.modelPainter.displaceView;
        const index = view.object.geometry.index.array;
        let count = 0;
        for (let i = 0; i < index.length; i += 3) if (index[i] !== index[i+1]) count++;
        return count;
      });
      check(visible === 1, 'the map covers exactly the selected triangle');
      await page.click('#displace-view-on');
    }
    await page.click(id);
    await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview');
    await page.click('#apply-bar-apply');
    const applied = await count();
    check(applied > original, tool + ' applied its selected preview');
    await page.click('#undo');
    check(await count() === original, 'Undo restores the mesh before ' + tool);
    await page.click('#redo');
    check(await count() === applied, 'Redo restores the mesh after ' + tool);
  }
}

export async function smokeSelectedTopology({ page, check, open, goTab }) {
  await open(['plate-height.glb']);
  await goTab(page, 'relief');
  const count = () => page.evaluate(() => window.modelPainter.loaded.model.faceGroup.length);
  const outside = () => page.evaluate(() => {
    const { mesh } = window.modelPainter.loaded.model;
    return Array.from(mesh.triangles.subarray(0, 3), (v) => Array.from(mesh.positions.subarray(3*v,3*v+3)));
  });
  const original = await outside();
  for (const tool of ['Refine', 'Simplify']) {
    await page.evaluate(() => {
      const select = window.modelPainter.selectTool;
      select.mask.fill(1);
      select.mask[0] = 0;
      select.render();
    });
    const before = await count();
    const id = tool === 'Refine' ? '#relief-refine-run' : '#relief-simplify-run';
    check(await page.textContent(id) === tool + ' selection', tool + ' names the selection');
    await page.fill(tool === 'Refine' ? '#relief-d-vertices' : '#relief-simplify-to', tool === 'Refine' ? '10' : '1');
    await page.click(id);
    await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview');
    await page.click('#apply-bar-apply');
    const after = await count();
    check(tool === 'Refine' ? after > 1001 : after < before && after <= 1001, tool + ' changes the selected triangle count');
    check(JSON.stringify(await outside()) === JSON.stringify(original), tool + ' preserves the neighbouring triangle');
    await page.click('#undo');
    check(await count() === before, 'Undo restores the mesh before ' + tool);
    await page.click('#redo');
    check(await count() === after, 'Redo restores the mesh after ' + tool);
  }
  const saved = await count();
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => window.modelPainter.openProject(Uint8Array.from(b), 'topology.mpaint'), bytes);
  await page.waitForFunction(() => /as it was saved/.test(document.getElementById('status').textContent));
  check(await count() === saved && JSON.stringify(await outside()) === JSON.stringify(original), 'reopening keeps the changed triangle count and the original neighbour');
}
