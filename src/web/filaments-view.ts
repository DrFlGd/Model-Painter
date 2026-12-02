// The Filaments dialog: My filaments (the ones the person owns, typed in,
// added from the catalogue, or read from Bambu Studio and OrcaSlicer
// presets), All filaments (the catalogue of many brands, searched and
// filtered), Match (the palette snapped to the nearest owned filament, or
// catalogue filament, with ΔE shown; their names go into the 3MF), and the
// Shopping list (catalogue filaments for the colours no owned filament comes
// close to, copied or saved as text or CSV).

import { dialog, h, hex } from './prepare-image.ts';
import { desktop } from './desktop.ts';
import { loadCatalogue, loadFilaments, pickPresets, saveFilaments, slicerPresets } from './filament-store.ts';
import {
  cleanFilament, closeness, FAMILIES, FLAGS, filamentLabel, filterCatalogue, materialFamily, mergeFilaments, nearest, shoppingCsv, shoppingList, shoppingText, snapPalette,
  type Catalogue, type CatalogueEntry, type Family, type Filament, type ShoppingOptions,
} from '../core/filaments.ts';
import { parseHex, type RGB } from '../core/colour.ts';

export interface FilamentsHost {
  palette(): RGB[];
  names(): string[];
  /** colours painted somewhere (0-based), or null when nothing is painted */
  used(): Set<number> | null;
  /** takes a new palette (same number of colours, so the paint stays as it is) */
  setPalette(colours: RGB[], names: string[]): void;
  status(text: string): void;
  /** saves a file the person names (desktop: a save dialog; browser: a download) */
  save(name: string, data: Uint8Array): Promise<boolean>;
}

export type FilamentsTab = 'mine' | 'all' | 'match' | 'shop';

const TABS: [FilamentsTab, string][] = [['mine', 'My filaments'], ['all', 'All filaments'], ['match', 'Match the palette'], ['shop', 'Shopping list']];
const SHOP_KEY = 'model-painter-shopping';

const dE = (v: number) => `ΔE ${v.toFixed(1)}`;
const swatch = (colour: string, title = '') => h('i', { class: 'fil-swatch', style: { background: colour }, title });

let mineCache: Filament[] | null = null;
/** My filaments (read once, then kept here as they change). */
export async function myFilaments(): Promise<Filament[]> {
  return (mineCache ??= await loadFilaments());
}

async function keep(list: Filament[], host: FilamentsHost) {
  mineCache = list;
  try { await saveFilaments(list); } catch (e) { host.status(`My filaments couldn't be saved: ${(e as Error).message}`); }
}

async function copy(text: string, host: FilamentsHost, what: string) {
  try { await navigator.clipboard.writeText(text); host.status(`${what} copied.`); } catch { host.status(`${what} couldn't be copied: the browser didn't allow it.`); }
}

