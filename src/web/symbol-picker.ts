// The icon picker: Print Factory's symbol picker (packages/shell/src/symbol-picker.ts
// in DrFlGd/print-factory, MIT), ported to this app's markup. The bundled icons
// (Tabler's filled set and Phosphor's hands, both MIT) by category, searchable
// by name and tag. Previews are the icons' own SVG, so the grid is cheap to draw.

import { symbolIndex, symbolShapes, symbolSvg, type SymbolInfo } from '../vendor/symbols.ts';
import { dialog, h } from './prepare-image.ts';

export { symbolShapes };

export async function symbolPreview(id: string, size = 28): Promise<HTMLElement> {
  const svg = await symbolSvg(id);
  const span = h('span', { class: 'symbol-preview', style: { width: `${size}px`, height: `${size}px` } });
  if (svg) span.innerHTML = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  return span;
}

/** Opens the picker. Resolves with the icon chosen (its id and name), or null when closed without one. */
export function pickSymbol(current: string): Promise<{ id: string; name: string } | null> {
  return new Promise((resolve) => {
    let chosen: { id: string; name: string } | null = null;
    const d = dialog('Choose an icon', true, () => resolve(chosen));
    const search = h('input', { type: 'search', class: 'font-search', placeholder: 'Search 1,000 icons: heart, star, hand…', 'aria-label': 'Search icons' });
    const cats = h('select', { 'aria-label': 'Category' });
    const grid = h('div', { class: 'symbol-grid' });
    const note = h('p', { class: 'small error-text', role: 'alert' });
    d.body.append(h('div', { class: 'font-toolbar' }, search, cats), note, grid);
    d.footer.append(h('span', { class: 'small muted grow' }, 'Tabler Icons and Phosphor Icons, MIT licence.'));
    let all: SymbolInfo[] = [];
    let shown = 0;
    const PAGE = 240;
    let list: SymbolInfo[] = [];
    const more = h('button', { type: 'button', class: 'symbol-more', onclick: () => page() }, 'Show more');

    function page() {
      more.remove();
      const slice = list.slice(shown, shown + PAGE);
      shown += slice.length;
      for (const s of slice) {
        const b = h('button', {
          type: 'button', class: `symbol-cell ${s.id === current ? 'selected' : ''}`, title: s.name, 'aria-label': s.name, 'data-id': s.id,
          onclick: () => { chosen = { id: s.id, name: s.name }; d.close(); },
        }, h('span', { class: 'skeleton' }));
        grid.append(b);
        void symbolPreview(s.id, 30).then((el) => b.replaceChildren(el));
      }
      if (shown < list.length) grid.after(more);
    }
    function render() {
      const q = search.value.trim().toLowerCase();
      const c = cats.value;
      list = all.filter((s) => (!c || s.category === c) && (!q || s.name.includes(q) || s.tags.some((t) => String(t).includes(q))));
      grid.replaceChildren();
      shown = 0;
      if (!list.length) grid.append(h('p', { class: 'muted' }, 'No icons match.'));
      page();
    }
    symbolIndex().then((idx) => {
      all = idx;
      const names = [...new Set(idx.map((s) => s.category))].sort();
      cats.replaceChildren(h('option', { value: '' }, 'All categories'), ...names.map((n) => h('option', { value: n }, n)));
      render();
    }, (err) => { note.textContent = `The icons could not be loaded: ${err instanceof Error ? err.message : String(err)}`; });
    search.addEventListener('input', render);
    cats.addEventListener('change', render);
    setTimeout(() => search.focus(), 0);
  });
}
