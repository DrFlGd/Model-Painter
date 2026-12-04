// Remesh, Displace: Show on the model, in the built app (called from
// smoke.mjs, after smoke-remesh.mjs wrote the plate of two materials, Left
// and Right, each with a height map of its own). The switch with its eye at
// the top of Displace and Maps or Relief beside it; Maps drawing each
// material's map on its part as the file looks, the model hidden under it;
// Relief drawing the heights (light out, dark in, mid grey still) with the
// scale they reach; Strength, a material's own strength, its map taken away
// (hatched) and Heights from followed as they change; a material's eye
// showing its map alone; and the view turning itself off when Displace is
// shut, the workspace left or a preview made, which it then agrees with.

import { join } from 'node:path';

const goTab = async (page, t) => {
  await page.click(`#tabs button[data-tab="${t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
};

export async function smokeDisplaceView({ page, check, open, out }) {
  await open(['plate-two.glb']);
  await goTab(page, 'relief');
  const st = () => page.evaluate(() => window.modelPainter.displaceView.state());
  const ready = () => page.waitForFunction(() => { const s = window.modelPainter.displaceView.state(); return s.ready && !s.reading; }, null, { timeout: 60000 });
  const drawn = async () => (await st()).materials.map((m) => m.drawn).join(',');
  const until = (want) => page.waitForFunction((w) => { const s = window.modelPainter.displaceView.state(); return s.ready && s.materials.map((m) => m.drawn).join(',') === w; }, want, { timeout: 60000 }).catch(() => {});
  const setNumber = async (id, v) => { await page.fill(id, String(v)); await page.dispatchEvent(id, 'change'); };
  // a texel of the picture drawn on material `i` (its red), at (x, y) of its width and height
  const texel = (i, x, y) => page.evaluate(([i, x, y]) => {
    const o = window.modelPainter.stage.extras.getObjectByName('displace-view');
    const img = o?.material[i]?.map?.image;
    if (!img) return null;
    return img.data[(Math.floor(y * img.height) * img.width + Math.floor(x * img.width)) * 4];
  }, [i, x, y]);
  // the model shown as it looks: in its textures, or its paint (Paint shows the paint)
  const modelShown = () => page.evaluate(() => { const mp = window.modelPainter; return mp.loaded.textured.object.visible || !!mp.paint?.object.visible; });
  const shot = () => page.locator('#stage > canvas').first().screenshot();

  // the view's notes name each material as the screen does ("Right"), not by a number ("material 2")
  const names = await page.evaluate(() => window.modelPainter.displaceView.wanted()?.settings.materialNames ?? null);
  check(JSON.stringify(names) === '["Left","Right"]', `Show on the model is told the materials' names, for its notes: ${JSON.stringify(names)}`);

  // the switch, with its eye, first in Displace, Maps and Relief beside it, an eye on each material's row
  const place = await page.evaluate(() => {
    const block = document.getElementById('displace-view'), fold = block.closest('details');
    const first = [...fold.children].find((c) => c.tagName !== 'SUMMARY');
    const b = document.getElementById('displace-view-on');
    return {
      fold: fold.dataset.fold, first: first === block, button: b.textContent.trim(), eye: !!b.querySelector('svg[data-ic="eye"]'), enabled: !b.disabled, pressed: b.getAttribute('aria-pressed'),
      views: [...document.querySelectorAll('#displace-view-mode button')].map((x) => x.textContent.trim()).join(', '),
      eyes: document.querySelectorAll('#relief-d-materials .relief-mat .displace-eye').length,
      fits: document.getElementById('panel').scrollWidth <= document.getElementById('panel').clientWidth,
    };
  });
  check(place.fold === 'remesh-displace' && place.first && place.button === 'Show on the model' && place.eye && place.enabled && place.pressed === 'false' && place.views === 'Maps, Relief' && place.eyes === 2 && place.fits,
    `Displace starts with a Show on the model switch (an eye), Maps and Relief beside it, and an eye on each material: ${JSON.stringify(place)}`);

  // Maps: each material's map on its part, as the file looks; the model hidden under it
  const before = await shot();
  await page.click('#displace-view-on');
  await page.click('#displace-view-mode button[data-view="maps"]');
  await ready();
  let s = await st();
  const left = { centre: await texel(0, 0.5, 0.5), corner: await texel(0, 0.05, 0.05) };
  check(s.on && s.mode === 'maps' && (await drawn()) === 'map:height,map:height' && s.hidden && !(await modelShown()) && left.centre === 255 && Math.abs(left.corner - 128) <= 1,
    `Maps draws Left's and Right's height maps on them as the files look (Left's disc white on mid grey: ${JSON.stringify(left)}), the model hidden under them: ${JSON.stringify(s)}`);
  check(!before.equals(await shot()), 'and the view changes');
  await page.screenshot({ path: join(out, 'displace-view-maps.png') });

  // Relief: the heights Displace works out, light out, dark in, mid grey still, with the scale
  await page.click('#displace-view-mode button[data-view="relief"]');
  await until('relief,relief');
  s = await st();
  const grey = { centre: await texel(0, 0.5, 0.5), corner: await texel(0, 0.05, 0.05) };
  const legend = { shown: await page.isVisible('#displace-view-legend'), out: await page.textContent('#displace-view-out'), info: await page.textContent('#displace-view-info') };
  check((await drawn()) === 'relief,relief' && Math.abs(s.most - 1) < 0.01 && grey.centre === 255 && Math.abs(grey.corner - 128) <= 1 && legend.shown && legend.out === '1.0 mm out' && /Light is pushed out, dark is pushed in, mid grey does not move/.test(legend.info),
    `Relief draws the heights: Left's disc light (out by 1 mm, its depth 2 × half), the rest mid grey: ${JSON.stringify({ most: s.most, grey, legend })}`);
  await page.screenshot({ path: join(out, 'displace-view-relief.png') });

  // it follows Strength and each material's strength
  await setNumber('#relief-d-strength', 2);
  await page.waitForFunction(() => Math.abs(window.modelPainter.displaceView.state().most - 2) < 0.01, null, { timeout: 30000 }).catch(() => {});
  await setNumber('#relief-d-mat-strength-1', 0.5);
  await page.waitForTimeout(400);
  await ready();
  const right = await texel(1, 0.5, 0.5);
  s = await st();
  check(Math.abs(s.most - 2) < 0.01 && Math.abs(right - 191) <= 2, `Strength 2 doubles it, and Right's own 0.5 halves Right's (its dot ${right} of 255, mid grey 128): most ${s.most}`);
  await setNumber('#relief-d-mat-strength-1', 0);
  await until('relief,flat');
  check((await drawn()) === 'relief,flat', `a material's strength of 0 leaves it mid grey: ${await drawn()}`);
  await setNumber('#relief-d-mat-strength-1', 1);
  await setNumber('#relief-d-strength', 1);
  // a map taken away: hatched, and said
  await page.selectOption('#relief-d-map-1-height', 'none');
  await until('relief,hatched');
  check((await drawn()) === 'relief,hatched' && /Hatched: no map/.test(await page.textContent('#displace-view-info')), `Right with no map is hatched, and the words say so: ${await drawn()} / ${await page.textContent('#displace-view-info')}`);
  await page.screenshot({ path: join(out, 'displace-view-hatched.png') });
  await page.selectOption('#relief-d-map-1-height', 'own');
  // Heights from: normal maps only, of which neither has one
  await page.selectOption('#relief-d-source', 'normal');
  await until('hatched,hatched');
  check((await drawn()) === 'hatched,hatched' && /No material has a map/.test(await page.textContent('#displace-view-info')), `Heights from Normal maps: neither has one, both hatched: ${await page.textContent('#displace-view-info')}`);
  await page.selectOption('#relief-d-source', 'auto');
  await until('relief,relief');

  // a material's eye: its map alone, again to show them all
  await page.click('#relief-d-materials .relief-mat[data-material="1"] .displace-eye');
  await until('dim,relief');
  s = await st();
  check(s.solo === 1 && (await drawn()) === 'dim,relief' && (await page.getAttribute('#relief-d-materials .relief-mat[data-material="1"] .displace-eye', 'aria-pressed')) === 'true' && /^Only Right\./.test(s.info),
    `Right's eye shows Right's alone: ${JSON.stringify({ solo: s.solo, drawn: await drawn(), info: s.info })}`);
  await page.screenshot({ path: join(out, 'displace-view-alone.png') });
  await page.click('#relief-d-materials .relief-mat[data-material="1"] .displace-eye');
  await until('relief,relief');
  check((await st()).solo === null, 'and again shows every material');
  // off: the model back as it was
  await page.click('#displace-view-on');
  s = await st();
  check(!s.on && !s.hidden && (await modelShown()) && !(await page.evaluate(() => !!window.modelPainter.stage.extras.getObjectByName('displace-view'))), 'the switch again puts the model back as it looks');
  // an eye with the view off turns it on for that material
  await page.click('#relief-d-materials .relief-mat[data-material="0"] .displace-eye');
  await until('relief,dim');
  check((await st()).on && (await st()).solo === 0, 'a material\'s eye with the view off turns it on, that material alone');

  // it turns itself off when Displace is left for another tool, the workspace left, or a preview made
  await page.click('#rail-map .rail-btn[data-section="remesh-refine"]');
  await page.waitForTimeout(100);
  check(!(await st()).on && (await modelShown()), 'another tool on the rail (Refine) turns it off');
  await page.click('#rail-map .rail-btn[data-section="remesh-displace"]');
  await page.click('#displace-view-on');
  await ready();
  await goTab(page, 'paint');
  const away = await page.evaluate(() => ({ on: window.modelPainter.displaceView.state().on, hidden: window.modelPainter.displaceView.state().hidden, drawn: !!window.modelPainter.stage.extras.getObjectByName('displace-view') }));
  check(!away.on && !away.hidden && !away.drawn && (await modelShown()), `leaving Remesh turns it off: ${JSON.stringify(away)}`);
  await goTab(page, 'relief');
  await page.fill('#relief-d-vertices', '20');
  await page.dispatchEvent('#relief-d-vertices', 'change');
  await page.click('#displace-view-on');
  await ready();
  const viewMost = (await st()).most;
  await page.click('#relief-displace-run');
  check(!(await st()).on, 'Preview displace turns it off');
  await page.waitForFunction(() => document.getElementById('apply-bar')?.dataset.state === 'preview' || /failed|stopped/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const text = await page.textContent('#apply-bar-text');
  const moved = Number(/up to ([\d.]+) mm/.exec(text)?.[1] ?? NaN);
  check(Math.abs(moved - viewMost) / viewMost < 0.15, `and the preview moves as far as Relief said: up to ${moved} mm, Relief's scale ${viewMost.toFixed(2)} mm (${text})`);
  check(await page.isDisabled('#displace-view-on'), 'while a preview is up the switch waits');
  await page.click('#apply-bar-cancel');
  check(!(await page.isDisabled('#displace-view-on')), 'and comes back once it is discarded');
  await page.fill('#relief-d-vertices', '300');
  await page.dispatchEvent('#relief-d-vertices', 'change');
}
