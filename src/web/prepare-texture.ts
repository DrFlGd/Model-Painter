// Prepare texture: the Prepare image dialog's way of working, for painting a
// model from its textures. A texture and what painting will make of it side
// by side; the number of colours, merging close ones and leaving out ones
// that cover little; a chip per colour with the share of the model it
// covers, to keep or drop it or change it to the filament you have; the
// cleanup (smoothing and specks) and the exposure, contrast and saturation;
// and the smallest feature painting keeps. Vivid colours lets small,
// colourful areas count for more than their size; clicking the texture picks
// a colour that has to stay, the rest chosen round it. The colours come from every
// texture of the model, weighted by how much of its surface each texel
// covers, so the preview of one texture shows the palette the whole model
// gets. Paint the model hands back the settings, the palette made explicit.
//
// Colour mixing (CMYK + white) paints in mixes of five spools instead, for a
// printer that mixes them (mixing/): 8 to 64 of the recipes Bambu Studio
// measured, chosen to stand closest to the textures, each chip named for its
// recipe, and the spools' colours as you have them.

import { dialog, h, hex } from './prepare-image.ts';
import { reducedPicture, MAX_COLOURS, type Picture, type TextureSettings, DEFAULT_SETTINGS } from '../core/texpaint.ts';
import { parseHex, type RGB } from '../core/colour.ts';
import { DEFAULT_MIXES, MIN_MIXES } from '../core/mixing/palette.ts';
import { labOfRgb } from '../core/mixing/cielab.ts';
import { DEFAULT_SPOOLS, MAX_MIXES, ROLES, ROLE_NAMES, parseRecipeId, type Spools } from '../core/mixing/recipes.ts';
import { mixRecipes, pickRecipes, recipesLoaded, useBuiltInRecipes } from './mix-recipes.ts';
import { Cancelled, type TextureJobs } from './texture-jobs.ts';
import type { TexturedView } from './textured.ts';
import { ModelPreview } from './texture-preview.ts';

export interface ColourEntry {
  /** the suggested colour */
  rgb: RGB;
  /** share of the model's surface it takes */
  coverage: number;
  keep: boolean;
  /** what the person changed it to */
  edited: RGB | null;
  /** a colour the person picked from a texture, kept in every suggestion */
  picked?: boolean;
  /** colour mixing: the recipe id of the mix ("C40-Y45-W15", or a spool's "C100") */
  mix?: string;
  /** and the CIELAB it prints at */
  lab?: [number, number, number];
}

/** Colour mixing as the dialog was set. */
export interface MixPlan {
  /** how many mixes to choose */
  count: number;
  /** the spools on their own may be chosen too */
  pure: boolean;
  /** the spools' colours */
  spools: Spools;
  /** the recipe set the mixes came from */
  source: string;
}

/** What the dialog settled on: the settings to paint with (the palette given) and the colours as the dialog showed them. */
export interface TexturePlan {
  settings: TextureSettings;
  entries: ColourEntry[];
  /** painting in colour mixes (the entries are mixes) */
  mixing?: MixPlan | null;
}

export interface TextureChoice { material: number; name: string; picture: Picture }

/** The palette the entries give: the kept ones, as changed. */
export const planPalette = (entries: ColourEntry[]): RGB[] => entries.filter((e) => e.keep).map((e) => e.edited ?? e.rgb);
/** The names the palette's colours take: each kept mix's recipe id ('' for a plain colour). */
export const planNames = (entries: ColourEntry[]): string[] => entries.filter((e) => e.keep).map((e) => e.mix ?? '');

/** What a mix is made of, in words: "40 % cyan, 45 % yellow, 15 % white". */
export function mixWords(id: string): string {
  const r = parseRecipeId(id);
  if (!r) return id;
  if (r.roles.length === 1) return `${ROLE_NAMES[r.roles[0]].toLowerCase()} on its own`;
  return r.roles.map((role, i) => `${r.weights[i]} % ${ROLE_NAMES[role].toLowerCase()}`).join(', ');
}

