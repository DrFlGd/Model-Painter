// Variants in Scene, in the built app (called from smoke.mjs): the robot (smoke-parts.mjs) kept as a variant from
// the name box, a part left out and kept again, a click switching back (the triangles as the first had them, the
// row marked open, Undo starting again), a change since then asking what to do with it, two compared side by side
// (the split's names, the table's numbers and which is better, Wireframe and Overhangs on over both, End letting the
// built one go), Rename and Delete with its confirm, the File menu's items, and a project saved and opened again
// with both variants there, the one open marked, and switching still working.

import { inflateRawSync } from 'node:zlib';
import { partsFixtures } from './smoke-parts.mjs';

function unzip(buf) {
  const files = new Map();
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), off = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nl).toString();
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(start, start + packed);
    files.set(name, method === 8 ? inflateRawSync(data) : data);
    at += 46 + nl + xl + cl;
  }
  return files;
}

const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);
const FACES = { 'Base plate': 48, Legs: 48, Body: 108, 'Left arm': 48, 'Right arm': 48, Head: 192, Antenna: 12 };
const TOTAL = Object.values(FACES).reduce((a, b) => a + b, 0);

export async function smokeVariants({ page, check, open, out }) {
  partsFixtures(out);
  const info = await open(['robot.glb']);
  check(new RegExp(`${TOTAL.toLocaleString('en-US')} triangles`).test(info), `the robot opens for variants: ${info}`);
  await goRight(page, 'history');
  await page.evaluate(() => { const d = document.getElementById('scene-variants'); d.open = true; });
  const tris = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  const waitTris = (n) => page.waitForFunction((k) => window.modelPainter.loaded?.model.mesh.triangles.length / 3 === k, n, { timeout: 30000 });
  const state = () => page.evaluate(() => ({
    rows: [...document.querySelectorAll('#variants li')].map((l) => `${l.querySelector('.variant-name').firstChild.textContent}${l.querySelector('.variant-open').getAttribute('aria-current') === 'true' ? '*' : ''}${l.querySelector('.variant-tag.changed') ? '~' : ''}`),
    thumbs: [...document.querySelectorAll('#variants img.variant-thumb')].filter((i) => i.naturalWidth > 0).length,
    count: document.getElementById('variants-count').textContent,
    info: document.getElementById('variants-info').textContent,
  }));
  check(await page.isVisible('#variants-none') && !(await page.isDisabled('#variant-keep')) && await page.isDisabled('#variant-compare'), 'Variants: none kept yet, Keep on, Compare waiting for one');

  // ---------- keep, from the name box ----------
  await page.click('#variant-keep');
  await page.waitForSelector('#variant-name-dialog');
  check((await page.inputValue('#variant-name')) === 'As opened' && (await page.evaluate(() => document.activeElement?.id)) === 'variant-name', 'the name box opens with a name to start from, the focus in it');
  await page.fill('#variant-name', '   ');
  check(await page.isDisabled('#variant-name-ok'), 'an empty name can\'t be kept');
  await page.fill('#variant-name', 'Full detail');
  await page.click('#variant-name-ok');
  await page.waitForFunction(() => document.querySelectorAll('#variants li').length === 1, null, { timeout: 30000 });
  await page.waitForTimeout(300);
  let s = await state();
  check(s.rows.join() === 'Full detail*' && s.count === '1' && s.thumbs === 1 && /One variant, \d+ KB kept with the project/.test(s.info) && await page.isHidden('#variants-none'),
    `kept: the row marked open, with its picture and what it costs: ${JSON.stringify(s)}`);
  const meta = await page.textContent('#variants li .variant-meta');
  check(meta.includes(`${TOTAL} triangles`), `the row says its triangles and size: ${meta}`);

  // ---------- a change: the antenna left out, kept as a second ----------
  await page.click('#clean-parts li[data-part="6"] .part-name');
  await page.click('#scene-part-leave');
  await waitTris(TOTAL - FACES.Antenna);
  await page.waitForTimeout(100);
  s = await state();
  check(s.rows.join() === 'Full detail*~', `a change marks the variant open as changed: ${JSON.stringify(s)}`);
  await page.click('#menu-file-button');
  check((await page.getAttribute('#menu-file [data-press="variant-keep"]', 'aria-disabled')) === 'false', 'File has Keep as a variant');
  await page.click('#menu-file [data-press="variant-keep"]');
  await page.waitForSelector('#variant-name-dialog');
  const second = await page.inputValue('#variant-name');
  check(second === 'Variant 2', `the second's name to start from: ${second}`);
  await page.fill('#variant-name', 'No antenna');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#variants li').length === 2, null, { timeout: 30000 });
  s = await state();
  check(s.rows.join() === 'Full detail,No antenna*', `two kept, the new one open: ${JSON.stringify(s)}`);

  // ---------- switch back: the first as it was ----------
  await page.click('#variants li[data-variant] .variant-open >> nth=0');
  await waitTris(TOTAL);
  await page.waitForFunction(() => /Full detail is open/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  s = await state();
  check(s.rows.join() === 'Full detail*,No antenna' && (await tris()) === TOTAL && !(await page.isDisabled('#undo')),
    `a click opens the first, every part back, and Undo can go back to the work left: ${JSON.stringify(s)}`);
  // opening it is a step on History: Undo goes back to the second as it was left, Redo opens the first again
  await page.click('#undo');
  await waitTris(TOTAL - FACES.Antenna);
  s = await state();
  check(s.rows.join() === 'Full detail,No antenna*' && (await page.locator('#clean-parts li.off').count()) === 1, `Undo goes back to the work left, No antenna open again: ${JSON.stringify(s)}`);
  await page.click('#redo');
  await waitTris(TOTAL);
  s = await state();
  check(s.rows.join() === 'Full detail*,No antenna' && /^variants:Opened Full detail$/.test(await page.evaluate(() => { const st = window.modelPainter.history.steps.at(-1); return `${st.icon}:${st.label}`; })),
    `and Redo opens the first again, listed on History: ${JSON.stringify(s)}`);
  check((await page.locator('#clean-parts li.off').count()) === 0, 'its parts as they were (none left out)');
  // and to the second, nothing asked (nothing changed)
  await page.click('#variants li[data-variant] .variant-open >> nth=1');
  await waitTris(TOTAL - FACES.Antenna);
  check(!(await page.$('#variant-unsaved')) && (await page.locator('#clean-parts li.off').count()) === 1, 'the second opens without a question, its antenna left out');

  // ---------- a change since: asked what to do ----------
  await page.click('#clean-parts li[data-part="0"] .part-name');
  await page.click('#scene-part-leave');
  await waitTris(TOTAL - FACES.Antenna - FACES['Base plate']);
  await page.click('#variants li[data-variant] .variant-open >> nth=0');
  await page.waitForSelector('#variant-unsaved');
  const asked = await page.textContent('#variant-unsaved');
  check(/You changed the work since No antenna was kept/.test(asked) && await page.isVisible('#variant-unsaved-update') && await page.isVisible('#variant-unsaved-new') && await page.isVisible('#variant-unsaved-leave'),
    `a change since it was kept: asked to keep it in No antenna, as a new one, or let it go: ${asked}`);
  await page.click('#variant-unsaved-no');
  check((await tris()) === TOTAL - FACES.Antenna - FACES['Base plate'] && (await state()).rows.join() === 'Full detail,No antenna*~', 'Cancel keeps the work as it is');
  await page.click('#variants li[data-variant] .variant-open >> nth=0');
  await page.waitForSelector('#variant-unsaved');
  await page.click('#variant-unsaved-leave');
  await waitTris(TOTAL);
  // the change was let go: No antenna is as it was kept
  await page.click('#variants li[data-variant] .variant-open >> nth=1');
  await waitTris(TOTAL - FACES.Antenna);
  check(!(await page.$('#variant-unsaved')), 'Let them go: No antenna still has its base plate');
  await page.click('#variants li[data-variant] .variant-open >> nth=0');
  await waitTris(TOTAL);

  // ---------- compare ----------
  check(!(await page.isDisabled('#variant-compare')), 'Compare is on with two kept');
  await page.click('#variant-compare');
  await page.waitForFunction(() => window.modelPainter.stage.split && document.querySelectorAll('#variant-table tbody tr').length > 0, null, { timeout: 30000 });
  const table = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#variant-table tbody tr')].map((r) => [r.dataset.row, [...r.querySelectorAll('td')].map((td) => `${td.textContent}${td.classList.contains('better') ? '+' : ''}${td.classList.contains('differs') ? '!' : ''}`)])));
  let t = await table();
  const sides = await page.evaluate(() => ({
    left: document.getElementById('variant-left').selectedOptions[0]?.textContent, right: document.getElementById('variant-right').selectedOptions[0]?.textContent,
    labels: [document.getElementById('split-label-left').textContent, document.getElementById('split-label-right').textContent],
    split: !document.getElementById('split').classList.contains('hidden'),
    pressed: document.getElementById('variant-compare').getAttribute('aria-pressed'),
    content: window.modelPainter.stage.content.children.length,
  }));
  check(sides.left === 'Full detail (open)' && sides.right === 'No antenna' && sides.labels.join() === 'Full detail (open),No antenna' && sides.split && sides.pressed === 'true',
    `compare: the work open on the left, the other on the right, named over the divider: ${JSON.stringify(sides)}`);
  check(t.triangles?.join() === `${TOTAL}!,${TOTAL - FACES.Antenna}!` && t.parts?.join() === '7!,6!' && t.watertight && t.walls?.join() === 'Not checked,Not checked' && /cm³|Not closed/.test(t.volume?.join()),
    `the table: their triangles and parts, differing, the walls not checked yet: ${JSON.stringify(t)}`);
  check(/^\d/.test(t.size?.[0]) && t.overhang?.length === 2, `size and support: ${JSON.stringify([t.size, t.overhang])}`);
  // the other way round, from the lists
  await page.selectOption('#variant-left', { label: 'No antenna' });
  await page.selectOption('#variant-right', { label: 'Full detail (open)' });
  await page.waitForTimeout(300);
  t = await table();
  check(t.triangles?.join() === `${TOTAL - FACES.Antenna}!,${TOTAL}!` && (await page.textContent('#split-label-left')) === 'No antenna', `the sides swapped from the lists: ${JSON.stringify(t.triangles)}`);
  check(!(await page.evaluate(() => window.modelVariants.changed)), 'choosing sides is not a change to the work');
  // Wireframe and Overhangs on while comparing: drawn over both, the view still drawn
  await page.click('#aid-wireframe');
  await page.click('#aid-overhangs');
  await page.waitForTimeout(400);
  const extras = await page.evaluate(() => window.modelPainter.stage.extras.children.length);
  check(extras >= 4, `Wireframe and Overhangs over both sides: ${extras} helpers`);
  await page.click('#aid-wireframe');
  await page.click('#aid-overhangs');
  // and the Section view: both sides cut by its plane
  await page.click('#aid-section');
  await page.waitForTimeout(400);
  check(await page.evaluate(() => !!window.modelPainter.section.active && !!window.modelPainter.stage.split), 'Section on while comparing: the view still split');
  await page.click('#aid-section');
  await page.click('#variant-compare-end');
  await page.waitForTimeout(200);
  const ended = await page.evaluate(() => ({ split: window.modelPainter.stage.split, content: window.modelPainter.stage.content.children.length, panel: document.getElementById('variant-compare-panel').classList.contains('hidden') }));
  check(ended.split === null && ended.content === sides.content - 1 && ended.panel, `End compare: the view whole again, the built variant let go: ${JSON.stringify(ended)}`);
  await page.click('#menu-file-button');
  await page.click('#menu-file [data-press="variant-compare"]');
  await page.waitForFunction(() => !!window.modelPainter.stage.split, null, { timeout: 30000 });
  check(await page.isVisible('#variant-compare-panel'), 'File, Compare variants starts it too');
  await page.click('#variant-compare');
  await page.waitForFunction(() => !window.modelPainter.stage.split, null, { timeout: 30000 });

  // ---------- rename, delete ----------
  await page.hover('#variants li >> nth=1');
  await page.click('#variants li >> nth=1 >> [data-act="rename"]');
  await page.waitForSelector('#variant-name-dialog');
  await page.fill('#variant-name', 'Without the antenna');
  await page.click('#variant-name-ok');
  await page.waitForTimeout(100);
  s = await state();
  check(s.rows.join() === 'Full detail*,Without the antenna' && !(await page.$('#variant-name-dialog')), `Rename: ${JSON.stringify(s.rows)}`);
  await page.click('#variant-keep');
  await page.waitForSelector('#variant-name-dialog');
  await page.fill('#variant-name', 'Spare');
  await page.click('#variant-name-ok');
  await page.waitForFunction(() => document.querySelectorAll('#variants li').length === 3, null, { timeout: 30000 });
  await page.focus('#variants li >> nth=2 >> .variant-open');
  check(/F2: rename/.test(await page.textContent('#view-hint')), 'the status bar says the list\'s keys');
  await page.keyboard.press('Delete');
  await page.waitForSelector('#variant-delete');
  await page.click('#variant-delete-no');
  check((await state()).rows.length === 3, 'Delete asks first; Cancel keeps it');
  await page.click('#variants li >> nth=2 >> [data-act="remove"]');
  await page.click('#variant-delete-yes');
  s = await state();
  check(s.rows.join() === 'Full detail,Without the antenna' && (await tris()) === TOTAL, `deleted (it was open: the work stays as it is): ${JSON.stringify(s)}`);
  // the work is no variant now: Full detail opened again asks to keep it first
  await page.click('#variants li[data-variant] .variant-open >> nth=0');
  await page.waitForSelector('#variant-unsaved');
  check(/isn't kept as a variant/.test(await page.textContent('#variant-unsaved')), 'opening another when the work is kept nowhere asks first');
  await page.click('#variant-unsaved-leave');
  await page.waitForFunction(() => /Full detail is open/.test(document.getElementById('status').textContent), null, { timeout: 30000 });

  // ---------- saved with the project, and back ----------
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  const files = unzip(Buffer.from(bytes));
  const head = JSON.parse(files.get('project.json').toString());
  const own = head.variants?.list.map((v) => Object.values(v.files).filter((at) => at.startsWith('variants/')).map((at) => at.replace(/^variants\/\d+-/, '')));
  check(head.version === 2 && own?.length === 2 && own[0].sort().join() === 'project.json,thumbnail.png' && own[1].includes('original-positions.f32') && !own[1].some((f) => /textures|source/.test(f)),
    `the project file: still version 2 (an older app opens it); Full detail, open, adds only its own picture and project.json, the other its own model: ${JSON.stringify(own)}`);
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'robot.mpaint'); }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  s = await state();
  check(s.rows.join() === 'Full detail*,Without the antenna' && s.thumbs === 2 && (await tris()) === TOTAL, `the project opened again has both, the one open marked: ${JSON.stringify(s)}`);
  await page.click('#variants li[data-variant] .variant-open >> nth=1');
  await waitTris(TOTAL - FACES.Antenna);
  check((await state()).rows.join() === 'Full detail,Without the antenna*', 'and switching works after reopening');
  await page.screenshot({ path: `${out}/variants.png` });
}
