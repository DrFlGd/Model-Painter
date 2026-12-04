// The right panel's Scene tab (History's place before 0.17): three folds, the
// model's parts (clean-tab.ts lists them, each with an eye), the Model
// section (its size, triangles, materials and parts, and badges: watertight,
// the printer's bed, the thin walls, each a button to where it is fixed when
// there is something to fix; scene-badges.ts says what) and History (the
// compare buttons, the model's steps and the paint's, on a timeline). The
// folds remember whether they are open. Also puts the icons on the view's
// controls and the panel's (icons.ts), and on the Export tab's buttons.

import { h } from './prepare-image.ts';
import { decorateIcons, icon } from './icons.ts';
import { sceneBadges, sceneNumbers, type BadgeGo, type SceneFacts } from './scene-badges.ts';

export interface ScenePanelHost {
  /** what is known of the model shown, or null when none is open */
  facts(): SceneFacts | null;
  /** goes where a badge's finding is fixed */
  go(where: BadgeGo): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const FOLDS_KEY = 'model-workshop-scene-folds';

export class ScenePanel {
  private queued = 0;

  constructor(private host: ScenePanelHost) {
    // the folds, open or shut as they were left
    let folds: Record<string, boolean> = {};
    try { folds = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? '{}') ?? {}; } catch { /* all open */ }
    for (const d of document.querySelectorAll<HTMLDetailsElement>('#rtab-history details.scene-fold')) {
      const key = d.dataset.fold ?? d.id;
      if (key in folds) d.open = folds[key];
      d.addEventListener('toggle', () => {
        folds[key] = d.open;
        try { localStorage.setItem(FOLDS_KEY, JSON.stringify(folds)); } catch { /* not kept */ }
      });
    }
    this.decorate();
  }

  /** The icons on the view's controls and the right panel (again after something was added there). */
  decorate(): void {
    decorateIcons($('stage'));
    decorateIcons($('right'));
    // the Export tab's buttons made in code (Open in slicer, the filament tools) get theirs too
    const slicer = document.getElementById('export-slicer');
    if (slicer && !slicer.dataset.icon) { slicer.dataset.icon = 'printer'; decorateIcons(slicer.parentElement ?? slicer); }
    const tools: Record<string, Parameters<typeof icon>[0]> = { 'fil-open': 'spool', 'fil-open-match': 'eyedropper', 'fil-open-shop': 'plus', 'pal-open': 'wand' };
    for (const [id, name] of Object.entries(tools)) {
      const b = document.getElementById(id);
      if (b && !b.dataset.icon) { b.dataset.icon = name; b.dataset.iconSize = '16'; }
    }
    decorateIcons($('rtab-export'));
  }

  /** The parts were listed again: their count in the fold's head. */
  parts(count: number): void {
    $('scene-parts-count').textContent = count > 1 ? `${count}` : '';
  }

  /** Draws the Model section again soon (cheap to call often: once a frame at most). */
  render(): void {
    if (this.queued) return;
    this.queued = requestAnimationFrame(() => { this.queued = 0; this.renderNow(); });
  }

  renderNow(): void {
    const f = this.host.facts();
    $('scene-model-none').classList.toggle('hidden', !!f);
    const numbers = $('scene-numbers'), badges = $('scene-badges');
    if (!f) { numbers.replaceChildren(); badges.replaceChildren(); return; }
    numbers.replaceChildren(...sceneNumbers(f).map(([k, v]) => h('div', { class: 'scene-number' }, h('dt', null, k), h('dd', null, v))));
    badges.replaceChildren(...sceneBadges(f).map((b) => {
      const attrs = { class: `badge ${b.tone}`, 'data-badge': b.id, title: b.title };
      return b.go
        ? h('button', { ...attrs, type: 'button', onclick: () => this.host.go(b.go!) }, icon(b.icon, 16), h('span', null, b.text), icon('chevronRight', 14))
        : h('span', attrs, icon(b.icon, 16), h('span', null, b.text));
    }));
    this.renderTimeline();
    // a button whose words were set again (Record, Stop and save…) gets its icon back
    decorateIcons($('right'));
  }

  /** The model steps' icons where they depend on what was done (Repairs, Cut or Remesh on the edited model). */
  private renderTimeline() {
    const fin = document.getElementById('ms-relief-finished');
    const title = document.getElementById('ms-relief-finished-title')?.textContent ?? '';
    const slot = fin?.querySelector<HTMLElement>('.ms-icon');
    const want = title === 'Repairs' ? 'repair' : title === 'Cut' ? 'cut' : 'remesh';
    if (slot && slot.dataset.icon !== want) { slot.dataset.icon = want; decorateIcons(fin!); }
  }
}
