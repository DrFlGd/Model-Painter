// Refine mesh and Displace on the Remesh tab, in the built app (called from
// smoke.mjs): a plate of two materials (Left and Right) as Dark STL's Export
// for Model Workshop writes one, each with a height map of its own, and
// every texture it found listed (docs/INTERCHANGE.md §4.5): a pit to sink, a
// normal map of ridges, a colour texture. The plate refined (then displaced
// as it is), each material's maps shown with a small picture and changed
// (none, another listed texture, a picture from a file), each material's
// strength, the green channel (OpenGL and DirectX turn the ridges inside
// out) and the More settings reaching the job, the job's notes shown,
// applied, undone, and a project keeping the choices; a project saved
// before Refine mesh had its own section, with "Refine mesh only" ticked,
// still only refines.

import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const TAB_OF = { clean: 'repair', finish: 'repair' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  await openFolds(page);
}
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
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

function fixtures(out, png) {
  const grey = (inside) => (x, y) => { const v = inside(Math.hypot(x - 31.5, y - 31.5)); return [v, v, v, 255]; };
  const disc = png(64, 64, grey((r) => (r < 16 ? 255 : 128)));
  const dot = png(64, 64, grey((r) => (r < 10 ? 255 : 128)));
  const pit = png(64, 64, grey((r) => (r < 12 ? 0 : 128)));
  // ridges along U: h = 3 sin(2π y / 32) texels, as a normal map (its slopes in red and green, out in blue)
  const ridges = png(64, 64, (_x, y) => {
    const s = 3 * ((2 * Math.PI) / 32) * Math.cos((2 * Math.PI * (y + 0.5)) / 32), len = Math.hypot(s, 1);
    return [128, Math.round(((-s / len + 1) / 2) * 255), Math.round(((1 / len + 1) / 2) * 255), 255];
  });
  const colour = png(16, 16, () => [180, 140, 90, 255]);
  // two quads side by side, 20 × 20 mm each, Y up as glTF has it, each its own UVs
  const pos = Float32Array.from([0, 0, 0, 20, 0, 0, 20, 0, -20, 0, 0, -20, 20, 0, 0, 40, 0, 0, 40, 0, -20, 20, 0, -20]);
  const uv = Float32Array.from([0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0]);
  const idx = Uint16Array.from([0, 1, 2, 0, 2, 3, 0, 1, 2, 0, 2, 3]);
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(uv.buffer), Buffer.from(idx.buffer)]);
  const image = (b, name) => ({ uri: `data:image/png;base64,${b.toString('base64')}`, name });
  const json = {
    asset: { version: '2.0', generator: 'smoke', extras: { modelWorkshop: { version: 1, textures: [
      { index: 0, name: 'disc-height', role: 'height' }, { index: 1, name: 'dot-height', role: 'height' }, { index: 2, name: 'pit-height', role: 'height' },
      { index: 3, name: 'ridges-normal', role: 'normal' }, { index: 4, name: 'plate-colour', role: 'colour' },
    ] } } },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 64 }, { buffer: 0, byteOffset: 160, byteLength: 12 }, { buffer: 0, byteOffset: 172, byteLength: 12 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, -20], max: [20, 0, 0] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
      { bufferView: 0, byteOffset: 48, componentType: 5126, count: 4, type: 'VEC3', min: [20, 0, -20], max: [40, 0, 0] },
      { bufferView: 1, byteOffset: 32, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    images: [image(disc, 'disc-height'), image(dot, 'dot-height'), image(pit, 'pit-height'), image(ridges, 'ridges-normal'), image(colour, 'plate-colour')],
    textures: [0, 1, 2, 3, 4].map((source) => ({ source })),
    materials: [
      { name: 'Left', extras: { modelWorkshop: { height: { index: 0, midLevel: 0.5, depth: 2 } } } },
      { name: 'Right', extras: { modelWorkshop: { height: { index: 1, midLevel: 0.5, depth: 2 } } } },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }, { attributes: { POSITION: 3, TEXCOORD_0: 4 }, indices: 5, material: 1 }] }],
  };
  writeFileSync(join(out, 'plate-two.glb'), glb(json, bin));
  // a detail normal map chosen from a file
  writeFileSync(join(out, 'weave-detail.png'), png(32, 32, (x, y) => [128 + ((x >> 2) % 2 ? 30 : -30), 128 + ((y >> 2) % 2 ? 30 : -30), 230, 255]));
}

