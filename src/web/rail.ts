// The tool rail at the far left, and the head of the settings panel beside it.
// The rail holds the workspace's tools:
// - Model: the five ways Select picks faces (pressing one ticks that choice
//   under Select and turns Select on the model on; pressing the lit one turns
//   it off; the rail follows the section's own controls too), then Resize,
//   Rotate, Flip and Mirror with their popovers (shell.ts), then Least support
//   and Lay flat (lay-flat-tool.ts).
// - Paint: the paint tools (main.ts listens to them by `data-tool`), and More
//   for the rarer ones under the Tool section, whose heading names the tool in
//   use.
// - Every other workspace: a map of its sections. Pressing one opens it and
//   brings it into sight; the one in sight is marked.
// The panel's head shows the workspace's name and icon.

import { decorateIcons, isIcon, type IconName } from './icons.ts';
import { openSection } from './shell.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** A section's name on the rail, where its heading is too long for two short lines (by its fold's key). */
export const SHORT: Record<string, string> = {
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
  'tex-pick': 'One texture',
  'tex-custom': 'Custom',
  'tex-photo': 'Photo',
  'relief-preview': 'Preview',
  'remesh-refine': 'Refine',
  'remesh-displace': 'Displace',
  'remesh-simplify': 'Simplify',
  'remesh-colours': 'Colour relief',
  'remesh-bump': 'Bump',
  'cut-place': 'Cuts',
  'cut-edit': 'This cut',
  'cut-run': 'Cut it',
  'printer-step': 'Printer',
  'print-colours': 'Colour changes',
  'print-layers': 'By layer',
  'print-checks': 'Checks',
  'print-plate': 'Plate',
  'print-thickness': 'Walls',
  'print-look': 'Look',
};

/** The longest a line of a rail label may be, in characters (two lines at most, at the rail's width). */
export const RAIL_LINE = 10;

/** A rail label broken into lines of at most `RAIL_LINE` characters at its spaces (a soft hyphen breaks a long word). */
export function railLines(label: string): string[] {
  const words = label.split(' ').flatMap((w) => {
    const at = w.indexOf('\u00ad');
    return at > 0 && w.replace('\u00ad', '').length > RAIL_LINE ? [`${w.slice(0, at)}-`, w.slice(at + 1)] : [w.replace('\u00ad', '')];
  });
  const lines: string[] = [];
  for (const w of words) {
    const last = lines.length - 1;
    if (last >= 0 && !lines[last].endsWith('-') && `${lines[last]} ${w}`.length <= RAIL_LINE) lines[last] += ` ${w}`;
    else lines.push(w);
  }
  return lines;
}

/**
 * Which of the sections (their tops, in order, from the top of the scroll
 * box's view) is the one in sight: the last whose top has reached the view's
 * top (with a little slack), or the first; -1 with none. (At the end of the
 * scroll, where the last ones cannot reach the top, the rail's tracker looks
 * further itself.)
 */
export function sectionInView(tops: readonly number[], slack = 24): number {
  if (!tops.length) return -1;
  let at = 0;
  for (let i = 0; i < tops.length; i++) if (tops[i] <= slack) at = i;
  return at;
}

/** The paint tools: names and icons for the Tool section's heading (main.ts's own, and tools/paint-tools.ts's under More tools). */
const PAINT_TOOLS: Record<string, { name: string; icon: IconName }> = {
  brush: { name: 'Brush', icon: 'brush' },
  bucket: { name: 'Fill', icon: 'fill' },
  text: { name: 'Text', icon: 'text' },
  image: { name: 'Image', icon: 'image' },
  pick: { name: 'Pick a colour', icon: 'eyedropper' },
  corners: { name: 'Corners', icon: 'corners' },
  measure: { name: 'Measure', icon: 'measure' },
  line: { name: 'Line', icon: 'pathLine' },
  shape: { name: 'Shape', icon: 'shapes' },
  band: { name: 'Band', icon: 'band' },
  height: { name: 'Height and slope', icon: 'height' },
  pattern: { name: 'Pattern', icon: 'pattern' },
  parts: { name: 'Parts', icon: 'splitParts' },
  clean: { name: 'Clean up', icon: 'cleanUp' },
};

export interface Rail {
  /** A workspace is shown: its tools or its sections on the rail, its name on the panel's head. */
  setTab(name: string): void;
}

export interface RailHost {
  /** the settings panel is shut */
  panelShut(): boolean;
  /** opens the settings panel */
  openPanel(): void;
}

export function setupRail(host: RailHost): Rail {
  const rail = $('rail');
  const groups = [...rail.querySelectorAll<HTMLElement>('[data-rail]')];
  const panel = $('panel');
  let tab = '';

  // ---------- Model: the ways Select picks faces ----------
  const pick = $<HTMLButtonElement>('clean-pick');
  const modeButtons = [...rail.querySelectorAll<HTMLButtonElement>('[data-select-mode]')];
  const mode = () => document.querySelector<HTMLInputElement>('input[name="select-mode"]:checked')?.value ?? 'surface';
  const selecting = () => pick.getAttribute('aria-pressed') === 'true';
  const renderSelect = () => {
    for (const b of modeButtons) {
      const on = selecting() && b.dataset.selectMode === mode();
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = pick.disabled;
    }
  };
  for (const b of modeButtons) b.addEventListener('click', () => {
    if (selecting() && b.dataset.selectMode === mode()) { pick.click(); return; }
    const radio = $<HTMLInputElement>(`select-mode-${b.dataset.selectMode}`);
    if (!radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (!selecting()) pick.click();
    const step = $('select-step');
    openSection(step.querySelector('summary'));
    if (!host.panelShut()) step.scrollIntoView({ block: 'nearest' });
    renderSelect();
  });
  new MutationObserver(renderSelect).observe(pick, { attributes: true, attributeFilter: ['aria-pressed', 'disabled'] });
  $('select-mode').addEventListener('change', renderSelect);
  renderSelect();

  // ---------- buttons that press another (Least support) ----------
  for (const b of rail.querySelectorAll<HTMLButtonElement>('[data-press]')) b.addEventListener('click', () => $(b.dataset.press!)?.click());

  // ---------- Paint: the tool in use, lit, and named over its settings ----------
  const more = $<HTMLButtonElement>('rail-paint-more');
  const toolBars = ['paint-tools', 'paint-tools-rare', 'paint-tools-more'].map((id) => document.getElementById(id)).filter((x): x is HTMLElement => !!x);
  const renderTool = () => {
    let using: string | null = null;
    for (const bar of toolBars) for (const b of bar.querySelectorAll<HTMLButtonElement>('button[data-tool]')) {
      const on = b.classList.contains('active');
      b.setAttribute('aria-pressed', String(on));
      if (on && !using) using = b.dataset.tool!;
    }
    const extra = !!using && !!$('paint-tools-more')?.querySelector('button.active');
    more.classList.toggle('active', extra);
    more.setAttribute('aria-pressed', String(extra));
    const t = (using && PAINT_TOOLS[using]) || { name: 'Tool', icon: 'paint' as IconName };
    $('paint-tool-name').textContent = t.name;
    const title = $('paint-tool-title');
    if (title.dataset.icon !== t.icon) { title.dataset.icon = t.icon; decorateIcons(title.parentElement!); }
  };
  for (const bar of toolBars) new MutationObserver(renderTool).observe(bar, { attributes: true, subtree: true, attributeFilter: ['class'] });
  more.addEventListener('click', () => {
    const fold = $<HTMLDetailsElement>('tools-more');
    const opening = !fold.open || more.getAttribute('aria-pressed') !== 'true';
    if (host.panelShut()) host.openPanel();
    openSection(fold.querySelector('summary'));
    fold.open = true;
    if (opening) fold.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    fold.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
  });
  renderTool();

  // ---------- every other workspace: a map of its sections ----------
  const map = $('rail-map');
  let sections: HTMLDetailsElement[] = [];
  let quietUntil = 0;
  const visible = (d: HTMLElement) => !d.classList.contains('hidden') && !d.closest('.hidden:not([role="tabpanel"])');
  const keyOf = (d: HTMLElement) => d.dataset.fold || d.id;
  const renderMap = () => {
    const root = $(`tab-${tab}`);
    sections = root ? [...root.querySelectorAll<HTMLDetailsElement>('details.section')].filter(visible) : [];
    const buttons: HTMLElement[] = [];
    let sub: Element | null = null;
    for (const d of sections) {
      const head = d.querySelector('summary h2');
      const full = (head?.textContent ?? '').trim();
      const name = SHORT[keyOf(d)] ?? full;
      const ic = head?.getAttribute('data-icon');
      // the Texture tab's Basic and Advanced parts, a line between them
      const part = d.closest('[role="tabpanel"]:not(.tab)');
      if (buttons.length && part !== sub) buttons.push(Object.assign(document.createElement('div'), { className: 'rail-sep' }));
      sub = part;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rail-btn';
      b.dataset.section = keyOf(d);
      if (ic && isIcon(ic)) b.dataset.icon = ic;
      b.title = part ? `${full} (${part.getAttribute('aria-labelledby') === 'tex-sub-advanced' ? 'Advanced' : 'Basic'})` : full;
      const label = document.createElement('span');
      label.className = 'rail-name';
      label.textContent = name; // a soft hyphen (\u00ad) in it may break a long word
      b.append(label);
      b.addEventListener('click', () => go(d, b));
      buttons.push(b);
    }
    map.replaceChildren(...buttons);
    decorateIcons(map);
    track();
  };
  const go = (d: HTMLDetailsElement, b: HTMLElement) => {
    if (host.panelShut()) host.openPanel();
    // in the Texture tab's other part: that part shown first
    const part = d.closest<HTMLElement>('[role="tabpanel"]:not(.tab)');
    if (part?.classList.contains('hidden')) document.querySelector<HTMLButtonElement>(`[aria-controls="${part.id}"]`)?.click();
    d.open = true;
    quietUntil = performance.now() + 700;
    mark(b);
    d.scrollIntoView({ block: 'start', behavior: 'smooth' });
    d.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
  };
  const mark = (on: HTMLElement | null) => {
    for (const b of map.querySelectorAll<HTMLElement>('.rail-btn')) {
      const is = b === on;
      b.classList.toggle('active', is);
      if (is) b.setAttribute('aria-current', 'location'); else b.removeAttribute('aria-current');
    }
  };
  // the section in sight, as the panel scrolls
  let frame = 0;
  const track = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!sections.length || map.classList.contains('hidden') || performance.now() < quietUntil) return;
      const shown = sections.filter((d) => !d.closest('.hidden:not(.tab)'));
      const top = panel.getBoundingClientRect().top + ($('panel').querySelector<HTMLElement>('.panel-head')?.offsetHeight ?? 0);
      const atEnd = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 2;
      let at = sectionInView(shown.map((d) => d.getBoundingClientRect().top - top));
      if (atEnd && shown.length) {
        // at the end of the scroll the last sections can't reach the top: the first of them wholly in sight past the one at the top
        const bottom = panel.getBoundingClientRect().bottom;
        const last = shown.length - 1;
        if (shown[last].getBoundingClientRect().top - top > 24 && shown[last].getBoundingClientRect().bottom <= bottom + 1 && at < last && shown[at].getBoundingClientRect().bottom - top < 40) at = at + 1;
      }
      const key = at >= 0 ? keyOf(shown[at]) : '';
      mark(map.querySelector<HTMLElement>(`.rail-btn[data-section="${CSS.escape(key)}"]`));
    });
  };
  panel.addEventListener('scroll', track, { passive: true });
  panel.addEventListener('toggle', track, true);
  // sections shown or hidden as the work goes (Remesh's Preview, a cut chosen on Cut): the map follows
  let remap = 0;
  new MutationObserver((records) => {
    if (!['pose', 'repair', 'textures', 'relief', 'cut', 'print'].includes(tab)) return;
    if (!records.some((r) => (r.target as Element).matches?.('details.section, [role="tabpanel"]'))) return;
    cancelAnimationFrame(remap);
    remap = requestAnimationFrame(renderMap);
  }).observe($('panel-body'), { attributes: true, subtree: true, attributeFilter: ['class'] });

  return {
    setTab(name: string) {
      tab = name;
      const which = name === 'model' ? 'model' : name === 'paint' ? 'paint' : 'map';
      for (const g of groups) g.classList.toggle('hidden', g.dataset.rail !== which);
      rail.dataset.workspace = name;
      if (which === 'map') renderMap(); else map.replaceChildren();
      // the panel's head: the workspace's icon and name
      const tabButton = document.querySelector<HTMLElement>(`#tabs button[data-tab="${name}"]`);
      if (tabButton) {
        $('panel-ws-name').textContent = tabButton.querySelector('.tab-name')?.textContent ?? tabButton.textContent ?? '';
        const ic = $('panel-ws-icon');
        if (ic.dataset.icon !== tabButton.dataset.icon) { ic.dataset.icon = tabButton.dataset.icon; decorateIcons(ic.parentElement!); }
      }
      if (name === 'paint') renderTool();
      if (name === 'model') renderSelect();
    },
  };
}
