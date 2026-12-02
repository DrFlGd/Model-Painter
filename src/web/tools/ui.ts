// Small builders for the paint tools' controls, in the page's own markup: a
// slider with its number box, a segmented choice, a switch, a colour list.

import { h, hex } from '../prepare-image.ts';
import type { RGB } from '../../core/colour.ts';

export interface Slider { el: HTMLElement; value(): number; set(v: number): void; range: HTMLInputElement; box: HTMLInputElement }

const fill = (r: HTMLInputElement) => {
  const min = Number(r.min), max = Number(r.max);
  r.style.setProperty('--fill', `${((Number(r.value) - min) / (max - min || 1)) * 100}%`);
};

/** A slider and its number box, kept together (as main.ts pairs them). */
export function slider(id: string, label: string, opts: { min: number; max: number; step: number; value: number; unit?: string; title?: string }, onChange?: () => void): Slider {
  const range = h('input', { type: 'range', id, min: String(opts.min), max: String(opts.max), step: String(opts.step), value: String(opts.value) });
  const box = h('input', { type: 'number', id: `${id}-num`, min: String(opts.min), max: String(opts.max), step: String(opts.step), value: String(opts.value) });
  const el = h('div', { class: 'slider' },
    h('div', { class: 'slider-head' }, h('span', { title: opts.title }, label), h('span', { class: 'val' }, box, opts.unit ? h('span', { class: 'unit' }, opts.unit) : null)),
    range);
  const clamp = (v: number) => Math.max(opts.min, Math.min(opts.max, v));
  range.addEventListener('input', () => { box.value = range.value; fill(range); onChange?.(); });
  const typed = () => { if (box.value !== '' && Number.isFinite(Number(box.value))) { range.value = String(clamp(Number(box.value))); fill(range); onChange?.(); } };
  box.addEventListener('input', typed);
  box.addEventListener('change', typed);
  fill(range);
  return {
    el, range, box,
    value: () => { const v = Number(box.value); return Number.isFinite(v) && box.value !== '' ? clamp(v) : Number(range.value); },
    set(v: number) { range.value = String(clamp(v)); box.value = range.value; fill(range); },
  };
}

export interface Choice<T extends string> { el: HTMLElement; value(): T; set(v: T): void }

export function segmented<T extends string>(id: string, label: string, options: { value: T; label: string; title?: string }[], value: T, onChange?: (v: T) => void): Choice<T> {
  let current = value;
  const buttons = options.map((o) => h('button', { type: 'button', 'data-value': o.value, title: o.title, class: o.value === value ? 'active' : '' }, o.label));
  const group = h('div', { class: 'segmented', id, role: 'group', 'aria-label': label }, ...buttons);
  const set = (v: T) => { current = v; for (const b of buttons) b.classList.toggle('active', b.dataset.value === v); };
  for (const b of buttons) b.addEventListener('click', () => { set(b.dataset.value as T); onChange?.(current); });
  const el = h('div', { class: 'pt-field' }, label ? h('span', { class: 'field-label' }, label) : null, group);
  return { el, value: () => current, set };
}

export function check(id: string, label: string, checked: boolean, onChange?: (on: boolean) => void, note?: string): { el: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox', id, checked });
  input.addEventListener('change', () => onChange?.(input.checked));
  const el = h('label', { class: 'check' }, input, h('span', null, label, note ? h('small', { class: 'block muted' }, note) : null));
  return { el, input };
}

/** A list of the palette's colours to choose from (refilled when the palette changes). */
export function colourSelect(id: string, label: string, extra?: { value: number; label: string }): { el: HTMLElement; select: HTMLSelectElement; value(): number; fill(palette: RGB[], names: (i: number) => string, keep?: number): void } {
  const select = h('select', { id, 'aria-label': label });
  const swatch = h('span', { class: 'chip-swatch' });
  const show = () => { const o = select.selectedOptions[0]; swatch.style.background = o?.dataset.colour ?? 'transparent'; };
  select.addEventListener('change', show);
  return {
    el: h('div', { class: 'field' }, h('span', null, label), h('span', { class: 'outline-colour' }, swatch, select)),
    select,
    value: () => Number(select.value),
    fill(palette, names, keep) {
      const was = keep ?? Number(select.value);
      select.replaceChildren(
        ...(extra ? [h('option', { value: String(extra.value) }, extra.label)] : []),
        ...palette.map((c, i) => { const o = h('option', { value: String(i) }, `${i + 1}. ${names(i)}`); o.dataset.colour = hex(c); return o; }));
      if ([...select.options].some((o) => Number(o.value) === was)) select.value = String(was);
      show();
    },
  };
}

/** A row of colour chips that can be switched on and off. */
export function colourChips(palette: RGB[], on: (i: number) => boolean, toggle: (i: number) => void, badge?: (i: number) => string, title?: (i: number) => string): HTMLElement {
  return h('div', { class: 'pt-chips' }, ...palette.map((c, i) => h('button', {
    type: 'button', class: `chip ${on(i) ? 'on' : ''}`, 'aria-pressed': String(on(i)), title: title?.(i), 'data-colour': String(i), onclick: () => toggle(i),
  }, h('span', { class: 'chip-swatch', style: { background: hex(c) } }), badge ? badge(i) : String(i + 1))));
}

export { h };
