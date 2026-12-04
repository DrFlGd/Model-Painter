// Lay flat on Model (lay-flat-tool.ts), in the built app (called from smoke.mjs): a box turned at an odd angle is
// opened; the rail's Lay flat takes the tool up (and Select on the model down); pointing at one of its sides tints
// that side (its triangles, not the sides round the corner); Escape puts it down without turning; a click on the side
// turns the model so the side faces straight down and the model stands on the bed (lowest Z = 0), and the tool puts
// itself down; Undo takes the turn back and Redo puts it back; a quarter turn after it is undone on its own, then the
// lay flat.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A box 30 × 20 × 12 turned 23° round X then 37° round Y, each side in 2 × 2 squares of two triangles, facing out. */
function turnedBox() {
  const lo = [-15, -10, -6], hi = [15, 10, 6], n = 2;
  const a = (23 * Math.PI) / 180, b = (37 * Math.PI) / 180;
  const turn = ([x, y, z]) => {
    const y1 = y * Math.cos(a) - z * Math.sin(a), z1 = y * Math.sin(a) + z * Math.cos(a);
    return [x * Math.cos(b) + z1 * Math.sin(b), y1, -x * Math.sin(b) + z1 * Math.cos(b)];
  };
  const lines = ['o tilted'];
  let v = 0;
  for (const [ax, s] of [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]]) {
    const u = (ax + 1) % 3, w = (ax + 2) % 3, start = v;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const p = [0, 0, 0];
      p[ax] = s ? hi[ax] : lo[ax];
      p[u] = lo[u] + ((hi[u] - lo[u]) * i) / n;
      p[w] = lo[w] + ((hi[w] - lo[w]) * j) / n;
      lines.push(`v ${turn(p).map((c) => c.toFixed(6)).join(' ')}`);
      v++;
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const q = (ii, jj) => start + ii * (n + 1) + jj + 1;
      const [p0, p1, p2, p3] = [q(i, j), q(i + 1, j), q(i + 1, j + 1), q(i, j + 1)];
      lines.push(s === 0 ? `f ${p0} ${p2} ${p1}` : `f ${p0} ${p1} ${p2}`, s === 0 ? `f ${p0} ${p3} ${p2}` : `f ${p0} ${p2} ${p3}`);
    }
  }
  return lines.join('\n');
}