function drawPicture(canvas: HTMLCanvasElement, p: Picture) {
  canvas.width = p.width;
  canvas.height = p.height;
  const data = new Uint8ClampedArray(p.data.length);
  data.set(p.data);
  // the texture's own alpha is how a material is cut out, not a colour: show it opaque
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  canvas.getContext('2d')!.putImageData(new ImageData(data, p.width, p.height), 0, 0);
}

/**
 * Opens the dialog. Resolves with the plan to paint with, or null when
 * cancelled. With the model's textured view, the dialog also shows the
 * texture being prepared on the model itself.
 */
export function prepareTexture(jobs: TextureJobs, textures: TextureChoice[], initial: TexturePlan | null, model?: TexturedView | null): Promise<TexturePlan | null> {
  return new Promise((resolve) => {
    let s: TextureSettings = { ...DEFAULT_SETTINGS, ...(initial?.settings ?? {}), palette: null, drop: [], labs: null };
    let mode: 'palette' | 'mixing' = initial?.mixing ? 'mixing' : 'palette';
    const recipes0 = mixRecipes();
    const mix: MixPlan = initial?.mixing
      ? { ...initial.mixing, spools: { ...initial.mixing.spools } }
      : { count: DEFAULT_MIXES, pure: false, spools: { ...(recipes0.spools ?? DEFAULT_SPOOLS) }, source: recipes0.name };
    let entries: ColourEntry[] | null = initial?.entries.length ? initial.entries.map((e) => ({ ...e })) : null;
    let answer: TexturePlan | null = null;
    let shown = 0;
    let generation = 0;
    /** closed: a suggestion still waiting on its timer must not start (it would keep the worker busy after) */
    let closed = false;
    let onModel: ModelPreview | null = null;
    const d = dialog('Prepare texture', true, () => { closed = true; generation++; onModel?.dispose(); onModel = null; resolve(answer); });
    d.element.id = 'prepare-texture';
    const original = h('canvas', { class: 'prep-canvas pick', id: 'tex-original', title: 'Click to pick a colour that has to stay' });
    const result = h('canvas', { class: 'prep-canvas', id: 'tex-result' });
    const chips = h('div', { class: 'prep-colors tex-chips', id: 'tex-chips' });
    const status = h('p', { class: 'muted small', id: 'tex-status' });
    let zoom = 1;
    const views = h('div', { class: 'prep-views' },
      h('figure', null, h('figcaption', null, 'Texture'), h('div', { class: 'prep-frame' }, original)),
      h('figure', null, h('figcaption', null, 'Painted as'), h('div', { class: 'prep-frame' }, result)));
    if (model) {
      const frame = h('div', { class: 'prep-model', title: 'Drag to turn, scroll to zoom' });
      views.append(h('figure', { class: 'prep-on-model' }, h('figcaption', null, 'On the model'), frame));
      try { onModel = new ModelPreview(frame, model); } catch { frame.closest('figure')?.remove(); }
    }
    views.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if ((e.target as Element).closest?.('.prep-on-model')) return;
      e.preventDefault();
      zoom = Math.min(8, Math.max(1, zoom * Math.exp(-e.deltaY * 0.002)));
      views.style.setProperty('--zoom', String(zoom));
    }, { passive: false });
    // the two views scroll together when zoomed
    const frames = [...views.querySelectorAll<HTMLElement>('.prep-frame')];
    for (const f of frames) f.addEventListener('scroll', () => { for (const g of frames) if (g !== f) { g.scrollLeft = f.scrollLeft; g.scrollTop = f.scrollTop; } });

    const slider = (id: string, label: string, min: number, max: number, step: number, get: () => number, put: (v: number) => void, then: () => void, fmt = (v: number) => String(v)) => {
      const out = h('output', null, fmt(get()));
      const r = h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), value: String(get()), 'aria-label': label });
      const fill = () => r.style.setProperty('--fill', `${((Number(r.value) - min) / (max - min)) * 100}%`);
      fill();
      r.addEventListener('input', () => { put(Number(r.value)); out.textContent = fmt(Number(r.value)); fill(); then(); });
      return h('label', { class: 'prep-slider' }, h('span', null, label), r, out);
    };

    const select = h('select', { id: 'tex-which', 'aria-label': 'Texture' }, ...textures.map((t, i) => h('option', { value: String(i) }, t.name)));
    select.addEventListener('change', () => { shown = Number(select.value); drawOriginal(); schedule(false); });
    const recount = () => schedule(true);
    const redraw = () => schedule(false);
    // the normal palette's own controls, and colour mixing's
    const paletteControls = h('div', { class: 'tex-palette-controls' },
      slider('tex-colours', 'Colours', 1, MAX_COLOURS, 1, () => s.colours, (v) => (s = { ...s, colours: v }), recount),
      slider('tex-tolerance', 'Merge similar colours', 0, 30, 1, () => s.tolerance, (v) => (s = { ...s, tolerance: v }), recount, (v) => (v ? String(v) : 'off')),
      slider('tex-share', 'Leave out colours under', 0, 10, 0.5, () => s.minShare, (v) => (s = { ...s, minShare: v }), recount, (v) => (v ? `${v} %` : 'off')));
    const spoolInputs = ROLES.map((role) => {
      const input = h('input', { type: 'color', id: `tex-spool-${role}`, value: mix.spools[role].toLowerCase(), title: `${ROLE_NAMES[role]} spool (filament ${ROLES.indexOf(role) + 1}): set it to the colour of yours`, 'aria-label': `${ROLE_NAMES[role]} spool colour` });
      input.addEventListener('input', () => { mix.spools[role] = input.value.toUpperCase(); if (mix.pure) recount(); });
      return h('label', { class: 'tex-spool' }, input, h('span', { class: 'small' }, `${ROLES.indexOf(role) + 1} ${ROLE_NAMES[role]}`));
    });
    const pure = h('input', { type: 'checkbox', id: 'tex-pure' });
    pure.checked = mix.pure;
    pure.addEventListener('change', () => { mix.pure = pure.checked; recount(); });
    const source = h('p', { class: 'small muted', id: 'tex-mix-source' });
    const builtIn = h('button', { type: 'button', id: 'tex-mix-builtin', title: 'Choose from the recipes built in again' }, 'Built-in recipes');
    const showSource = () => {
      const set = mixRecipes();
      source.textContent = `${set.recipes.length} mixes to choose from: ${set.name}. Mix recipes and their colours from Bambu Studio (standard_color_recipes.json), measured with Bambu PLA Palette; your own filaments may print a little differently.`;
      builtIn.classList.toggle('hidden', !recipesLoaded());
    };
    const takeSpools = (sp: Spools | null) => {
      if (!sp) return;
      for (const role of ROLES) { mix.spools[role] = sp[role]; (spoolInputs[ROLES.indexOf(role)].querySelector('input') as HTMLInputElement).value = sp[role].toLowerCase(); }
    };
    const load = h('button', {
      type: 'button', id: 'tex-mix-load', title: "Bambu Studio's standard_color_recipes.json (its CMYKW mixes), or a P3C catalogue",
      onclick: async () => {
        try {
          const set = await pickRecipes();
          if (!set) return;
          mix.source = set.name;
          takeSpools(set.spools);
          showSource();
          recount();
        } catch (err) { status.textContent = (err as Error).message; }
      },
    }, 'Load recipes…');
    builtIn.addEventListener('click', () => { const set = useBuiltInRecipes(); mix.source = set.name; takeSpools(set.spools); showSource(); recount(); });
    showSource();
    const mixControls = h('div', { class: 'tex-mix-controls' },
      slider('tex-mixes', 'Colours (mixes)', MIN_MIXES, MAX_MIXES, 1, () => mix.count, (v) => (mix.count = v), recount),
      h('label', { class: 'check' }, pure, h('span', null, 'The spools on their own too', h('small', { class: 'block muted' }, 'Cyan, magenta, yellow, black and white unmixed can be chosen as well.'))),
      h('div', null, h('span', { class: 'field-label' }, 'Your spools'), h('div', { class: 'tex-spools' }, ...spoolInputs)),
      source,
      h('div', { class: 'row' }, load, builtIn));
    const modeButtons = (['palette', 'mixing'] as const).map((m) => h('button', {
      type: 'button', 'data-mode': m, title: m === 'palette' ? 'A filament per colour, up to 16' : 'For a printer that mixes cyan, magenta, yellow, black and white: 8 to 64 colours, each a mix of them',
      onclick: () => { if (mode === m) return; mode = m; entries = null; showMode(); drawChips(); recount(); },
    }, m === 'palette' ? 'Palette' : 'Colour mixing (CMYK + white)'));
    const chipsHelp = h('p', { class: 'small muted', id: 'tex-chips-help' });
    const showMode = () => {
      chipsHelp.textContent = mode === 'mixing'
        ? 'Click the texture to pick a colour that has to stay (📌): its nearest mix is always in. Click a mix to leave it out (its texels take the nearest mix kept). Each is named for its recipe: the spools and their shares.'
        : 'Click the texture to pick a colour that has to stay (📌); the others are chosen round it. Click a colour to leave it out (its texels take the nearest colour kept). Click its swatch to change it to the filament you have.';
      for (const b of modeButtons) b.classList.toggle('active', b.dataset.mode === mode);
      paletteControls.classList.toggle('hidden', mode !== 'palette');
      mixControls.classList.toggle('hidden', mode !== 'mixing');
    };
    const controls = h('div', { class: 'prep-controls' },
      textures.length > 1 ? h('label', { class: 'field-stack' }, h('span', { class: 'field-label' }, 'Texture to look at'), select) : null,
      h('div', { class: 'segmented', id: 'tex-mode', role: 'group', 'aria-label': 'How the colours are printed' }, ...modeButtons),
      paletteControls,
      mixControls,
      slider('tex-vivid', 'Vivid colours', 0, 1, 0.05, () => s.vivid, (v) => (s = { ...s, vivid: v }), recount, (v) => (v ? `${Math.round(v * 100)} %` : 'off')),
      h('p', { class: 'small muted' }, 'How much small, colourful areas (eyes, gems, markings) count against the big, shaded ones, and how far each colour leans to its brighter side.'),
      h('div', null,
        h('span', { class: 'field-label' }, 'Colours to paint'),
        chipsHelp,
        chips),
      slider('tex-smoothing', 'Smoothing', 0, 3, 1, () => s.smoothing, (v) => (s = { ...s, smoothing: v }), redraw),
      slider('tex-speck', 'Remove specks', 0, 64, 1, () => s.speck, (v) => (s = { ...s, speck: v }), redraw, (v) => (v ? `${v} texels` : 'off')),
      slider('tex-exposure', 'Exposure', -2, 2, 0.1, () => s.exposure, (v) => (s = { ...s, exposure: v }), recount, (v) => v.toFixed(1)),
      slider('tex-contrast', 'Contrast', -1, 1, 0.05, () => s.contrast, (v) => (s = { ...s, contrast: v }), recount, (v) => v.toFixed(2)),
      slider('tex-saturation', 'Saturation', -1, 1, 0.05, () => s.saturation, (v) => (s = { ...s, saturation: v }), recount, (v) => v.toFixed(2)),
      slider('tex-feature', 'Smallest feature', 0.1, 2, 0.05, () => s.feature, (v) => (s = { ...s, feature: v }), () => {}, (v) => `${v.toFixed(2)} mm`),
      h('p', { class: 'small muted' }, 'Painting splits each triangle until its pieces are one colour or this small. Smaller follows the texture more closely and makes a bigger file for the slicer.'),
      status);
    d.body.append(h('div', { class: 'prep' }, textures.length ? views : h('div', { class: 'prep-empty muted' }, 'This model has no textures to look at: it is painted from its colours.'), controls));
    const paintButton = h('button', {
      type: 'button', class: 'primary', id: 'tex-paint',
      onclick: () => {
        if (!entries) return;
        const palette = planPalette(entries);
        if (!palette.length) { status.textContent = 'Keep at least one colour.'; return; }
        answer = { settings: { ...paintSettings(), palette: palette.map(hex), drop: [] }, entries, mixing: mode === 'mixing' ? { ...mix, spools: { ...mix.spools } } : null };
        d.close();
      },
    }, 'Paint the model');
    d.footer.append(
      h('span', { class: 'muted small grow' }, 'Ctrl + scroll to zoom the previews.'),
      h('button', { type: 'button', id: 'tex-cancel', onclick: () => d.close() }, 'Cancel'),
      paintButton,
    );

    /** The settings to paint and preview with: with mixes, their CIELAB to match by. */
    function paintSettings(): TextureSettings {
      if (mode !== 'mixing' || !entries) return { ...s, labs: null };
      return { ...s, labs: entries.filter((e) => e.keep).map((e) => e.lab ?? [50, 0, 0]) };
    }

    function drawOriginal() { if (textures[shown]) drawPicture(original, textures[shown].picture); }

    // a click on the texture picks the colour under it to keep
    original.addEventListener('click', (e) => {
      const t = textures[shown];
      if (!t) return;
      const box = original.getBoundingClientRect();
      const x = Math.floor(((e.clientX - box.left) / box.width) * t.picture.width);
      const y = Math.floor(((e.clientY - box.top) / box.height) * t.picture.height);
      if (x < 0 || y < 0 || x >= t.picture.width || y >= t.picture.height) return;
      const i = (y * t.picture.width + x) * 4, p = t.picture.data;
      pickColour([p[i], p[i + 1], p[i + 2]]);
    });
    function pickColour(c: RGB) {
      const code = hex(c);
      if (s.keep.includes(code)) return;
      if (s.keep.length >= MAX_COLOURS) { status.textContent = `At most ${MAX_COLOURS} colours can be picked.`; return; }
      s = { ...s, keep: [...s.keep, code] };
      schedule(true);
    }
    /** A mix brought in by picked colours: those colours stop being kept. */
    function unpickMix(e: ColourEntry) {
      const lab = e.lab;
      if (!lab || !entries) return;
      // the picks whose nearest mix this is
      const others = entries.filter((x) => x !== e && x.lab);
      const d = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      const mine = (k: string) => { const p = labOfRgb(parseHex(k)); return others.every((x) => d(p, lab) <= d(p, x.lab!)); };
      s = { ...s, keep: s.keep.filter((k) => !mine(k)) };
      schedule(true);
    }
    function unpick(c: RGB) {
      s = { ...s, keep: s.keep.filter((k) => k !== hex(c)) };
      schedule(true);
    }

    function drawChips() {
      if (!entries) { chips.replaceChildren(h('span', { class: 'small muted' }, 'Choosing colours…')); return; }
      chips.replaceChildren(...entries.map((e, i) => {
        const c = e.edited ?? e.rgb;
        if (e.mix) {
          // a mix is its recipe: its colour is what it prints, so it isn't changed here
          return h('span', { class: `chip tex-chip tex-mix ${e.keep ? 'on' : ''} ${e.picked ? 'picked' : ''}`, 'data-mix': e.mix },
            h('i', { class: 'chip-colour', style: { background: hex(c) } }),
            h('button', {
              type: 'button', class: 'chip-toggle', 'aria-pressed': String(e.keep),
              title: `${e.keep ? 'Leave out' : 'Keep'} ${e.mix}: ${mixWords(e.mix)}, shown as ${hex(c).toUpperCase()}`,
              onclick: () => { entries![i] = { ...entries![i], keep: !entries![i].keep }; drawChips(); redraw(); },
            }, `${e.picked ? '📌 ' : ''}${e.mix} · ${(e.coverage * 100).toFixed(e.coverage < 0.1 ? 1 : 0)} %`),
            e.picked ? h('button', { type: 'button', class: 'chip-reset chip-unpick', title: 'Stop keeping the colour picked here', onclick: () => unpickMix(e) }, '×') : null);
        }
        const colour = h('input', { type: 'color', class: 'chip-colour', value: hex(c), title: 'Change this colour', 'aria-label': `Change colour ${i + 1}` });
        colour.addEventListener('input', () => { entries![i] = { ...entries![i], edited: parseHex(colour.value), keep: true }; drawChips(); redraw(); });
        return h('span', { class: `chip tex-chip ${e.keep ? 'on' : ''} ${e.picked ? 'picked' : ''}` },
          colour,
          h('button', {
            type: 'button', class: 'chip-toggle', 'aria-pressed': String(e.keep),
            title: `${e.keep ? 'Leave out' : 'Keep'} ${hex(c).toUpperCase()}${e.edited ? ` (suggested ${hex(e.rgb).toUpperCase()})` : ''}`,
            onclick: () => { entries![i] = { ...entries![i], keep: !entries![i].keep }; drawChips(); redraw(); },
          }, `${e.picked ? '📌 ' : ''}${hex(c).toUpperCase()} · ${(e.coverage * 100).toFixed(e.coverage < 0.1 ? 1 : 0)} %`),
          e.picked ? h('button', { type: 'button', class: 'chip-reset chip-unpick', title: 'Stop keeping this colour: let the colours be chosen without it', onclick: () => unpick(e.rgb) }, '×') : null,
          e.edited ? h('button', { type: 'button', class: 'chip-reset', title: 'Back to the suggested colour', onclick: () => { entries![i] = { ...entries![i], edited: null }; drawChips(); redraw(); } }, '↺') : null);
      }));
      const kept = entries.filter((e) => e.keep).length;
      paintButton.disabled = kept === 0;
    }

    let timer = 0;
    let wantSuggest = !entries;
    function schedule(suggest: boolean) {
      wantSuggest ||= suggest;
      clearTimeout(timer);
      timer = window.setTimeout(run, 120);
    }
    async function run() {
      if (closed) return;
      const gen = ++generation;
      try {
        if (wantSuggest) {
          wantSuggest = false;
          status.textContent = 'Choosing the colours from the textures…';
          paintButton.disabled = true;
          if (mode === 'mixing') {
            const set = mixRecipes();
            status.textContent = `Choosing ${mix.count} mixes from ${set.recipes.length}…`;
            const sug = await jobs.mixSuggest({ ...s, palette: null, drop: [], labs: null }, set.recipes, { count: mix.count, pure: mix.pure, spools: { ...mix.spools }, keep: s.keep });
            if (gen !== generation) return;
            entries = sug.map((e) => ({ rgb: parseHex(e.hex), coverage: e.coverage, keep: true, edited: null, picked: e.picked, mix: e.id, lab: e.lab }));
          } else {
            const sug = await jobs.suggest({ ...s, palette: null, drop: [], labs: null });
            if (gen !== generation) return;
            entries = sug.palette.map((rgb, i) => ({ rgb, coverage: sug.coverage[i], keep: true, edited: null, picked: !!sug.kept?.[i] }));
          }
          drawChips();
        }
        if (!entries) return;
        const palette = planPalette(entries);
        const t = textures[shown];
        if (!t || !palette.length) { status.textContent = palette.length ? `${palette.length} colour${palette.length === 1 ? '' : 's'} to paint.` : 'Keep at least one colour.'; return; }
        status.textContent = 'Reducing the texture…';
        const r = await jobs.reduce(t.material, palette.map(hex), paintSettings());
        if (gen !== generation) return;
        const painted = reducedPicture(r.labels, r.width, r.height, palette);
        drawPicture(result, painted);
        onModel?.show(t.material, painted);
        const what = mode === 'mixing' ? (palette.length === 1 ? 'mix' : 'mixes') : palette.length === 1 ? 'colour' : 'colours';
        status.textContent = `${t.picture.width} × ${t.picture.height} px. ${palette.length} ${what} to paint${entries.length > palette.length ? ` (${entries.length - palette.length} left out)` : ''}.`;
      } catch (err) {
        if (err instanceof Cancelled || gen !== generation) return;
        status.textContent = (err as Error).message;
      }
    }
    showMode();
    drawOriginal();
    drawChips();
    run();
  });
}
