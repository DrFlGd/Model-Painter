// The font picker: Print Factory's (packages/shell/src/font-picker.ts in
// DrFlGd/print-factory, MIT), ported to this app's markup. Every bundled font
// previewed with the person's own text, grouped by style, searchable, with a
// filter for fonts that print well small, and a button to use a font file of
// their own. Previews load as they scroll into view, so opening the picker
// does not download every font.

import { FONT_CATEGORIES, FONTS, customFonts, fontInfo, layoutText, loadFont, registerFont, type FontInfo } from '../vendor/text.ts';
import { dialog, h } from './prepare-image.ts';

const CATEGORY_LABELS: Record<string, string> = {
  custom: 'Your fonts',
  sans: 'Sans serif',
  rounded: 'Rounded',
  condensed: 'Condensed',
  display: 'Display',
  serif: 'Serif',
  stencil: 'Stencil',
  tech: 'Techno',
  pixel: 'Pixel',
  script: 'Script',
  handwriting: 'Handwriting',
  typewriter: 'Typewriter',
  mono: 'Monospace',
  novelty: 'Novelty',
};

/** An SVG of `text` in the font, height fixed, width as the text needs. */
export async function fontPreview(id: string, text: string, height = 28): Promise<SVGSVGElement> {
  const font = await loadFont(id);
  const l = layoutText(font, text || 'Aa', { size: 10, align: 'left', tolerance: 0.05 });
  const b = l.bounds;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const w = Math.max(1, b.maxX - b.minX);
  const hh = Math.max(1, b.maxY - b.minY);
  const pad = 0.5;
  svg.setAttribute('viewBox', `${b.minX - pad} ${-b.maxY - pad} ${w + pad * 2} ${hh + pad * 2}`);
  svg.setAttribute('height', String(height));
  svg.setAttribute('width', String(Math.min(600, (height * (w + pad * 2)) / (hh + pad * 2))));
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', l.contours.map((c) => 'M' + c.map((v, i) => (i % 2 ? (-v).toFixed(2) : v.toFixed(2))).join(' ') + 'Z').join(''));
  p.setAttribute('fill', 'currentColor');
  svg.appendChild(p);
  return svg;
}

export function fontLabel(id: string): string {
  return fontInfo(id)?.label ?? id;
}

/** Opens the picker. Resolves with the font chosen, or null when closed without one. */
export function pickFont(current: string, sample: string): Promise<string | null> {
  return new Promise((resolve) => {
    let chosen: string | null = null;
    const d = dialog('Choose a font', true, () => resolve(chosen));
    const search = h('input', { type: 'search', class: 'font-search', placeholder: 'Search fonts', 'aria-label': 'Search fonts' });
    const sampleInput = h('input', { type: 'text', value: sample.split('\n').find((l) => l.trim()) || 'Model Workshop', 'aria-label': 'Preview text' });
    const signOnly = h('input', { type: 'checkbox' });
    const alertRow = h('p', { class: 'small error-text', role: 'alert' });
    const file = h('input', { type: 'file', accept: '.ttf,.otf,.woff,font/ttf,font/otf,font/woff' });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try {
        const { id } = registerFont(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.[^.]+$/, ''));
        chosen = id;
        d.close();
      } catch {
        alertRow.textContent = `${f.name} is not a font file this app can read (TTF, OTF or WOFF).`;
      }
    });
    const upload = h('label', { class: 'btn file-btn', title: 'A TTF, OTF or WOFF font file' }, file, 'Use a font file…');
    const grid = h('div', { class: 'font-grid' });
    d.body.append(
      h('div', { class: 'font-toolbar' }, search, sampleInput, h('label', { class: 'check' }, signOnly, h('span', null, 'Good for small letters')), upload),
      alertRow,
      grid,
    );

    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const card = e.target as HTMLElement;
          observer.unobserve(card);
          void renderPreview(card);
        }
      },
      { root: d.body, rootMargin: '200px' },
    );

    async function renderPreview(card: HTMLElement) {
      const slot = card.querySelector('.font-sample')!;
      try {
        slot.replaceChildren(await fontPreview(card.dataset.id!, sampleInput.value, 30));
      } catch {
        slot.textContent = 'Preview unavailable';
      }
    }

    function card(f: FontInfo) {
      const selected = f.id === current;
      return h('button', {
        type: 'button', class: `font-card ${selected ? 'selected' : ''}`, 'data-id': f.id, 'aria-pressed': String(selected),
        title: f.license === 'user-supplied' ? 'A font file of your own' : `${f.label}, ${f.license}`,
        onclick: () => { chosen = f.id; d.close(); },
      },
      h('span', { class: 'font-sample' }, h('span', { class: 'skeleton' })),
      h('span', { class: 'font-name' }, f.label, h('small', null, f.license === 'user-supplied' ? 'your file' : f.license)));
    }

    function render() {
      observer.disconnect();
      grid.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const all = [...customFonts(), ...FONTS];
      for (const cat of ['custom', ...FONT_CATEGORIES]) {
        const label = (CATEGORY_LABELS[cat] ?? cat).toLowerCase();
        const list = all.filter((f) => f.category === cat && (!signOnly.checked || f.sign || cat === 'custom') && (!q || f.label.toLowerCase().includes(q) || cat.includes(q) || label.includes(q)));
        if (!list.length) continue;
        grid.append(h('h3', { class: 'font-cat' }, CATEGORY_LABELS[cat] ?? cat));
        for (const f of list) {
          const c = card(f);
          grid.append(c);
          observer.observe(c);
        }
      }
      if (!grid.childElementCount) grid.append(h('p', { class: 'muted' }, 'No fonts match.'));
    }
    search.addEventListener('input', render);
    signOnly.addEventListener('change', render);
    let t = 0;
    sampleInput.addEventListener('input', () => {
      clearTimeout(t);
      t = window.setTimeout(() => grid.querySelectorAll<HTMLElement>('.font-card').forEach((c) => c.getBoundingClientRect().top < window.innerHeight + 200 && void renderPreview(c)), 250);
    });
    render();
    setTimeout(() => search.focus(), 0);
  });
}
