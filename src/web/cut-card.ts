// The selected cut's card, at the top left of the view: its title (Cut 2), a
// chevron that folds it to that title, and a × that puts the cut down. The
// Cut tab (cut-tab.ts) fills the controls in it (direction, position, the
// free cut's angles, Pick a point, the joint and its details). The card is
// only shown on Cut, while a cut is chosen; whether it is folded is
// remembered. Self-contained: its own markup (#cut-card in index.html) and
// its own styles (cut-card.css), so other cards over the view can follow it.

import './cut-card.css';
import { decorateIcons } from './icons.ts';

const KEY = 'model-painter-cut-card';

export class CutCard {
  private el: HTMLElement;
  private body: HTMLElement;
  private fold: HTMLButtonElement;
  private folded = false;
  /** the × or Esc: the cut put down */
  onClose: (() => void) | null = null;

  constructor() {
    this.el = document.getElementById('cut-card')!;
    this.body = document.getElementById('cut-card-body')!;
    this.fold = document.getElementById('cut-card-fold') as HTMLButtonElement;
    try { this.folded = localStorage.getItem(KEY) === 'folded'; } catch { /* open */ }
    this.fold.onclick = () => this.setFolded(!this.folded);
    (document.getElementById('cut-card-close') as HTMLButtonElement).onclick = () => this.onClose?.();
    // a press on the card is the card's: the view under it doesn't take it
    for (const ev of ['pointerdown', 'wheel', 'dblclick'] as const) this.el.addEventListener(ev, (e) => e.stopPropagation());
    this.paintFold();
  }

  /** Shows the card titled `title`, or hides it (null). */
  show(title: string | null): void {
    this.el.classList.toggle('hidden', title === null);
    if (title !== null) document.getElementById('cut-card-title')!.textContent = title;
  }

  /** A field typed in gives up the focus, so what a drag in the view changes shows in it. */
  letGo(): void {
    const a = document.activeElement;
    if (a instanceof HTMLElement && this.el.contains(a)) a.blur();
  }

  get shown(): boolean { return !this.el.classList.contains('hidden'); }
  get isFolded(): boolean { return this.folded; }

  setFolded(on: boolean): void {
    this.folded = on;
    try { localStorage.setItem(KEY, on ? 'folded' : 'open'); } catch { /* not kept */ }
    this.paintFold();
  }

  private paintFold() {
    this.body.classList.toggle('hidden', this.folded);
    this.el.classList.toggle('folded', this.folded);
    this.fold.setAttribute('aria-expanded', String(!this.folded));
    this.fold.title = this.folded ? 'Open the card' : 'Fold the card to its title';
    this.fold.setAttribute('aria-label', this.fold.title);
    this.fold.dataset.icon = this.folded ? 'chevronRight' : 'chevronDown';
    this.fold.replaceChildren();
    decorateIcons(this.fold.parentElement!);
  }
}
