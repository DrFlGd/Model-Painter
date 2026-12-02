import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { emojiIndex, colorEmojiSvg, setEmojiReader, withSize, emojiName } from '../src/vendor/emoji.ts';
import { setSymbolReader, symbolIndex, symbolShapes } from '../src/vendor/symbols.ts';
import { parseSvg } from '../src/vendor/svg.ts';

const pub = (path: string) => new URL(`../public/${path}`, import.meta.url);
setEmojiReader(async (file) => readFileSync(pub(`emoji/${file}`), 'utf8'));
setSymbolReader(async (file) => readFileSync(pub(`icons/${file}`), 'utf8'));

test('emoji: 1,915 in colour with skin tones and 1,884 outlines, with names and tags', async () => {
  const colour = await emojiIndex('colour');
  assert.equal(colour.length, 1915);
  const wave = colour.find((e) => e.name === 'waving hand')!;
  assert.ok(wave.tones && wave.tags.includes('wave'));
  const plain = await colorEmojiSvg(wave.id), dark = await colorEmojiSvg(wave.id, 5);
  assert.ok(plain?.startsWith('<svg') && dark?.startsWith('<svg') && plain !== dark, 'a skin tone draws differently');
  assert.equal(emojiName(wave, 2), 'waving hand (medium-light skin tone)');
  assert.match(withSize(plain!, 512), /^<svg width="512" height="512"/);
  const flag = colour.find((e) => e.category === 'Emoji: flags')!;
  assert.ok((await colorEmojiSvg(flag.id))?.includes('<svg'));
  // every category file there
  const files = new Set(readdirSync(pub('emoji/noto-color')));
  for (const e of colour.filter((x) => x.tones).slice(0, 3)) assert.ok(await colorEmojiSvg(e.id, 3));
  assert.ok(files.has('index.json') && files.size === 21);

  const outlines = await emojiIndex('outline');
  assert.equal(outlines.length, 1884);
  assert.ok(outlines.every((e) => e.id.startsWith('noto:')));
  const heart = outlines.find((e) => e.name === 'red heart')!;
  const shapes = await symbolShapes(heart.id, 20);
  assert.ok(shapes.length && shapes.every((s) => s.contours.length));
  // the icon picker lists the icons only; the emoji picker the outlines
  const icons = await symbolIndex();
  assert.ok(icons.length > 1000 && !icons.some((s) => s.id.startsWith('noto:')));
});

test('emoji: their licences are shipped and named in NOTICE.txt', () => {
  const notice = readFileSync(pub('NOTICE.txt'), 'utf8');
  for (const f of ['NOTO-EMOJI-LICENSE.txt', 'NOTO-COLOR-EMOJI-LICENSE.txt', 'APACHE-2.0.txt', 'REGION-FLAGS-LICENSE.txt', 'EMOJIBASE-LICENSE.txt']) {
    assert.ok(readFileSync(pub(`emoji/${f}`), 'utf8').length > 500, f);
    assert.ok(notice.includes(`emoji/${f}`), `NOTICE.txt names ${f}`);
  }
  assert.match(readFileSync(pub('emoji/NOTO-EMOJI-LICENSE.txt'), 'utf8'), /SIL Open Font License/);
  assert.match(readFileSync(pub('emoji/APACHE-2.0.txt'), 'utf8'), /Apache License/);
  assert.match(readFileSync(pub('emoji/EMOJIBASE-LICENSE.txt'), 'utf8'), /MIT License/);
});

test('emoji: the colour SVGs have no filled shapes the vector reader could use alone, so they are drawn as pictures', async () => {
  // gradients are what parseSvg leaves out: a colour emoji goes through Prepare image instead
  const svg = (await colorEmojiSvg('noto-color:1f600'))!;
  assert.ok(/Gradient/.test(svg));
  assert.ok(parseSvg(svg).shapes.length > 0);
});
