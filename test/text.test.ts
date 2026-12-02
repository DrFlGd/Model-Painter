import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { area, bounds, pointInside, signedArea } from '../src/vendor/contour.ts';
import { DEFAULT_FONT, FALLBACK_FONT, FONTS, arcText, layoutText, loadFont, registerFont, setFontReader, sizeForCapHeight, text } from '../src/vendor/text.ts';
import { symbolIndex, symbolShapes, setSymbolReader, registerSymbol } from '../src/vendor/symbols.ts';
import { TEXT_DEFAULTS, outlineContours, textContours, textStamp } from '../src/core/text-stamp.ts';

const fontFile = (file: string) => new URL(`../public/fonts/${file}`, import.meta.url);
setFontReader(async (file) => { const b = readFileSync(fontFile(file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
setSymbolReader(async (file) => readFileSync(new URL(`../public/icons/${file}`, import.meta.url), 'utf8'));

const close = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not within ${tol} of ${b}`);

test('every bundled font is in public/fonts with its licence, OFL or Apache', () => {
  assert.ok(FONTS.length > 40);
  assert.ok(FONTS.some((f) => f.id === DEFAULT_FONT) && FONTS.some((f) => f.id === FALLBACK_FONT));
  assert.equal(new Set(FONTS.map((f) => f.id)).size, FONTS.length);
  for (const f of FONTS) {
    assert.ok(['OFL-1.1', 'Apache-2.0'].includes(f.license), f.id);
    assert.ok(existsSync(fontFile(f.file)), f.file);
    assert.ok(readFileSync(fontFile(f.licenseFile), 'utf8').length > 1000, f.licenseFile);
  }
});

test('letter height is the height of a capital', async () => {
  const font = await loadFont(DEFAULT_FONT);
  const l = layoutText(font, 'H', { capHeight: 10 });
  close(l.bounds.maxY - l.bounds.minY, 10, 0.1, 'H');
  close(l.bounds.minY, 0, 0.05, 'baseline');
  close(l.size, sizeForCapHeight(font, 10), 1e-9);
  close(l.capHeight, 10, 1e-9);
  // the em is bigger than the capital, which is what the old canvas text sized by
  assert.ok(l.size > 12);
});

test('an O keeps its counter as a hole, the outer edge counter-clockwise', async () => {
  const l = layoutText(await loadFont(DEFAULT_FONT), 'O', { capHeight: 10 });
  assert.equal(l.contours.length, 2);
  const [a, b] = l.contours.map(signedArea);
  assert.ok(Math.max(a, b) > 0 && Math.min(a, b) < 0);
  const r = l.bounds;
  assert.equal(pointInside(l.contours, (r.minX + r.maxX) / 2, (r.minY + r.maxY) / 2), false);
});

test('lines stack downwards and align left, centre or right of x = 0', async () => {
  const font = await loadFont('inter');
  const c = layoutText(font, 'AB\nAB', { size: 10, align: 'center' });
  assert.equal(c.lines, 2);
  assert.ok(Math.abs(c.bounds.minX + c.bounds.maxX) < 1);
  assert.ok(c.bounds.minY < -10);
  const tight = layoutText(font, 'AB\nAB', { size: 10, lineHeight: 1 });
  const loose = layoutText(font, 'AB\nAB', { size: 10, lineHeight: 2 });
  close((tight.bounds.minY - loose.bounds.minY), 10, 0.01, 'line spacing');
  assert.ok(layoutText(font, 'AB', { size: 10, align: 'left' }).bounds.minX >= -0.5);
  assert.ok(layoutText(font, 'AB', { size: 10, align: 'right' }).bounds.maxX <= 0.5);
});

test('letter spacing widens a line by the spacing between each pair', async () => {
  const font = await loadFont(DEFAULT_FONT);
  const a = layoutText(font, 'ABC', { size: 10 });
  const b = layoutText(font, 'ABC', { size: 10, letterSpacing: 2 });
  close(b.bounds.maxX - b.bounds.minX, a.bounds.maxX - a.bounds.minX + 4, 0.05, 'width');
});

test('characters the font lacks come from the fallback; the rest are reported', async () => {
  const l = await text('bebas-neue', 'Ωж\u{1F600}', { size: 10 });
  assert.equal(l.glyphs.filter((g) => g.contours.length).length, 2);
  assert.deepEqual(l.missing, ['\u{1F600}']);
  assert.deepEqual((await text(DEFAULT_FONT, '', { size: 10 })).contours, []);
});

test('every bundled font loads and draws', async () => {
  for (const f of FONTS) {
    const l = layoutText(await loadFont(f.id), f.category === 'pixel' ? 'A' : 'Ag', { size: 10 });
    assert.ok(l.contours.length > 0, f.id);
    assert.ok(bounds(l.contours).maxX - bounds(l.contours).minX > 2, f.id);
    assert.ok(area(l.contours) > 0, f.id);
  }
});

test('a font file of the user’s own registers and lays out; anything else is refused', () => {
  const { id, font, info } = registerFont(readFileSync(fontFile('anton.ttf')), 'My Anton');
  assert.ok(id.startsWith('custom:'));
  assert.equal(info.label, 'My Anton');
  assert.ok(layoutText(font, 'X', { size: 5 }).contours.length > 0);
  assert.throws(() => registerFont(new TextEncoder().encode('not a font at all')));
});

test('on an arc each letter stands on the circle, turned to it, reading round it', async () => {
  const font = await loadFont(DEFAULT_FONT);
  const l = layoutText(font, 'IIIII', { capHeight: 5, letterSpacing: 3 });
  const R = 20;
  // over the top: each I spans the radii R..R+5 and the letters run clockwise from left to right
  const top = arcText(l, R, 'top');
  assert.equal(top.length, 5);
  let lastAngle = Infinity;
  for (const c of top) {
    let rMin = Infinity, rMax = 0, sx = 0, sy = 0;
    for (let i = 0; i < c.length; i += 2) { const r = Math.hypot(c[i], c[i + 1]); rMin = Math.min(rMin, r); rMax = Math.max(rMax, r); sx += c[i]; sy += c[i + 1]; }
    close(rMin, R, 0.15, 'foot');
    close(rMax, R + 5, 0.3, 'top');
    const angle = Math.atan2(sy, sx);
    assert.ok(angle < lastAngle, 'clockwise left to right');
    lastAngle = angle;
  }
  // the middle letter is at the top
  const mid = top[2];
  let sx = 0, sy = 0;
  for (let i = 0; i < mid.length; i += 2) { sx += mid[i]; sy += mid[i + 1]; }
  close(Math.atan2(sy, sx), Math.PI / 2, 0.01, 'middle letter');
  // under the bottom: the capital tops on the circle, feet outside it, reading anticlockwise
  const bottom = arcText(l, R, 'bottom');
  let lastB = -Infinity;
  for (const c of bottom) {
    let rMin = Infinity, rMax = 0, sx2 = 0, sy2 = 0;
    for (let i = 0; i < c.length; i += 2) { const r = Math.hypot(c[i], c[i + 1]); rMin = Math.min(rMin, r); rMax = Math.max(rMax, r); sx2 += c[i]; sy2 += c[i + 1]; }
    close(rMin, R, 0.15, 'cap line');
    close(rMax, R + 5, 0.3, 'foot');
    assert.ok(sy2 < 0);
    const angle = Math.atan2(sy2, sx2);
    assert.ok(angle > lastB, 'anticlockwise left to right');
    lastB = angle;
  }
  // the outlines keep their area (a rotation)
  close(area(top), area(l.contours), 1e-6, 'area');
});

test('a curve reports how far round the circle the text goes; a second line sits inside the first', async () => {
  const font = await loadFont(DEFAULT_FONT);
  const s = { ...TEXT_DEFAULTS, text: 'ABCDEF', curve: 'top' as const, radius: 15 };
  const one = textContours(font, s);
  const straight = layoutText(font, s.text, { capHeight: s.capHeight });
  close(one.turn, ((straight.glyphs.at(-1)!.x + straight.glyphs.at(-1)!.advance - straight.glyphs[0].x) / 15) * (180 / Math.PI), 1e-6, 'turn');
  const two = textContours(font, { ...s, text: 'AB\nAB' });
  const radii = two.contours.map((c) => { let r = Infinity; for (let i = 0; i < c.length; i += 2) r = Math.min(r, Math.hypot(c[i], c[i + 1])); return r; });
  assert.ok(Math.min(...radii) < 15 - 8, 'the second line is a line pitch further in');
});

test('an outline grows the letters by its width; a bubble also fills their holes', async () => {
  const font = await loadFont(DEFAULT_FONT);
  const o = layoutText(font, 'O', { capHeight: 10 }).contours;
  const ring = await outlineContours(o, 1);
  const b0 = bounds(o), b1 = bounds(ring);
  close(b1.maxX - b1.minX, b0.maxX - b0.minX + 2, 0.02, 'width');
  close(b1.maxY - b1.minY, b0.maxY - b0.minY + 2, 0.02, 'height');
  assert.ok(area(ring) > area(o));
  // the O's counter is wider than 2 mm, so the outline keeps a smaller hole
  assert.equal(ring.length, 2);
  assert.ok(ring.some((c) => signedArea(c) < 0));
  const bubble = await outlineContours(o, 1, true, 2);
  assert.equal(bubble.length, 1);
  assert.ok(signedArea(bubble[0]) > 0);
  const cx = (b0.minX + b0.maxX) / 2, cy = (b0.minY + b0.maxY) / 2;
  assert.equal(pointInside(ring, cx, cy), false);
  assert.equal(pointInside(bubble, cx, cy), true);
  assert.deepEqual(await outlineContours(o, 0), []);
});

test('a bubble round a word is one piece under all its letters', async () => {
  const font = await loadFont(DEFAULT_FONT);
  const s = { ...TEXT_DEFAULTS, text: 'HI YOU', outline: 'bubble' as const, outlineWidth: 1 };
  const t = await textStamp(font, s);
  assert.equal(t.outline.length, 1);
  for (const c of t.letters) for (let i = 0; i < c.length; i += 2) assert.ok(pointInside(t.outline, c[i], c[i + 1]), 'every letter inside the bubble');
  const lb = bounds(t.letters), ob = bounds(t.outline);
  assert.ok(ob.minX < lb.minX - 0.9 && ob.maxX > lb.maxX + 0.9 && ob.minY < lb.minY - 0.9 && ob.maxY > lb.maxY + 0.9);
  const around = await textStamp(font, { ...s, outline: 'around' });
  assert.ok(around.outline.length > 1, 'around the letters, separate letters stay apart');
  assert.deepEqual((await textStamp(font, { ...s, outline: 'none' })).outline, []);
});

test('icons: Tabler and Phosphor are listed and come out in mm, centred', async () => {
  const index = await symbolIndex();
  assert.ok(index.length > 900);
  assert.ok(index.some((s) => s.id === 'tabler:heart') && index.some((s) => s.id.startsWith('phosphor:')));
  const heart = await symbolShapes('tabler:heart', 20);
  const b = bounds(heart.flatMap((s) => s.contours));
  close(Math.max(b.maxX - b.minX, b.maxY - b.minY), 20, 1e-6, 'size');
  close(b.minX + b.maxX, 0, 1e-6, 'centred x');
  close(b.minY + b.maxY, 0, 1e-6, 'centred y');
  const hand = await symbolShapes(index.find((s) => s.id.startsWith('phosphor:'))!.id, 10);
  assert.ok(hand.length > 0 && area(hand.flatMap((s) => s.contours)) > 5);
  const own = registerSymbol('<svg viewBox="0 0 10 10"><rect x="0" y="0" width="10" height="5"/></svg>', 'bar');
  const bar = await symbolShapes(own.id, 30);
  const bb = bounds(bar[0].contours);
  close(bb.maxX - bb.minX, 30, 1e-6, 'custom width');
  close(bb.maxY - bb.minY, 15, 1e-6, 'custom height');
  assert.throws(() => registerSymbol('<svg><path d="M0 0L10 10" fill="none" stroke="black"/></svg>'));
});
