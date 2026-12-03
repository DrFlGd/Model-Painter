// How the menus move the focus, and whether a button they press is hidden:
// apart from menus.ts so that the tests can load them.

/**
 * The index of the item an arrow key (or Home or End) moves to from `at`,
 * skipping disabled ones and going round; -1 when none can take the focus.
 */
export function nextIndex(enabled: readonly boolean[], at: number, key: string): number {
  const n = enabled.length;
  if (!enabled.some(Boolean)) return -1;
  if (key === 'Home') return enabled.indexOf(true);
  if (key === 'End') return enabled.lastIndexOf(true);
  const dir = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
  if (!dir) return at;
  let i = at < 0 ? (dir > 0 ? -1 : n) : at;
  for (let k = 0; k < n; k++) {
    i = (i + dir + n) % n;
    if (enabled[i]) return i;
  }
  return -1;
}

/** Whether `el` is hidden by its own or a parent's `hidden` class (a tab not shown does not count: its buttons still work). */
export function hiddenByClass(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e.getAttribute('role') === 'tabpanel') continue;
    if (e.classList.contains('hidden') || e.hasAttribute('hidden')) return true;
  }
  return false;
}