/** Opens the Filaments dialog on a tab. */
export async function openFilaments(host: FilamentsHost, start: FilamentsTab = 'mine'): Promise<void> {
  let tab = start;
  let mine = (await myFilaments()).slice();
  let catalogue: Catalogue | null = null;
  const d = dialog('Filaments', true, () => {});
  d.element.id = 'filaments-dialog';
  const nav = h('div', { class: 'segmented fil-tabs', role: 'tablist' });
  const page = h('div', { class: 'fil-page' });
  d.body.append(nav, page);
  const note = h('span', { class: 'small muted fil-credit' });
  d.footer.append(note, h('button', { type: 'button', onclick: () => d.close() }, 'Close'));
  const needCatalogue = async (): Promise<Catalogue | null> => {
    if (catalogue) return catalogue;
    page.replaceChildren(h('p', { class: 'muted' }, 'Reading the list of filaments…'));
    try { catalogue = await loadCatalogue(); } catch (e) { page.replaceChildren(h('p', { class: 'warn' }, (e as Error).message)); return null; }
    note.textContent = `All filaments: ${catalogue.entries.length.toLocaleString()} from ${catalogue.brands.length} brands, from SpoolmanDB (MIT)${catalogue.date ? `, ${catalogue.date}` : ''}.`;
    return catalogue;
  };
  const render = async () => {
    nav.replaceChildren(...TABS.map(([k, label]) => h('button', { type: 'button', role: 'tab', 'data-tab': k, class: k === tab ? 'active' : '', onclick: () => { tab = k; void render(); } }, label)));
    if (tab === 'mine') renderMine();
    else if (tab === 'all') { const c = await needCatalogue(); if (c && tab === 'all') renderAll(c); }
    else if (tab === 'match') { const c = await needCatalogue(); if (tab === 'match') renderMatch(c); }
    else { const c = await needCatalogue(); if (c && tab === 'shop') renderShop(c); }
  };

  // ---------- my filaments ----------
  let saveTimer = 0;
  const changed = () => { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void keep(mine, host), 300); };
  function renderMine() {
    const rows = mine.map((f, i) => {
      const set = (k: keyof Filament, v: string) => {
        const next = cleanFilament({ ...mine[i], [k]: v });
        if (!next) return;
        if (v === '' && (k === 'weight' || k === 'price' || k === 'notes')) delete next[k];
        mine[i] = next;
        changed();
      };
      const colour = h('input', { type: 'color', value: f.hex.toLowerCase(), 'aria-label': 'Colour', onchange: (e: Event) => set('hex', (e.target as HTMLInputElement).value) });
      const text = (k: 'brand' | 'material' | 'name' | 'notes', ph: string, list?: string) => h('input', { type: 'text', value: f[k] ?? '', placeholder: ph, list, 'aria-label': ph, onchange: (e: Event) => set(k, (e.target as HTMLInputElement).value) });
      const number = (k: 'weight' | 'price', ph: string) => h('input', { type: 'number', min: '0', step: k === 'weight' ? '10' : '0.01', value: f[k] === undefined ? '' : String(f[k]), placeholder: ph, 'aria-label': ph, onchange: (e: Event) => set(k, (e.target as HTMLInputElement).value) });
      return h('tr', null,
        h('td', null, colour), h('td', null, text('brand', 'Brand')), h('td', null, text('material', 'Material', 'fil-materials')), h('td', null, text('name', 'Name')),
        h('td', null, number('weight', 'g left')), h('td', null, number('price', 'Price')), h('td', null, text('notes', 'Notes')),
        h('td', null, h('button', { type: 'button', class: 'icon', title: 'Remove', 'aria-label': `Remove ${filamentLabel(f)}`, onclick: () => { mine.splice(i, 1); changed(); renderMine(); } }, '✕')));
    });
    const info = h('p', { class: 'small muted' });
    const add = () => { mine.push(cleanFilament({ brand: '', material: 'PLA', name: '', hex: '#808080' })!); changed(); renderMine(); };
    const brought = (r: { filaments: Filament[]; files: number; skipped: number } | null, from: string) => {
      if (!r) return;
      const m = mergeFilaments(mine, r.filaments);
      mine = m.list;
      changed();
      renderMine();
      host.status(`${m.added} filament${m.added === 1 ? '' : 's'} added from ${from} (${r.files} file${r.files === 1 ? '' : 's'} read${r.skipped ? `, ${r.skipped} not filament presets` : ''}${r.filaments.length - m.added ? `, ${r.filaments.length - m.added} you had already` : ''}).`);
    };
    page.replaceChildren(
      h('p', { class: 'small muted' }, 'The filaments you own. Match the palette snaps colours to these, and the Shopping list suggests what to buy for colours none of them comes close to. '
        + (desktop ? 'They are kept in the library folder.' : 'They are kept in this browser.')),
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'fil-add', onclick: add }, 'Add a filament'),
        desktop ? h('button', { type: 'button', id: 'fil-import-slicers', title: 'Reads the filament presets you made in Bambu Studio and OrcaSlicer (their user filament folders)', onclick: async () => { try { brought(await slicerPresets(), 'Bambu Studio and OrcaSlicer'); } catch (e) { host.status(`The slicers' presets couldn't be read: ${(e as Error).message}`); } } }, 'From Bambu Studio / OrcaSlicer') : null,
        h('button', { type: 'button', id: 'fil-import-file', title: 'A filament preset (.json) exported from Bambu Studio or OrcaSlicer, or from their user\\…\\filament folder', onclick: async () => brought(await pickPresets(), 'the preset files') }, 'Preset files…'),
        h('button', { type: 'button', onclick: () => { tab = 'all'; void render(); } }, 'Add from All filaments')),
      mine.length
        ? h('div', { class: 'fil-table-wrap' }, h('table', { class: 'fil-table', id: 'fil-mine' },
          h('thead', null, h('tr', null, ...['', 'Brand', 'Material', 'Name', 'Left (g)', 'Price', 'Notes', ''].map((t) => h('th', null, t)))), h('tbody', null, ...rows)))
        : h('p', { class: 'muted', id: 'fil-mine' }, 'None yet. Add the filaments you have, or read them from your slicer.'),
      h('datalist', { id: 'fil-materials' }, ...['PLA', 'PLA Matte', 'PLA Silk', 'PETG', 'ABS', 'ASA', 'TPU', 'PC', 'PA'].map((m) => h('option', { value: m }))),
      info);
    info.textContent = mine.length ? `${mine.length} filament${mine.length === 1 ? '' : 's'}.` : '';
  }

  // ---------- all filaments ----------
  let search = '', brand = '', family: Family | '' = '', near = -1, plain = true;
  function renderAll(c: Catalogue) {
    const list = h('div', { class: 'fil-list', id: 'fil-all' });
    const count = h('p', { class: 'small muted' });
    const fill = () => {
      const words = search.toLowerCase().split(/\s+/).filter(Boolean);
      let pool = filterCatalogue(c.entries, { brands: brand ? [brand] : [], families: family ? [family] : [], plainOnly: plain })
        .filter((e) => words.every((w) => `${e.brand} ${e.material} ${e.name} ${e.hex}`.toLowerCase().includes(w)));
      const palette = host.palette();
      if (near >= 0 && palette[near]) pool = nearest(palette[near], pool, 200).map((m) => m.item);
      const shown = pool.slice(0, 200);
      count.textContent = `${pool.length.toLocaleString()} filament${pool.length === 1 ? '' : 's'}${pool.length > shown.length ? `, the first ${shown.length} shown` : ''}${near >= 0 ? `, nearest colour ${near + 1} first` : ''}.`;
      list.replaceChildren(...shown.map((e) => {
        const have = mine.some((f) => f.brand === e.brand && f.name === e.name && f.hex === e.hex);
        const odd = [e.flags & FLAGS.matte ? 'matte' : '', e.flags & FLAGS.translucent ? 'see-through' : '', e.flags & FLAGS.glow ? 'glows' : '', e.flags & FLAGS.multi ? 'multicolour' : '', e.flags & FLAGS.sparkle ? 'sparkle' : '', e.flags & FLAGS.marble ? 'marble' : ''].filter(Boolean).join(', ');
        return h('div', { class: 'fil-row' },
          e.more ? h('i', { class: 'fil-swatch', style: { background: `linear-gradient(90deg, ${[e.hex, ...e.more].join(', ')})` } }) : swatch(e.hex),
          h('span', { class: 'fil-name' }, h('b', null, e.brand), ` ${e.material} ${e.name}`, odd ? h('small', { class: 'muted' }, ` (${odd})`) : null),
          near >= 0 && palette[near] ? h('span', { class: 'small muted' }, dE(nearest(palette[near], [e], 1)[0].dE)) : h('span', { class: 'small muted mono' }, e.hex),
          h('button', { type: 'button', disabled: have, onclick: () => { const f = cleanFilament({ brand: e.brand, material: e.material, name: e.name, hex: e.hex, from: 'catalogue' }); if (f) { mine.push(f); changed(); host.status(`${filamentLabel(e)} added to My filaments.`); fill(); } } }, have ? 'Mine' : 'I have it'));
      }));
    };
    const searchBox = h('input', { type: 'search', id: 'fil-search', placeholder: 'Search: brand, name, colour', value: search, oninput: (e: Event) => { search = (e.target as HTMLInputElement).value; fill(); } });
    const brands = h('select', { 'aria-label': 'Brand', id: 'fil-brand', onchange: (e: Event) => { brand = (e.target as HTMLSelectElement).value; fill(); } },
      h('option', { value: '' }, 'Every brand'), ...c.brands.map((b) => h('option', { value: b }, b)));
    brands.value = brand;
    const families = h('select', { 'aria-label': 'Material', id: 'fil-family', onchange: (e: Event) => { family = (e.target as HTMLSelectElement).value as Family; fill(); } },
      h('option', { value: '' }, 'Every material'), ...FAMILIES.map((f) => h('option', { value: f }, f)));
    families.value = family;
    const nearSel = h('select', { 'aria-label': 'Nearest to', onchange: (e: Event) => { near = Number((e.target as HTMLSelectElement).value); fill(); } },
      h('option', { value: '-1' }, 'In any order'), ...host.palette().map((col, i) => h('option', { value: String(i) }, `Nearest colour ${i + 1} (${hex(col).toUpperCase()})`)));
    nearSel.value = String(near);
    const plainBox = h('label', { class: 'check inline' }, h('input', { type: 'checkbox', checked: plain, onchange: (e: Event) => { plain = (e.target as HTMLInputElement).checked; fill(); } }), h('span', null, 'Plain colours only'));
    page.replaceChildren(h('div', { class: 'fil-filters' }, searchBox, brands, families, nearSel, plainBox), count, list);
    fill();
  }

  // ---------- match the palette ----------
  let matchTo: 'mine' | 'all' = mine.length ? 'mine' : 'all';
  let reach = 10;
  function renderMatch(c: Catalogue | null) {
    const palette = host.palette(), names = host.names();
    const pool = (): (Filament | CatalogueEntry)[] => (matchTo === 'mine' ? mine : c ? filterCatalogue(c.entries, { plainOnly: true }) : []);
    const table = h('div', { class: 'fil-list', id: 'fil-match' });
    const fill = () => {
      const p = pool();
      table.replaceChildren(...palette.map((col, i) => {
        const [m] = nearest(col, p, 1);
        const ok = m && m.dE <= reach;
        return h('div', { class: 'fil-row' },
          swatch(hex(col), `Colour ${i + 1}`), h('span', { class: 'fil-n' }, String(i + 1)), h('span', { class: 'fil-arrow' }, '→'),
          m ? swatch(m.item.hex) : h('i', { class: 'fil-swatch none' }),
          h('span', { class: 'fil-name' }, m ? filamentLabel(m.item) : 'No filaments to match to', names[i] ? h('small', { class: 'muted' }, ` (now “${names[i]}”)`) : null),
          h('span', { class: `small ${ok ? closeness(m!.dE) === 'far' ? 'warn' : 'muted' : 'warn'}` }, m ? `${dE(m.dE)}${ok ? '' : ', too far: kept'}` : ''));
      }));
    };
    const to = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Match to' },
      ...([['mine', 'My filaments'], ['all', 'All filaments']] as const).map(([k, label]) => h('button', { type: 'button', class: matchTo === k ? 'active' : '', 'data-to': k, onclick: () => { matchTo = k; renderMatch(c); } }, label)));
    const reachBox = h('input', { type: 'number', min: '1', max: '100', step: '1', value: String(reach), id: 'fil-reach', onchange: (e: Event) => { reach = Math.max(1, Number((e.target as HTMLInputElement).value) || 10); fill(); } });
    page.replaceChildren(
      h('p', { class: 'small muted' }, 'Each palette colour takes the colour and name of its nearest filament, so the painted 3MF names the filaments to load. ΔE is how different two colours look: under 2 the same, under 5 close, over 10 plainly different.'),
      to,
      h('div', { class: 'field' }, h('span', null, 'Only when within'), h('span', { class: 'val' }, reachBox, h('span', { class: 'unit' }, 'ΔE'))),
      matchTo === 'mine' && !mine.length ? h('p', { class: 'warn small' }, 'You have no filaments listed yet: add them on My filaments.') : '',
      table,
      h('div', { class: 'row' }, h('button', {
        type: 'button', class: 'primary', id: 'fil-snap', onclick: () => {
          const s = snapPalette(palette, names, pool(), reach);
          const n = s.snaps.filter((x) => x.match).length;
          host.setPalette(s.colours, s.names);
          host.status(n ? `${n} of ${palette.length} colours snapped to ${matchTo === 'mine' ? 'your filaments' : 'catalogue filaments'}; their names go into the 3MF.` : 'No colour was close enough to snap.');
          fill();
        },
      }, 'Snap the palette')));
    fill();
  }

  // ---------- shopping list ----------
  let shop: ShoppingOptions & { usedOnly: boolean } = { ownedWithin: 5, perColour: 3, brands: [], families: [], plainOnly: true, usedOnly: true };
  try { shop = { ...shop, ...JSON.parse(localStorage.getItem(SHOP_KEY) ?? '{}') }; } catch { /* defaults */ }
  function renderShop(c: Catalogue) {
    const out = h('div', { class: 'fil-list', id: 'fil-shop' });
    let rows = shoppingList(host.palette(), mine, c.entries, shop, shop.usedOnly ? host.used() ?? undefined : undefined);
    const fill = () => {
      try { localStorage.setItem(SHOP_KEY, JSON.stringify(shop)); } catch { /* not kept */ }
      rows = shoppingList(host.palette(), mine, c.entries, shop, shop.usedOnly ? host.used() ?? undefined : undefined);
      out.replaceChildren(...(rows.length ? rows.map((r) => h('div', { class: 'fil-shop-row' },
        h('div', { class: 'fil-row' }, swatch(r.hex), h('b', null, `Colour ${r.colour + 1}`), h('span', { class: 'small muted' }, r.owned ? `nearest of yours: ${filamentLabel(r.owned.item)}, ${dE(r.owned.dE)}` : 'you have no filaments listed')),
        ...r.buy.map((m) => h('div', { class: 'fil-row sub' }, swatch(m.item.hex), h('span', { class: 'fil-name' }, h('b', null, m.item.brand), ` ${m.item.material} ${m.item.name}`), h('span', { class: `small ${closeness(m.dE) === 'far' ? 'warn' : 'muted'}` }, dE(m.dE))))))
        : [h('p', { class: 'muted' }, 'Nothing to buy: a filament you own is close to every colour.')]));
    };
    const num = (k: 'ownedWithin' | 'perColour', label: string, unit: string, min: number, max: number) => h('div', { class: 'field' }, h('span', null, label), h('span', { class: 'val' },
      h('input', { type: 'number', min: String(min), max: String(max), step: '1', value: String(shop[k]), onchange: (e: Event) => { shop[k] = Math.max(min, Math.min(max, Number((e.target as HTMLInputElement).value) || min)); fill(); } }), h('span', { class: 'unit' }, unit)));
    const brandSel = h('select', { multiple: true, size: 5, 'aria-label': 'Brands', id: 'fil-shop-brands', onchange: (e: Event) => { shop.brands = [...(e.target as HTMLSelectElement).selectedOptions].map((o) => o.value).filter(Boolean); fill(); } },
      ...c.brands.map((b) => h('option', { value: b, selected: shop.brands?.includes(b) }, b)));
    const fams = h('div', { class: 'fil-fams' }, ...FAMILIES.map((f) => h('label', { class: 'check inline' }, h('input', { type: 'checkbox', checked: !!shop.families?.includes(f), 'data-family': f, onchange: (e: Event) => { const on = (e.target as HTMLInputElement).checked; shop.families = on ? [...(shop.families ?? []), f] : (shop.families ?? []).filter((x) => x !== f); fill(); } }), h('span', null, f))));
    const used = host.used();
    page.replaceChildren(
      h('p', { class: 'small muted' }, 'For each colour none of your filaments comes close to, the nearest filaments to buy. Pick brands (Ctrl+click for more) and materials to narrow it; none picked means all.'),
      h('div', { class: 'fil-shop-opts' },
        h('div', null, num('ownedWithin', 'Mine counts when within', 'ΔE', 1, 50), num('perColour', 'Suggestions per colour', '', 1, 10),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: shop.usedOnly && !!used, disabled: !used, onchange: (e: Event) => { shop.usedOnly = (e.target as HTMLInputElement).checked; fill(); } }), h('span', null, 'Only colours painted on the model')),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: shop.plainOnly, onchange: (e: Event) => { shop.plainOnly = (e.target as HTMLInputElement).checked; fill(); } }), h('span', null, 'Plain colours only (no multicolour, glow or see-through)'))),
        h('div', null, h('span', { class: 'field-label' }, 'Brands'), brandSel, h('span', { class: 'field-label' }, 'Materials'), fams)),
      out,
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'fil-shop-copy', onclick: () => copy(shoppingText(rows), host, 'The shopping list') }, 'Copy as text'),
        h('button', { type: 'button', onclick: () => copy(shoppingCsv(rows), host, 'The shopping list (CSV)') }, 'Copy as CSV'),
        h('button', { type: 'button', id: 'fil-shop-save', onclick: async () => { if (await host.save('shopping list.csv', new TextEncoder().encode(shoppingCsv(rows)))) host.status('The shopping list is saved.'); } }, 'Save CSV…'),
        h('button', { type: 'button', onclick: async () => { await host.save('shopping list.txt', new TextEncoder().encode(shoppingText(rows))); } }, 'Save text…')));
    fill();
  }

  await render();
}