export async function smokeFlat({ page, check, open, out }) {
  writeFileSync(join(out, 'tilted-box.obj'), turnedBox());
  const info = await open(['tilted-box.obj']);
  check(/48 triangles/.test(info ?? ''), `the turned box opens: ${info}`);
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(200);

  /** face f's direction and the lowest Z of the model shown, as placed now */
  const facts = (f) => page.evaluate((f) => {
    const m = window.modelPainter.loaded.model.mesh, P = m.positions, T = m.triangles;
    const p = (k) => [P[T[f * 3 + k] * 3], P[T[f * 3 + k] * 3 + 1], P[T[f * 3 + k] * 3 + 2]];
    const [a, b, c] = [p(0), p(1), p(2)];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n);
    let lo = Infinity;
    for (let i = 2; i < P.length; i += 3) lo = Math.min(lo, P[i]);
    return { n: n.map((x) => x / l), lo };
  }, f);
  /** a face of a side facing the camera and not down, and the point of the screen over its middle */
  const target = await page.evaluate(() => {
    const mp = window.modelPainter, st = mp.stage, m = mp.loaded.model.mesh, P = m.positions, T = m.triangles;
    const cam = st.camera.position, r = st.renderer.domElement.getBoundingClientRect();
    let best = null;
    for (let f = 0; f < T.length / 3; f++) {
      const p = (k) => [P[T[f * 3 + k] * 3], P[T[f * 3 + k] * 3 + 1], P[T[f * 3 + k] * 3 + 2]];
      const [a, b, c] = [p(0), p(1), p(2)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n);
      const mid = [0, 1, 2].map((d) => (a[d] + b[d] + c[d]) / 3);
      const to = [cam.x - mid[0], cam.y - mid[1], cam.z - mid[2]], lt = Math.hypot(...to);
      const facing = (n[0] * to[0] + n[1] * to[1] + n[2] * to[2]) / l / lt;
      // facing the camera well, and well off straight down or up, so the turn is a real one
      if (Math.abs(n[2] / l) > 0.8) continue;
      if (!best || facing > best.facing) {
        const q = cam.clone().set(...mid).project(st.camera);
        best = { f, facing, x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height };
      }
    }
    return best;
  });
  check(!!target && target.facing > 0.3, `a side of the box faces the camera: ${JSON.stringify(target)}`);
  const before = await facts(target.f);

  // Select on the model on: Lay flat taken up puts it down, and lights its button on the bar over the view
  if (!(await page.evaluate(() => window.modelPainter.selectTool.selecting()))) await page.click('#view-select-surface');
  check((await page.evaluate(() => window.modelPainter.selectTool.selecting())), 'Select on the model is on');
  check(await page.isVisible('#view-tools #turn-lay-flat') && !(await page.isDisabled('#turn-lay-flat')), 'Lay flat is on the bar over the view and can be pressed with a model open');
  await page.click('#turn-lay-flat');
  check(await page.evaluate(() => window.modelPainter.layFlat.active) && (await page.getAttribute('#turn-lay-flat', 'aria-pressed')) === 'true'
    && !(await page.evaluate(() => window.modelPainter.selectTool.selecting())),
  'the bar\'s Lay flat takes the tool up (its button lit) and puts Select on the model down');
  check(/Esc: put Lay flat down/.test(await page.textContent('#view-hint')), `the status bar says what a click does: ${await page.textContent('#view-hint')}`);

  // pointing at the side tints it: its 8 triangles, not round the corner
  await page.mouse.move(target.x, target.y);
  await page.waitForFunction(() => window.modelPainter.layFlat.tinted > 0, null, { timeout: 5000 }).catch(() => {});
  const tinted = await page.evaluate(() => window.modelPainter.layFlat.tinted);
  check(tinted === 8, `pointing at a side tints that side: ${tinted} triangles`);
  await page.screenshot({ path: join(out, 'lay-flat-hover.png') });

  // Escape puts it down and nothing turns
  await page.keyboard.press('Escape');
  const still = await facts(target.f);
  check(!(await page.evaluate(() => window.modelPainter.layFlat.active)) && (await page.getAttribute('#turn-lay-flat', 'aria-pressed')) === 'false'
    && Math.abs(still.n[2] - before.n[2]) < 1e-6 && (await page.evaluate(() => window.modelPainter.layFlat.tinted)) === 0, 'Escape puts Lay flat down without turning');

  // a click on the side: it faces straight down and the model stands on the bed; the tool puts itself down
  const steps0 = await page.evaluate(() => window.modelPainter.shapeSteps);
  await page.click('#turn-lay-flat');
  await page.mouse.move(target.x + 1, target.y + 1);
  await page.waitForTimeout(100);
  await page.mouse.click(target.x, target.y);
  await page.waitForTimeout(150);
  const after = await facts(target.f);
  check(after.n[2] < -0.99999 && Math.abs(after.lo) < 1e-4, `the side clicked faces straight down and the model stands on the bed: ${after.n.map((x) => x.toFixed(5))}, lowest Z ${after.lo.toFixed(5)}`);
  check(!(await page.evaluate(() => window.modelPainter.layFlat.active)) && /Laid flat/.test(await page.textContent('#status'))
    && !(await page.evaluate(() => window.modelPainter.selectTool.selecting())) && (await page.evaluate(() => window.modelPainter.shapeSteps)) === steps0 + 1,
  `the tool put itself down, the status says so, nothing was selected, one step for Undo: ${await page.textContent('#status')}`);
  await page.screenshot({ path: join(out, 'lay-flat-after.png') });

  // Undo takes it back, Redo puts it back
  await page.click('#undo');
  const undone = await facts(target.f);
  check(before.n.every((x, i) => Math.abs(x - undone.n[i]) < 1e-5) && Math.abs(undone.lo) < 1e-4 && /Undone: laying a face flat/.test(await page.textContent('#status')),
    `Undo takes the turn back: ${undone.n.map((x) => x.toFixed(5))} (was ${before.n.map((x) => x.toFixed(5))})`);
  await page.click('#redo');
  const redone = await facts(target.f);
  check(redone.n[2] < -0.99999 && Math.abs(redone.lo) < 1e-4, `Redo lays it flat again: ${redone.n.map((x) => x.toFixed(5))}`);

  // a turn after it (Rotate's quarter turn round X): Undo takes back the turn alone, then the lay flat, each a step of its own
  await page.$eval('#turn-x', (b) => b.click());
  await page.waitForTimeout(100);
  const flipped = await facts(target.f);
  check(Math.abs(flipped.n[2]) < 1e-4 && (await page.evaluate(() => window.modelPainter.shapeSteps)) === steps0 + 2, `a quarter turn round X after it: ${flipped.n.map((x) => x.toFixed(5))}`);
  await page.click('#undo');
  const unflipped = await facts(target.f);
  check(unflipped.n[2] < -0.99999 && Math.abs(unflipped.lo) < 1e-4, `Undo takes the turn back, the side still flat on the bed: ${unflipped.n.map((x) => x.toFixed(5))}`);
  await page.click('#undo');
  const unlaid = await facts(target.f);
  check(before.n.every((x, i) => Math.abs(x - unlaid.n[i]) < 1e-5), `and Undo again the lay flat: ${unlaid.n.map((x) => x.toFixed(5))}`);
  await page.click('#redo');
  await page.click('#redo');
  const both = await facts(target.f);
  check(Math.abs(both.n[2] - flipped.n[2]) < 1e-5 && Math.abs(both.n[1] - flipped.n[1]) < 1e-5, `and Redo twice does both again, in order: ${both.n.map((x) => x.toFixed(5))}`);
}