export async function smokeRemesh({ page, check, open, out, png }) {
  fixtures(out, png);
  const info = await open(['plate-two.glb']);
  await goTab(page, 'relief');
  // every job Displace or Refine mesh sends, and what came back
  await page.evaluate(() => {
    const jobs = window.modelPainter.jobs, own = jobs.displace.bind(jobs);
    jobs.displace = (source, maps, settings, progress, overrides) => {
      const sent = { maps, settings, overrides, out: null };
      window.__displace = sent;
      const p = own(source, maps, settings, progress, overrides);
      p.then((o) => { sent.out = o; }, () => {});
      return p;
    };
  });
  const waitPreview = () => page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed|stopped/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const preview = async (button) => {
    await page.evaluate(() => { window.__displace = null; });
    await page.click(button);
    await waitPreview();
    await page.waitForFunction(() => window.__displace?.out, null, { timeout: 10000 }).catch(() => {});
    return page.textContent('#apply-bar-text');
  };
  // what the last job sent, and the result: each material's furthest move from the plate (signed)
  const sent = () => page.evaluate(() => {
    const d = window.__displace, m = d?.out?.model;
    if (!m) return null;
    const P = m.mesh.positions, T = m.mesh.triangles, F = m.faceMaterial;
    const z0 = window.modelPainter.loaded.model.mesh.positions[2];
    const ext = [0, 0];
    for (let f = 0; f < F.length; f++) for (let k = 0; k < 3; k++) { const z = P[T[f * 3 + k] * 3 + 2] - z0; if (Math.abs(z) > Math.abs(ext[F[f]])) ext[F[f]] = z; }
    return {
      ext, most: d.out.most, notes: d.out.notes, vertices: d.out.vertices, triangles: T.length / 3, settings: d.settings, maps: d.maps.length,
      overrides: (d.overrides ?? []).map((o) => ({ material: o.material, kind: o.kind, name: o.map ? o.map.name : null, green: o.map?.green ?? null })),
    };
  });
  const choose = async (id, value) => { await page.selectOption(id, value); };
  const setNumber = async (id, v) => { await page.fill(id, String(v)); await page.dispatchEvent(id, 'change'); };

  // each material's maps: its own, with a small picture; the listed ones of the kind first
  const rows = await page.evaluate(() => ({
    materials: document.querySelectorAll('#relief-d-materials .relief-mat').length,
    selects: document.querySelectorAll('#relief-d-materials select').length,
    leftHeight: document.getElementById('relief-d-map-0-height').selectedOptions[0].textContent,
    rightHeight: document.getElementById('relief-d-map-1-height').selectedOptions[0].textContent,
    leftNormal: [...document.getElementById('relief-d-map-0-normal').options].map((o) => o.value).filter((v) => v.startsWith('t:')),
    leftHeightOffers: [...document.getElementById('relief-d-map-0-height').options].map((o) => o.value),
    leftNormalNow: document.getElementById('relief-d-map-0-normal').value,
  }));
  check(rows.materials === 2 && rows.selects === 6 && rows.leftHeight === 'disc-height (its own)' && rows.rightHeight === 'dot-height (its own)' && rows.leftNormalNow === 'none' && rows.leftNormal[0] === 't:ridges-normal' && rows.leftNormal.includes('t:pit-height')
    && rows.leftHeightOffers.join() === 'own,none,t:dot-height,t:pit-height,t:ridges-normal,t:plate-colour,file',
    `Displace lists each material's normal, height and detail normal maps, its own first and the listed ones of that kind before the others: ${info} ${JSON.stringify(rows)}`);
  await page.waitForFunction(() => document.querySelectorAll('#relief-d-materials .relief-thumb img').length >= 2, null, { timeout: 10000 }).catch(() => {});
  check(await page.evaluate(() => [...document.querySelectorAll('#relief-d-materials .relief-thumb img')].every((i) => i.src.startsWith('data:image/png')) && document.querySelectorAll('#relief-d-materials .relief-thumb img').length === 2),
    'each map in use is shown by a small picture');
  check(/refined first with Refine mesh's settings/.test(await page.textContent('#relief-displace-refine')), `Displace says it refines first: ${await page.textContent('#relief-displace-refine')}`);
  await page.screenshot({ path: join(out, 'remesh-displace-rows.png') });

  // Refine mesh first (by subdivision), then Displace takes it as it is
  const plain = await page.evaluate(() => window.modelPainter.loaded.model.mesh.positions.length / 3);
  await page.fill('#relief-d-vertices', '10');
  await choose('#relief-d-method', 'subdivide');
  const refText = await preview('#relief-refine-run');
  const ref = await sent();
  check(/^Refined mesh \(adaptive subdivision, [\d,]+ vertices\)/.test(refText) && ref?.settings.source === 'none' && ref.settings.method === 'subdivide' && Math.abs(ref.vertices - 10000) <= 500 && ref.maps === 0,
    `Refine mesh by adaptive subdivision reaches its count: ${refText} ${JSON.stringify(ref && { ...ref, settings: undefined })}`);
  // the preview waits over the view: the bar names the tool, Original | Preview compares, the bar over the view rests
  const bar = await page.evaluate(() => ({
    name: document.getElementById('apply-bar-name').textContent, shown: !document.getElementById('apply-bar').classList.contains('hidden'),
    apply: !document.getElementById('apply-bar-apply').classList.contains('hidden'), cancel: !document.getElementById('apply-bar-cancel').classList.contains('hidden'),
    edited: document.getElementById('show-edited')?.textContent.trim(), resize: document.getElementById('tool-resize').disabled,
    preview: !!document.querySelector('#relief-preview'),
  }));
  check(bar.name === 'Refine' && bar.shown && bar.apply && bar.cancel && bar.edited === 'Preview' && bar.resize && !bar.preview && ref?.settings.smooth === 0.5,
    `a preview names its tool on the bar over the view with Apply and Cancel, Original | Preview under it, placing the model waits, Round off curved surfaces on: ${JSON.stringify(bar)} ${ref?.settings.smooth}`);
  await page.click('#show-original');
  const original = await page.evaluate(() => ({ comparing: window.modelPainter.applyBar.comparing, shows: document.getElementById('apply-bar').classList.contains('comparing') }));
  await page.click('#show-edited');
  check(original.comparing && original.shows && !(await page.evaluate(() => window.modelPainter.applyBar.comparing)), `Original shows the model as it was, Preview the preview again: ${JSON.stringify(original)}`);
  // Esc cancels: the model as it was; Enter applies
  await page.mouse.move(5, 300);
  await page.locator('#panel-tool-title').click();
  await page.keyboard.press('Escape');
  check((await page.evaluate(() => document.getElementById('apply-bar').dataset.state)) === 'idle' && (await page.evaluate(() => window.modelPainter.loaded.model.mesh.positions.length / 3)) === plain,
    'Esc cancels the preview: the bar goes, the model is as it was');
  // Round off curved surfaces off: the job is sent no smoothing; on again for the rest
  await page.uncheck('#relief-d-round');
  await preview('#relief-refine-run');
  check((await sent())?.settings.smooth === 0, `Round off curved surfaces off sends no smoothing: ${(await sent())?.settings.smooth}`);
  await page.click('#apply-bar-cancel');
  await page.check('#relief-d-round');
  await preview('#relief-refine-run');
  await page.locator('#panel-tool-title').click();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'idle', null, { timeout: 5000 }).catch(() => {});
  check((await page.evaluate(() => document.getElementById('apply-bar').dataset.state)) === 'idle', 'Enter applies the preview');
  const refined = await page.evaluate(() => window.modelPainter.loaded.model.mesh.positions.length / 3);
  // the done steps on History that change the shape, by their full names
  const listed = () => page.evaluate(() => { const h = window.modelPainter.history; return h.steps.slice(0, h.done).filter((st) => st.kind === 'shape').map((st) => st.title ?? st.label); });
  check(/^Refined mesh \(adaptive subdivision/.test((await listed()).at(-1)) && /about Refine mesh's count: it is displaced as it is/.test(await page.textContent('#relief-displace-refine')),
    `listed on History; Displace now takes the mesh as it is: ${await page.textContent('#relief-displace-refine')}`);

  // Displace offers Refine's mesh settings too, the same settings
  await page.uncheck('#relief-disp-round');
  const twins = await page.evaluate(() => ({
    round: document.getElementById('relief-d-round').checked, vertices: document.getElementById('relief-disp-vertices').value === document.getElementById('relief-d-vertices').value,
    method: document.getElementById('relief-disp-method').value, shown: window.modelPainter.rail.tool,
  }));
  await page.check('#relief-disp-round');
  check(!twins.round && twins.vertices && twins.method === 'subdivide' && twins.shown === 'remesh-displace' && await page.isChecked('#relief-d-round'),
    `Displace shows Refine's mesh settings, changed from either: ${JSON.stringify(twins)}`);

  // Displace by both materials' own maps
  let text = await preview('#relief-displace-run');
  let r = await sent();
  check(/^Displaced by its maps/.test(text) && r && r.settings.targetVertices === refined && r.settings.method === 'subdivide' && r.vertices === refined && !/kept as it is/.test(await page.textContent('#apply-bar-notes')) && Math.abs(r.ext[0]) > 0.5 && Math.abs(r.ext[1]) > 0.5 && r.settings.green === 'auto',
    `both materials displaced by their own height maps, on the mesh as it is, green Auto: ${text} ${JSON.stringify(r && { ext: r.ext, notes: r.notes, vertices: r.vertices })}`);
  const up = Math.sign(r.ext[0]);
  await page.click('#apply-bar-cancel');
  // Right's height map taken away: Right stays flat
  await choose('#relief-d-map-1-height', 'none');
  text = await preview('#relief-displace-run');
  r = await sent();
  check(r && Math.abs(r.ext[1]) < 0.02 && Math.abs(r.ext[0]) > 0.5 && r.overrides.some((o) => o.material === 1 && o.kind === 'height' && o.name === null),
    `a map taken away leaves that material flat: ${JSON.stringify(r && { ext: r.ext, overrides: r.overrides })}`);
  await page.click('#apply-bar-cancel');
  await choose('#relief-d-map-1-height', 'own');
  // Right's strength 0: flat too; then both 0, and the job's note is shown
  await setNumber('#relief-d-mat-strength-1', 0);
  await preview('#relief-displace-run');
  r = await sent();
  check(r && Math.abs(r.ext[1]) < 0.02 && Math.abs(r.ext[0]) > 0.5 && r.settings.materialStrength[1] === 0 && r.overrides.length === 0,
    `a material's strength of 0 leaves it flat: ${JSON.stringify(r && { ext: r.ext, strength: r.settings.materialStrength })}`);
  await page.click('#apply-bar-cancel');
  await setNumber('#relief-d-mat-strength-0', 0);
  text = await preview('#relief-displace-run');
  const notes = await page.textContent('#apply-bar-notes');
  check(/nothing moved/.test(text) && /strength of 0, so nothing is displaced/.test(notes) && await page.isVisible('#apply-bar-notes'), `the job's notes are shown: ${text} / ${notes}`);
  const still = await page.evaluate(() => { const o = document.getElementById('relief-displace-run-outcome'); return o && o.checkVisibility() ? `${o.className}: ${o.textContent}` : ''; });
  check(/note/.test(still) && /^relief-outcome note: Displace finished, but nothing moved/.test(still), `beside Preview displace it says nothing moved: ${still}`);
  await page.click('#apply-bar-cancel');
  await setNumber('#relief-d-mat-strength-0', 1);
  await setNumber('#relief-d-mat-strength-1', 1);
  // another of the model's listed textures in place of Right's own: the pit sinks it
  await choose('#relief-d-map-1-height', 't:pit-height');
  await preview('#relief-displace-run');
  r = await sent();
  check(r && Math.sign(r.ext[1]) === -up && Math.abs(r.ext[1]) > 0.5 && Math.sign(r.ext[0]) === up && r.overrides.some((o) => o.material === 1 && o.kind === 'height' && o.name === 'pit-height'),
    `a map chosen from the model's listed textures is used (Right sunk, Left raised): ${JSON.stringify(r && { ext: r.ext, overrides: r.overrides })}`);
  await page.click('#apply-bar-cancel');

  // the normal map of ridges on Left, read as OpenGL and as DirectX: inside out; the More settings reach the job
  await choose('#relief-d-source', 'normal');
  await choose('#relief-d-map-0-normal', 't:ridges-normal');
  await page.fill('#relief-d-detail-fraction', '0.5');
  await page.fill('#relief-d-edge-keeping', '0.25');
  await page.uncheck('#relief-d-prefilter');
  await page.uncheck('#relief-d-thin');
  await page.fill('#relief-d-thin-room', '50');
  await page.fill('#relief-d-max', '3');
  await page.fill('#relief-d-detail-strength', '2');
  await page.uncheck('#relief-d-detail');
  await choose('#relief-d-green', 'opengl');
  await preview('#relief-displace-run');
  const gl = await sent();
  const s = gl?.settings ?? {};
  check(s.green === 'opengl' && s.source === 'normal' && s.detailFraction === 0.5 && s.edgeKeeping === 0.25 && s.prefilter === false && s.thinParts === false && s.thinRoom === 0.5 && s.maxDisplacement === 3 && s.detailStrength === 2 && s.detail === false && s.simplifyTo === 0,
    `the green choice and the More settings reach the job: ${JSON.stringify(s)}`);
  check(gl?.overrides.some((o) => o.material === 0 && o.kind === 'normal' && o.name === 'ridges-normal' && o.green === 'opengl') && Math.abs(gl.ext[0]) > 0.3, `the listed normal map, in the interchange's convention, moves Left: ${JSON.stringify(gl && { ext: gl.ext, overrides: gl.overrides })}`);
  await page.evaluate(() => { const m = window.__displace.out.model; window.__ridges = { P: m.mesh.positions, T: m.mesh.triangles, F: m.faceMaterial }; });
  await page.click('#apply-bar-cancel');
  await choose('#relief-d-green', 'directx');
  await preview('#relief-displace-run');
  const corr = await page.evaluate(() => {
    const a = window.__ridges, b = window.__displace.out.model, z0 = window.modelPainter.loaded.model.mesh.positions[2];
    if (a.P.length !== b.mesh.positions.length) return null;
    const left = new Set();
    for (let f = 0; f < a.F.length; f++) if (a.F[f] === 0) for (let k = 0; k < 3; k++) left.add(a.T[f * 3 + k]);
    let ab = 0, aa = 0, bb = 0;
    for (const v of left) { const x = a.P[v * 3 + 2] - z0, y = b.mesh.positions[v * 3 + 2] - z0; ab += x * y; aa += x * x; bb += y * y; }
    return ab / Math.sqrt(aa * bb || 1);
  });
  check(corr !== null && corr < -0.9 && (await sent()).settings.green === 'directx', `DirectX turns the ridges inside out: correlation ${corr}`);
  await page.click('#apply-bar-cancel');

  // the heights again, the most displacement and simplifying the result: applied, listed, undone
  await choose('#relief-d-source', 'auto');
  await page.fill('#relief-d-max', '0.5');
  await page.fill('#relief-d-simplify', '5');
  text = await preview('#relief-displace-run');
  r = await sent();
  check(r && r.most <= 0.5 + 1e-6 && r.most > 0.4 && r.triangles <= 5000, `the most displacement and Simplify to reach the job: ${text} ${JSON.stringify(r && { most: r.most, triangles: r.triangles })}`);
  await page.screenshot({ path: join(out, 'remesh-displace-preview.png') });
  await page.click('#apply-bar-apply');
  await goRight(page, 'history');
  await page.waitForTimeout(200);
  const hist = await listed();
  const rowNames = await page.$$eval('#history li.done .history-label, #history li.current .history-label', (ls) => ls.map((l) => l.textContent));
  check(hist.length === 2 && /^Refined mesh \(adaptive subdivision/.test(hist[0]) && /^Displaced by its maps \([\d,]+ vertices, up to 0\.50 mm\)/.test(hist[1]) && rowNames.at(-1) === 'Displaced by its maps' && rowNames.at(-2) === 'Refined mesh',
    `History lists Refined mesh and Displaced: ${hist.join(' | ')}; ${rowNames.join(' | ')}`);
  await page.click('#undo');
  check(await page.evaluate(() => window.modelPainter.loaded.model.mesh.positions.length / 3) === refined && (await listed()).length === 1, 'Undo puts the refined plate back');
  await goRight(page, 'export');
  await page.fill('#relief-d-max', '0');
  await page.fill('#relief-d-simplify', '0');

  // a picture from a file as Left's detail normal map
  // (choosing "From a file…" opens the file input, as the person's choice lets it; here its file is given to it)
  await choose('#relief-d-map-0-detailNormal', 'file');
  await page.setInputFiles('#relief-d-map-file', join(out, 'weave-detail.png'));
  await page.waitForFunction(() => /detail normal map of Left/.test(document.getElementById('status').textContent) || /couldn't/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  check(await page.inputValue('#relief-d-map-0-detailNormal') === 't:weave-detail.png', `a picture from a file is Left's detail normal map: ${await page.textContent('#status')}`);

  // a project keeps the choices: maps by name (the file's picture with the model), strengths, method, green
  await choose('#relief-d-method', 'isotropic');
  await setNumber('#relief-d-mat-strength-1', 0.5);
  const keep = async (name) => {
    const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
    await page.evaluate(async ([b, n]) => { document.getElementById('status').textContent = ''; await window.modelPainter.openProject(Uint8Array.from(b), n); }, [bytes, name]);
    await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    await goTab(page, 'relief');
  };
  await keep('plate-choices.mpaint');
  const kept = await page.evaluate(() => ({
    rightHeight: document.getElementById('relief-d-map-1-height').value, leftNormal: document.getElementById('relief-d-map-0-normal').value,
    leftDetail: document.getElementById('relief-d-map-0-detailNormal').value, strength: document.getElementById('relief-d-mat-strength-1').value,
    method: document.getElementById('relief-d-method').value, green: document.getElementById('relief-d-green').value,
    weave: !!window.modelPainter.loaded.model.textures?.some((t) => t.texture.name === 'weave-detail.png' && t.texture.bytes?.length > 0 && t.role === 'detailNormal'),
  }));
  check(kept.rightHeight === 't:pit-height' && kept.leftNormal === 't:ridges-normal' && kept.leftDetail === 't:weave-detail.png' && kept.strength === '0.5' && kept.method === 'isotropic' && kept.green === 'directx' && kept.weave,
    `a project reopened keeps the Displace choices: ${JSON.stringify(kept)}`);

  // a project saved before, with Refine mesh only ticked: Displace still only refines
  await page.evaluate(() => { document.getElementById('relief-d-mesh-only').checked = true; });
  await page.fill('#relief-d-vertices', '6');
  await keep('plate-mesh-only.mpaint');
  const legacy = await page.evaluate(() => ({ source: document.getElementById('relief-d-source').value, ticked: document.getElementById('relief-d-mesh-only').checked, why: document.getElementById('relief-displace-why').textContent }));
  check(legacy.source === 'none' && !legacy.ticked && /only refines the mesh/.test(legacy.why), `an old project's Refine mesh only becomes heights from Nothing: ${JSON.stringify(legacy)}`);
  text = await preview('#relief-displace-run');
  r = await sent();
  check(/^Refined mesh \(isotropic, 6,000 vertices\)/.test(text) && r && r.maps === 0 && r.settings.source === 'none' && r.most === 0 && r.vertices === 6000 && r.vertices < refined,
    `and Displace refines only, isotropic going below the model's count: ${text}`);
  await page.click('#apply-bar-apply');
  check(/Refined mesh \(isotropic, 6,000 vertices\)/.test((await listed()).at(-1)), 'listed on History');
  await choose('#relief-d-source', 'auto');
  await choose('#relief-d-method', 'subdivide');
  await page.fill('#relief-d-vertices', '300');
  await page.screenshot({ path: join(out, 'remesh-tab.png') });

  // a preview follows the look under the view as the model does: Painted in the paint, Untextured bare grey, Textured in
  // its textures; Wireframe and Overhangs are drawn over it; the model under it stays hidden whichever is chosen
  await goTab(page, 'paint');
  await page.evaluate(() => { const p = window.modelPainter.paint, n = p.count; p.paintFaces(Array.from({ length: Math.floor(n / 2) }, (_, i) => i), 2); });
  await goTab(page, 'relief');
  await page.fill('#relief-d-vertices', '8');
  await preview('#relief-refine-run');
  const drawn = () => page.evaluate(() => {
    const mp = window.modelPainter, o = mp.stage.extras.children.find((c) => c.name === 'relief-preview');
    const l = mp.loaded;
    const hidden = !l.textured.object.visible && !(mp.paint?.object.visible);
    if (!o) return { kind: 'none', hidden };
    if (o.type === 'Group') return { kind: 'textured', hidden, uvs: !!o.children[0].geometry.getAttribute('uv') };
    const c = o.geometry.getAttribute('color').array, seen = new Set();
    for (let i = 0; i < c.length; i += 3) seen.add(`${c[i].toFixed(3)},${c[i + 1].toFixed(3)},${c[i + 2].toFixed(3)}`);
    return { kind: 'colours', hidden, colours: [...seen].sort() };
  });
  const lookAs = async (look) => { await page.click(`#look button[data-look="${look}"]`); return drawn(); };
  const grey = ((205 / 255) ** 2.2).toFixed(3);
  const painted = await lookAs('painted');
  check(painted.kind === 'colours' && painted.colours.length === 2 && painted.hidden, `Painted: the preview in the paint's colours, the model hidden: ${JSON.stringify(painted)}`);
  const bare = await lookAs('untextured');
  check(bare.kind === 'colours' && bare.colours.join() === `${grey},${grey},${grey}` && bare.hidden, `Untextured: the preview bare grey, the model hidden: ${JSON.stringify(bare)}`);
  const textured = await lookAs('original');
  check(textured.kind === 'textured' && textured.uvs && textured.hidden, `Textured: the preview in its textures (it kept its UVs), the model hidden: ${JSON.stringify(textured)}`);
  await page.click('#aid-wireframe');
  await page.click('#aid-overhangs');
  const aidsOn = await page.evaluate(() => {
    const mp = window.modelPainter, mesh = mp.reliefTab.previewMesh(), wire = mp.stage.extras.children.find((c) => c.name === 'wireframe');
    return { wire: !!wire && wire.geometry.getAttribute('position').array === mesh.positions, heat: mp.displayAids.drawnFor.heat === mesh };
  });
  check(aidsOn.wire && aidsOn.heat, `Wireframe and Overhangs are drawn over the preview: ${JSON.stringify(aidsOn)}`);
  await page.click('#aid-wireframe');
  await page.click('#aid-overhangs');
  await page.click('#apply-bar-cancel');
  const after = await page.evaluate(() => ({ textured: window.modelPainter.loaded.textured.object.visible, paint: !!window.modelPainter.paint?.object.visible, preview: window.modelPainter.stage.extras.children.some((c) => c.name === 'relief-preview') }));
  check(after.textured && !after.paint && !after.preview, `Discard: the model shows again as the look says, the preview gone: ${JSON.stringify(after)}`);

  // a job that fails says so in red beside the button pressed, the message itself under Details, and the status bar keeps it
  await page.evaluate(() => {
    const jobs = window.modelPainter.jobs, own = jobs.displace;
    jobs.displace = () => { jobs.displace = own; return Promise.reject(new RangeError('Maximum call stack size exceeded')); };
  });
  await page.click('#relief-displace-run');
  await page.waitForFunction(() => document.getElementById('relief-displace-run-outcome')?.classList.contains('fail'), null, { timeout: 30000 });
  const failed = await page.evaluate(() => {
    const o = document.getElementById('relief-displace-run-outcome');
    const red = getComputedStyle(o).borderLeftColor;
    return { text: o.querySelector('p').textContent, details: o.querySelector('details summary').textContent, open: o.querySelector('details').open, code: o.querySelector('details code').textContent, role: o.getAttribute('role'), red, after: o.previousElementSibling.contains(document.getElementById('relief-displace-run')), status: document.getElementById('status').textContent };
  });
  check(/^Displace stopped: /.test(failed.text) && failed.details === 'Details' && !failed.open && failed.code === 'Maximum call stack size exceeded' && failed.role === 'alert' && failed.after && /failed: Maximum call stack size exceeded/.test(failed.status),
    `a failed Displace says so beside its button, the message under Details: ${JSON.stringify(failed)}`);
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await preview('#relief-refine-run');
  check(await page.evaluate(() => !document.getElementById('relief-displace-run-outcome').textContent), 'and the next job clears it');
  await page.click('#apply-bar-cancel');
  await page.fill('#relief-d-vertices', '300');
}
