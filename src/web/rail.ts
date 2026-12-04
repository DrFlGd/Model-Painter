// The tool rail at the far left, and the settings panel beside it: one tool
// at a time, in every workspace. A rail button is a tool: pressing it shows
// that tool's settings in the panel and nothing else, its name and what it
// does at the panel's head (with a ? for its help, hints.ts), and its main
// button fixed at the panel's foot.
// - Model: Open, then the five ways Select picks faces (pressing one shows
//   Select, ticks that choice and turns Select on the model on; pressing the
//   lit one turns it off; the rail follows Select's own controls too).
// - Paint: the paint tools (main.ts listens to them by `data-tool`), and More
//   for the rarer ones; each shows the tool's settings with the colours.
// - Every other workspace: its sections, each a tool, in groups where they
//   say so (`data-rail-group`).
// A control asked to be shown (shell.ts's openSection, Scene's badges, the
// smoke checks) brings its tool into the panel. Resize, Rotate, Flip, Mirror,
// Least support and Lay flat are on the bar over the view (shell.ts), shown in
// the workspaces that place the model.

import { decorateIcons, isIcon, type IconName } from './icons.ts';
import { onReveal, VIEW_TOOLS_TABS } from './shell.ts';
import { markHints, setupHints } from './hints.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** A tool's name on the rail, where its heading is too long for two short lines (by its section's key). */
export const SHORT: Record<string, string> = {
  'model-open': 'Open',
  'model-select': 'Select',
  'pose-pose': 'Pose',
  'pose-saved': 'Saved poses',
  'pose-attached': 'Attached',
  'repair-quick': 'Quick repair',
  'repair-hidden-parts': 'Hidden parts',
  'repair-more': 'More repairs',
  'repair-watertight': 'Watertight',
  'repair-gaps': 'Narrow gaps',
  'repair-loose': 'Loose bits',
  'repair-hollow': 'Hollow',
  'repair-flatten': 'Flat bottom',
  'repair-base': 'Base',
  'tex-materials': 'Materials',
  'tex-colours': 'Colours',
  'tex-paint': 'Paint it',
  'remesh-refine': 'Refine',
  'remesh-simplify': 'Simplify',
  'remesh-displace': 'Displace',
  'remesh-colours': 'Colour relief',
  'remesh-bump': 'Bump',
  'cut-place': 'Add a cut',
  'cut-list': 'Cut list',
  'cut-run': 'Cut it',
  'printer-step': 'Printer',
  'print-colours': 'Colour changes',
  'print-layers': 'By layer',
  'print-checks': 'Checks',
  'print-plate': 'Plate',
  'print-thickness': 'Walls',
  'print-look': 'Look',
};

/** What each tool does, in a line under its name at the panel's head (by its section's key). */
export const LINES: Record<string, string> = {
  'model-open': 'Open a model, or its folder so its textures come with it.',
  'model-select': 'Click the model to select faces, then remove them, make them a part or keep only them.',
  'pose-pose': 'Turn the bones to pose the model.',
  'pose-saved': 'Keep a pose by name and use it again on this skeleton.',
  'pose-attached': 'Put another model on a bone so it moves with it.',
  'repair-quick': 'The usual repairs in one go.',
  'repair-hidden-parts': 'Remove parts that sit entirely inside others.',
  'repair-more': 'Hidden faces, thin sheets, holes, duplicates and flipped faces.',
  'repair-watertight': 'Wrap the model into one closed solid that slicers print properly.',
  'repair-gaps': 'Bridge narrow slits between parts.',
  'repair-loose': 'Remove pieces too small to print.',
  'repair-hollow': 'Empty the inside to save filament.',
  'repair-flatten': 'Cut the bottom flat so it stands steady.',
  'repair-base': 'Stand the model on a round or square base.',
  'tex-materials': 'How each material is coloured.',
  'tex-colours': 'How many colours to print with, and which.',
  'tex-paint': 'Paint the model from its textures.',
  'tex-picture': 'Paint from photos of the real thing, or a generated picture.',
  'remesh-refine': 'More, evenly spread triangles, the shape kept.',
  'remesh-simplify': 'Fewer triangles, keeping paint borders and sharp edges.',
  'remesh-displace': 'Push the surface in and out by its normal and height maps.',
  'remesh-colours': 'Raise or sink each painted colour.',
  'remesh-bump': 'Lay a pattern over the surface: knurling, stone, wood.',
  'cut-place': 'Add planes where the model should come apart.',
  'cut-list': 'The cuts made so far: pick one to move it or change its joint.',
  'cut-run': 'Cut the model into pieces that fit the bed.',
  'printer-step': 'The printer and nozzle you print with.',
  'print-colours': 'How many filament changes the paint takes, and their cost.',
  'print-layers': 'One colour a layer, for a printer with one nozzle.',
  'print-checks': 'Thin walls, small details and overhangs, marked on the model.',
  'print-plate': 'Several models or pieces on one bed, in one 3MF.',
  'print-thickness': 'Colour the walls by how thick they are.',
  'print-look': 'See how the print will look.',
};

/** The paint tools: names and icons for the panel's head, and what each does (main.ts's own, and tools/paint-tools.ts's under More tools). */
const PAINT_TOOLS: Record<string, { name: string; icon: IconName; line?: string }> = {
  brush: { name: 'Brush', icon: 'brush', line: 'Drag over the model to paint it.' },
  bucket: { name: 'Fill', icon: 'fill', line: 'Click an area to fill it with the colour chosen.' },
  text: { name: 'Text', icon: 'text', line: 'Type it, then click the model to place it.' },
  image: { name: 'Image', icon: 'image', line: 'A picture, an icon or an emoji, placed with a click.' },
  pick: { name: 'Pick a colour', icon: 'eyedropper', line: 'Click the model to paint with the colour there.' },
  corners: { name: 'Corners', icon: 'corners', line: 'Click corners round an area, then fill inside them.' },
  measure: { name: 'Measure', icon: 'measure', line: 'Click the model for a distance, a wall or an angle.' },
  line: { name: 'Line', icon: 'pathLine' },
  shape: { name: 'Shape', icon: 'shapes' },
  band: { name: 'Band', icon: 'band' },
  height: { name: 'Height and slope', icon: 'height' },
  pattern: { name: 'Pattern', icon: 'pattern' },
  parts: { name: 'Parts', icon: 'splitParts' },
  clean: { name: 'Clean up', icon: 'cleanUp' },
};

/** The sections a paint tool shows: its settings first, the colours, the stamps (for Text and Image, or while there are any), the paint's numbers. */
export function paintSections(tool: string, stamps = false): string[] {
  return ['paint-tool', 'paint-colours', ...(stamps || tool === 'text' || tool === 'image' ? ['paint-stamps'] : []), 'paint-paint'];
}

/** The tool to show among `keys`: the one wanted when it is there, else the first ('' with none). */
export function pickTool(keys: readonly string[], wanted?: string | null): string {
  return wanted && keys.includes(wanted) ? wanted : keys[0] ?? '';
}

/** The longest a line of a rail label may be, in characters (two lines at most, at the rail's width). */
export const RAIL_LINE = 10;

/** A rail label broken into lines of at most `RAIL_LINE` characters at its spaces (a soft hyphen breaks a long word). */
export function railLines(label: string): string[] {
  const words = label.split(' ').flatMap((w) => {
    const at = w.indexOf('­');
    return at > 0 && w.replace('­', '').length > RAIL_LINE ? [`${w.slice(0, at)}-`, w.slice(at + 1)] : [w.replace('­', '')];
  });
  const lines: string[] = [];
  for (const w of words) {
    const last = lines.length - 1;
    if (last >= 0 && !lines[last].endsWith('-') && `${lines[last]} ${w}`.length <= RAIL_LINE) lines[last] += ` ${w}`;
    else lines.push(w);
  }
  return lines;
}

export interface Rail {
  /** A workspace is shown: its tools on the rail, its tool in the panel, the bar over the view where it belongs. */
  setTab(name: string): void;
  /** Shows the tool `key` (a section's key) of the workspace shown. */
  show(key: string): void;
  /** Shows the tool the element (or the first matching a selector) is in, in its workspace; false when it is in none. */
  reveal(target: Element | string | null): boolean;
  /** The tool shown in the panel now (its section's key, or the paint tool's name on Paint). */
  readonly tool: string;
}

export interface RailHost {
  /** the settings panel is shut */
  panelShut(): boolean;
  /** opens the settings panel */
  openPanel(): void;
}

const TOOLS_KEY = 'model-workshop-tools';

export function setupRail(host: RailHost): Rail {
  const rail = $('rail');
  const groups = [...rail.querySelectorAll<HTMLElement>('[data-rail]')];
  const panel = $('panel');
  const foot = $('panel-foot');
  let tab = '';
  let shownTool = '';
  /** per workspace: the tool last shown, kept for next time */
  let chosen: Record<string, string> = {};
  try { chosen = JSON.parse(localStorage.getItem(TOOLS_KEY) ?? '{}') ?? {}; } catch { /* the first of each */ }
  const keep = () => { try { localStorage.setItem(TOOLS_KEY, JSON.stringify(chosen)); } catch { /* not kept */ } };

  const keyOf = (d: HTMLElement) => d.dataset.fold || d.id;
  const tabOf = (el: Element) => el.closest<HTMLElement>('#panel-body > .tab')?.id.replace(/^tab-/, '') ?? '';
  const sectionsOf = (name: string) => [...(document.getElementById(`tab-${name}`)?.querySelectorAll<HTMLDetailsElement>('details.section') ?? [])];
  /** a section the work has not hidden */
  const usable = (d: HTMLElement) => !d.classList.contains('hidden') && !d.closest('.hidden:not([role="tabpanel"])');
  // a tool's heading is the panel's head: its section stays open
  for (const d of document.querySelectorAll<HTMLDetailsElement>('#panel-body details.section')) d.addEventListener('toggle', () => { if (!d.open && d.classList.contains('tool-on')) d.open = true; });

  // ---------- Model: Open, and the ways Select picks faces ----------
  const pick = $<HTMLButtonElement>('clean-pick');
  const openButton = $<HTMLButtonElement>('rail-model-open');
  const modeButtons = [...rail.querySelectorAll<HTMLButtonElement>('[data-select-mode]')];
  const mode = () => document.querySelector<HTMLInputElement>('input[name="select-mode"]:checked')?.value ?? 'surface';
  const selecting = () => pick.getAttribute('aria-pressed') === 'true';
  const renderSelect = () => {
    const on = shownTool === 'model-select';
    for (const b of modeButtons) {
      const lit = selecting() && b.dataset.selectMode === mode();
      b.classList.toggle('active', lit);
      b.setAttribute('aria-pressed', String(lit));
      // Select shown but not on the model: its mode marked lightly
      b.classList.toggle('current', on && !selecting() && b.dataset.selectMode === mode());
      b.disabled = pick.disabled;
    }
    const open = tab === 'model' && shownTool === 'model-open';
    openButton.classList.toggle('active', open);
    openButton.setAttribute('aria-pressed', String(open));
  };
  for (const b of modeButtons) b.addEventListener('click', () => {
    if (tab === 'model') show('model-select');
    if (selecting() && b.dataset.selectMode === mode()) { pick.click(); return; }
    const radio = $<HTMLInputElement>(`select-mode-${b.dataset.selectMode}`);
    if (!radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (!selecting()) pick.click();
    renderSelect();
  });
  openButton.addEventListener('click', () => show('model-open'));
  new MutationObserver(renderSelect).observe(pick, { attributes: true, attributeFilter: ['aria-pressed', 'disabled'] });
  $('select-mode').addEventListener('change', renderSelect);

  // ---------- Paint: the tool in use, lit, and named at the panel's head ----------
  const more = $<HTMLButtonElement>('rail-paint-more');
  const toolBars = ['paint-tools', 'paint-tools-rare', 'paint-tools-more'].map((id) => document.getElementById(id)).filter((x): x is HTMLElement => !!x);
  const paintTool = () => {
    for (const bar of toolBars) for (const b of bar.querySelectorAll<HTMLButtonElement>('button[data-tool]')) if (b.classList.contains('active')) return b.dataset.tool!;
    return 'brush';
  };
  const renderTool = () => {
    for (const bar of toolBars) for (const b of bar.querySelectorAll<HTMLButtonElement>('button[data-tool]')) b.setAttribute('aria-pressed', String(b.classList.contains('active')));
    const extra = !!$('paint-tools-more')?.querySelector('button.active');
    more.classList.toggle('active', extra);
    more.setAttribute('aria-pressed', String(extra));
    const t = PAINT_TOOLS[paintTool()] ?? { name: 'Tool', icon: 'paint' as IconName };
    $('paint-tool-name').textContent = t.name;
    const title = $('paint-tool-title');
    if (title.dataset.icon !== t.icon) { title.dataset.icon = t.icon; decorateIcons(title.parentElement!); }
    if (tab === 'paint') apply();
  };
  for (const bar of toolBars) new MutationObserver(renderTool).observe(bar, { attributes: true, subtree: true, attributeFilter: ['class'] });
  more.addEventListener('click', () => {
    const fold = $<HTMLDetailsElement>('tools-more');
    if (host.panelShut()) host.openPanel();
    fold.open = true;
    fold.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    fold.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
  });

  // ---------- every other workspace: its sections, each a tool ----------
  const map = $('rail-map');
  const renderMap = () => {
    const buttons: HTMLElement[] = [];
    let group: string | undefined;
    for (const d of sectionsOf(tab).filter(usable)) {
      const head = d.querySelector('summary h2');
      const full = (head?.textContent ?? '').trim();
      const key = keyOf(d);
      const ic = head?.getAttribute('data-icon');
      // a line between a workspace's groups of tools
      if (buttons.length && d.dataset.railGroup && d.dataset.railGroup !== group) buttons.push(Object.assign(document.createElement('div'), { className: 'rail-sep' }));
      group = d.dataset.railGroup;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rail-btn';
      b.dataset.section = key;
      if (ic && isIcon(ic)) b.dataset.icon = ic;
      b.title = full;
      b.setAttribute('aria-pressed', 'false');
      const label = document.createElement('span');
      label.className = 'rail-name';
      label.textContent = SHORT[key] ?? full; // a soft hyphen (­) in it may break a long word
      b.append(label);
      b.addEventListener('click', () => { if (host.panelShut()) host.openPanel(); show(key); });
      buttons.push(b);
    }
    map.replaceChildren(...buttons);
    decorateIcons(map);
  };

  // ---------- the tool shown ----------
  /** The tool to show in the workspace shown (the one chosen, or the first there is), and the sections it shows (its own first). */
  const current = (): { key: string; sections: string[] } => {
    if (tab === 'paint') { const t = paintTool(); return { key: t, sections: paintSections(t, !!document.getElementById('stamps-list')) }; }
    const key = pickTool(sectionsOf(tab).filter(usable).map(keyOf), chosen[tab]);
    return { key, sections: key ? [key] : [] };
  };

  // the main button of the tool shown, moved to the panel's foot (a mark where it goes back)
  const moved = new Map<HTMLElement, Comment>();
  /** the notes kept with a row of buttons (a failure under Remesh's, say): the elements after it marked data-foot-note */
  const notesAfter = (el: Element) => { const out: Element[] = []; for (let n = el.nextElementSibling; n?.hasAttribute('data-foot-note'); n = n.nextElementSibling) out.push(n); return out; };
  const putBack = () => { for (const [el, mark] of moved) { const notes = notesAfter(el); mark.replaceWith(el); el.after(...notes); delete el.dataset.toolOf; } moved.clear(); };

  // the head follows the tool's heading as it changes (the paint tool's name, the cut chosen)
  let watched: Element | null = null;
  const headWatch = new MutationObserver(() => renderHead());
  const renderHead = () => {
    const h2 = watched;
    const title = (h2?.textContent ?? '').trim();
    $('panel-tool-title').textContent = title;
    const ic = h2?.getAttribute('data-icon');
    const box = $('panel-tool-icon');
    if ((box.dataset.icon ?? '') !== (ic ?? '')) {
      box.replaceChildren();
      if (ic && isIcon(ic)) { box.dataset.icon = ic; decorateIcons(box.parentElement!); } else delete box.dataset.icon;
    }
    const line = tab === 'paint' ? PAINT_TOOLS[shownTool]?.line ?? '' : LINES[shownTool] ?? '';
    $('panel-tool-line').textContent = line;
    $('panel-tool-line').classList.toggle('hidden', !line);
    panel.classList.toggle('no-tool', !title);
  };

  /** Puts the tool of the workspace shown in the panel. */
  function apply() {
    const { key, sections } = current();
    const changed = key !== shownTool;
    shownTool = key;
    if (tab !== 'paint' && key && chosen[tab] !== key) { chosen[tab] = key; keep(); }
    const byKey = new Map(sectionsOf(tab).map((d) => [keyOf(d), d] as const));
    const main = byKey.get(sections[0] ?? '') ?? null;
    for (const [k, d] of byKey) {
      const at = sections.indexOf(k);
      d.classList.toggle('tool-on', at >= 0);
      d.classList.toggle('tool-main', at === 0);
      d.classList.toggle('tool-sub', at > 0);
      if (at >= 0 && !d.open) d.open = true;
    }
    // the head
    const h2 = main?.querySelector('summary h2') ?? null;
    if (h2 !== watched) {
      headWatch.disconnect();
      watched = h2;
      if (h2) headWatch.observe(h2, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-icon'] });
    }
    renderHead();
    // the foot: the tool's main button (left where it is while the same tool stays)
    if (changed || [...moved.keys()].some((el) => el.parentElement !== foot)) putBack();
    if (main && !moved.size) for (const el of [...main.children] as HTMLElement[]) {
      if (!el.classList.contains('actions')) continue;
      const mark = document.createComment(`${key}'s actions`);
      const notes = notesAfter(el);
      el.before(mark);
      el.dataset.toolOf = key;
      moved.set(el, mark);
      foot.append(el, ...notes);
    }
    // the rail
    for (const b of map.querySelectorAll<HTMLElement>('.rail-btn')) {
      const on = b.dataset.section === key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    renderSelect();
    if (changed) { panel.scrollTop = 0; closeHelp(); }
  }

  function show(key: string) {
    if (!tab || tab === 'paint') return;
    chosen[tab] = key;
    keep();
    apply();
  }

  function reveal(target: Element | string | null): boolean {
    let el: Element | null = null;
    try { el = typeof target === 'string' ? document.querySelector(target) : target; } catch { return false; }
    if (!el) return false;
    let d = el.closest<HTMLDetailsElement>('#panel-body details.section');
    // its main button, at the panel's foot now
    const at = el.closest<HTMLElement>('[data-tool-of]');
    if (!d && at) d = sectionsOf(tab).find((s) => keyOf(s) === at.dataset.toolOf) ?? null;
    if (!d) return false;
    const t = tabOf(d);
    if (!t || t === 'paint' || !usable(d)) return t === 'paint';
    const key = keyOf(d);
    if (t !== tab) { chosen[t] = key; keep(); return true; }
    if (key !== shownTool) show(key);
    return true;
  }
  onReveal((el) => { reveal(el); });

  // sections shown or hidden as the work goes (Remesh's on the edited model): the rail and the panel follow
  let remap = 0;
  new MutationObserver((records) => {
    if (!tab || tab === 'model') return;
    const flipped = records.some((r) => {
      const t = r.target as Element;
      if (!t.matches?.('details.section, [role="tabpanel"]')) return false;
      return /(^|\s)hidden(\s|$)/.test(r.oldValue ?? '') !== t.classList.contains('hidden');
    });
    if (!flipped) return;
    cancelAnimationFrame(remap);
    remap = requestAnimationFrame(() => { if (tab !== 'paint') renderMap(); apply(); });
  }).observe($('panel-body'), { attributes: true, subtree: true, attributeFilter: ['class'], attributeOldValue: true });

  // ---------- the help and the hints (hints.ts) ----------
  markHints($('panel'));
  markHints($('view-tools'));
  markHints($('right'));
  const { closeHelp } = setupHints(() => ({
    title: $('panel-tool-title').textContent ?? '',
    line: $('panel-tool-line').textContent ?? '',
    sections: [...document.querySelectorAll<HTMLElement>('#panel-body > .tab:not(.hidden) details.section.tool-on')],
  }));

  renderSelect();
  return {
    get tool() { return shownTool; },
    show,
    reveal,
    setTab(name: string) {
      tab = name;
      const which = name === 'model' ? 'model' : name === 'paint' ? 'paint' : 'map';
      for (const g of groups) g.classList.toggle('hidden', g.dataset.rail !== which);
      rail.dataset.workspace = name;
      $('view-tools-bar').classList.toggle('hidden', !VIEW_TOOLS_TABS.includes(name));
      // the panel's head: the workspace's icon and name over the tool's
      const tabButton = document.querySelector<HTMLElement>(`#tabs button[data-tab="${name}"]`);
      if (tabButton) {
        $('panel-ws-name').textContent = tabButton.querySelector('.tab-name')?.textContent ?? tabButton.textContent ?? '';
        const ic = $('panel-ws-icon');
        if (ic.dataset.icon !== tabButton.dataset.icon) { ic.dataset.icon = tabButton.dataset.icon; ic.replaceChildren(); decorateIcons(ic.parentElement!); }
      }
      if (which === 'map') renderMap(); else map.replaceChildren();
      shownTool = '';
      if (name === 'paint') renderTool(); else apply();
    },
  };
}
