// The emoji picker: Print Factory's (packages/shell/src/emoji-picker.ts in
// DrFlGd/print-factory, MIT), ported to this app's markup, without the 3D
// renders. Google's Noto emoji in colour, with skin tones, or as one-colour
// outlines; search over names and tags, a category list, pages of 160. Loaded
// the first time it is opened, with the emoji data (public/emoji), so neither
// is in the page's main script.

import { emojiIndex, colorEmojiSvg, emojiName, withSize, SKIN_TONES, type EmojiInfo, type EmojiStyle } from '../vendor/emoji.ts';
import { symbolSvg } from '../vendor/symbols.ts';
import type { Raster } from '../vendor/trace.ts';
import { dialog, h } from './prepare-image.ts';

export type PickedEmoji =
  | { style: 'colour'; id: string; name: string; svg: string }
  | { style: 'outline'; id: string; name: string };

const TONE_SWATCH = ['#ffc83d', '#f7d7c4', '#d8b094', '#bb9167', '#8e562e', '#613d30'];
let lastStyle: EmojiStyle = 'colour';
let lastTone = 0;

/** A colour emoji drawn at `px` across, as RGBA, for Prepare image. */
export async function emojiRaster(svg: string, px = 512): Promise<Raster> {
  const url = URL.createObjectURL(new Blob([withSize(svg, px)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || px;
    c.height = img.naturalHeight || px;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    return { width: d.width, height: d.height, data: d.data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Opens the picker. Resolves with the emoji chosen, or null when closed without one. */
export function pickEmoji(): Promise<PickedEmoji | null> {
  return new Promise((resolve) => {
    let answer: PickedEmoji | null = null;
    let style: EmojiStyle = lastStyle;
    let tone = lastTone;
    const d = dialog('Choose an emoji', true, () => resolve(answer));
    const styles = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Emoji style' });
    const styleButtons = (['colour', 'outline'] as const).map((s) => {
      const b = h('button', { type: 'button', 'data-style': s, title: s === 'colour' ? 'Noto Color Emoji: Prepare image turns it into filament colours' : 'Noto Emoji outlines: one colour, stamped like an icon' }, s === 'colour' ? 'Colour' : 'One colour');
      b.addEventListener('click', () => { style = s; void reload(); });
      styles.append(b);
      return b;
    });
    const tones = h('div', { class: 'emoji-tones', role: 'group', 'aria-label': 'Skin tone' });
    const toneButtons = SKIN_TONES.map((label, i) => {
      const b = h('button', { type: 'button', class: 'emoji-tone', title: `${label} skin tone`, 'aria-label': `${label} skin tone`, style: { background: TONE_SWATCH[i] } });
      b.addEventListener('click', () => { tone = i; lastTone = i; paintTones(); render(); });
      tones.append(b);
      return b;
    });
    const search = h('input', { type: 'search', class: 'font-search', placeholder: 'Search emoji: thumbs up, heart, dog…', 'aria-label': 'Search emoji' });
    const cats = h('select', { 'aria-label': 'Category' });
    const grid = h('div', { class: 'symbol-grid emoji-grid' });
    const note = h('p', { class: 'small error-text', role: 'alert' });
    d.body.append(h('div', { class: 'font-toolbar' }, styles, search, cats, tones), note, grid);
    d.footer.append(h('span', { class: 'small muted grow' }, 'Google Noto emoji: colour artwork Apache 2.0, outlines OFL 1.1, flags public domain; names from emojibase (MIT).'));

    let all: EmojiInfo[] = [];
    let list: EmojiInfo[] = [];
    let shown = 0;
    const PAGE = 160;
    const more = h('button', { type: 'button', class: 'symbol-more', onclick: () => page() }, 'Show more');

    function paintTones() {
      toneButtons.forEach((b, i) => { b.classList.toggle('active', i === tone); b.setAttribute('aria-pressed', String(i === tone)); });
      tones.classList.toggle('hidden', style !== 'colour');
    }

    async function choose(e: EmojiInfo) {
      if (style === 'outline') { answer = { style, id: e.id, name: e.name }; lastStyle = style; d.close(); return; }
      const t = e.tones ? tone : 0;
      grid.setAttribute('aria-busy', 'true');
      const svg = await colorEmojiSvg(e.id, t).catch(() => null);
      grid.removeAttribute('aria-busy');
      if (!svg) { note.textContent = `${e.name} could not be loaded.`; return; }
      answer = { style, id: e.id, name: emojiName(e, t), svg };
      lastStyle = style;
      d.close();
    }

    function page() {
      more.remove();
      const slice = list.slice(shown, shown + PAGE);
      shown += slice.length;
      const s = style, t = tone;
      for (const e of slice) {
        const b = h('button', { type: 'button', class: 'symbol-cell emoji-cell', title: e.name, 'aria-label': e.name, 'data-id': e.id }, h('span', { class: 'skeleton' }));
        b.addEventListener('click', () => void choose(e));
        grid.append(b);
        if (s === 'colour') {
          void colorEmojiSvg(e.id, e.tones ? t : 0).then((svg) => {
            if (!svg || s !== style) return;
            b.replaceChildren(h('img', { alt: '', width: 34, height: 34, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }));
          });
        } else {
          void symbolSvg(e.id).then((svg) => {
            if (!svg || s !== style) return;
            const span = h('span', { class: 'symbol-preview', style: { width: '30px', height: '30px' } });
            span.innerHTML = svg;
            b.replaceChildren(span);
          });
        }
      }
      if (shown < list.length) grid.after(more);
    }

    function render() {
      const q = search.value.trim().toLowerCase();
      const c = cats.value;
      list = all.filter((s) => (!c || s.category === c) && (!q || s.name.includes(q) || s.tags.some((t) => String(t).toLowerCase().includes(q))));
      grid.replaceChildren();
      shown = 0;
      if (!list.length) grid.append(h('p', { class: 'muted' }, 'No emoji match.'));
      page();
    }

    async function reload() {
      for (const b of styleButtons) b.classList.toggle('active', b.dataset.style === style);
      paintTones();
      try {
        all = await emojiIndex(style);
        note.textContent = '';
      } catch (err) {
        note.textContent = `The emoji could not be loaded: ${err instanceof Error ? err.message : String(err)}`;
        return;
      }
      const keep = cats.value;
      const names = [...new Set(all.map((s) => s.category))];
      cats.replaceChildren(h('option', { value: '' }, 'All categories'), ...names.map((n) => h('option', { value: n }, n.replace(/^Emoji: /, ''))));
      cats.value = names.includes(keep) ? keep : '';
      render();
    }

    search.addEventListener('input', render);
    cats.addEventListener('change', render);
    void reload();
    setTimeout(() => search.focus(), 0);
  });
}
