// One tool holds the view at a time, in the built app (called from smoke.mjs): the rings of Rotate in the view go
// down when another tool is taken up (Measure, Lay flat, a select mode, Section, a Paint tool), when the workspace
// changes and with Escape; holding Space to move the view leaves them up; and taking them up puts Measure down.

const goTab = async (page, t) => {
  await page.click(`#tabs button[data-tab="${t}"]`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
};

export async function smokeRings({ page, check, open }) {
  await open(['cube.obj']);
  await goTab(page, 'model');
  const rings = () => page.evaluate(() => ({
    up: window.modelPainter.smarts.orient.free,
    pressed: document.getElementById('turn-free').getAttribute('aria-pressed'),
    helper: !!window.modelPainter.stage.extras.children.find((c) => c.isTransformControlsGizmo || c.type === 'TransformControlsRoot' || c.children?.some((x) => x.isTransformControlsGizmo)),
  }));
  const up = async () => {
    await page.evaluate(() => { if (!window.modelPainter.smarts.orient.free) document.getElementById('turn-free').click(); });
    return (await rings()).up;
  };
  const down = (r) => !r.up && r.pressed === 'false';

  // Space held to move the view, and let go: the rings stay
  check(await up(), 'Rotate in the view puts the rings up');
  await page.mouse.move(700, 400);
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  check((await rings()).up, 'holding Space to move the view leaves them up');

  const cases = [
    ['Escape', async () => { await page.keyboard.press('Escape'); }, async () => {}],
    ['Measure', () => page.click('#view-measure'), async () => { await page.keyboard.press('Escape'); }],
    ['Lay flat', () => page.click('#rail-lay-flat'), async () => { await page.keyboard.press('Escape'); }],
    ['a select mode', () => page.click('#rail-select-surface'), () => page.click('#rail-select-surface')],
    ['Section', () => page.click('#aid-section'), () => page.click('#aid-section')],
    ['another workspace', () => goTab(page, 'print'), () => goTab(page, 'model')],
  ];
  for (const [name, take, putBack] of cases) {
    check(await up(), `the rings are up before ${name}`);
    await take();
    // (Select gets the model ready first, a frame later)
    await page.waitForFunction(() => !window.modelPainter.smarts.orient.free, null, { timeout: 5000 }).catch(() => {});
    const r = await rings();
    check(down(r), `${name} puts the rings down: ${JSON.stringify(r)}`);
    await putBack();
  }
  // a Paint tool: the rings up from the Rotate popover on Paint, then the bucket taken up
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.evaluate(() => document.getElementById('pop-turn-free').click());
  check((await rings()).up, 'the Rotate popover puts the rings up on Paint too');
  await page.click('#paint-tools button[data-tool="bucket"]');
  check(down(await rings()), 'a Paint tool taken up puts the rings down');
  await goTab(page, 'model');
  // the other way round: the rings taken up put Measure down
  await page.click('#view-measure');
  check(await page.evaluate(() => window.modelPainter.measurer.active), 'Measure is up');
  check(await up(), 'the rings go up over it');
  check(!(await page.evaluate(() => window.modelPainter.measurer.active)), 'and Measure goes down');
  await page.keyboard.press('Escape');
  check(down(await rings()), 'Escape puts them down');
}
