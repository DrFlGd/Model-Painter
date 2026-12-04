// One context menu for the model and Scene. Right drags stay with the view.
export interface ContextAction { id: string; label: string; run(): void; disabled?: boolean }
let menu: HTMLDivElement | null = null;
let returnFocus: HTMLElement | null = null;
function close(restore = false) {
  if (!menu) return;
  const focus = returnFocus;
  menu.remove();
  menu = null;
  returnFocus = null;
  if (restore && focus?.isConnected) focus.focus({ preventScroll: true });
}
export function openContextMenu(x: number, y: number, label: string, actions: ContextAction[]) {
  close();
  if (!actions.length) return;
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const el = document.createElement('div');
  el.id = 'context-menu';
  el.className = 'context-menu';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', label);
  for (const action of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.action = action.id;
    b.setAttribute('role', 'menuitem');
    b.textContent = action.label;
    b.disabled = !!action.disabled;
    b.onclick = () => { close(true); action.run(); };
    el.append(b);
  }
  document.body.append(el);
  menu = el;
  el.style.left = Math.max(4, Math.min(x, window.innerWidth - el.offsetWidth - 4)) + 'px';
  el.style.top = Math.max(4, Math.min(y, window.innerHeight - el.offsetHeight - 4)) + 'px';
  const enabled = () => [...el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  enabled()[0]?.focus({ preventScroll: true });
  el.addEventListener('keydown', (e) => {
    // Global keyboard shortcuts still work: dismiss the menu and let them reach the app.
    if (e.ctrlKey || e.metaKey) {
      if (e.key !== 'Control' && e.key !== 'Meta') close(true);
      return;
    }
    const items = enabled(), i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); close(true); return; }
    if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) && items.length) {
      e.preventDefault(); e.stopPropagation();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      items[next].focus({ preventScroll: true });
    } else e.stopPropagation();
  });
}
window.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target as Node)) close(); }, true);
window.addEventListener('keydown', (e) => {
  if (menu && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(true); }
}, true);
window.addEventListener('resize', () => close());
window.addEventListener('blur', () => close());
window.addEventListener('wheel', (e) => { if (menu && !menu.contains(e.target as Node)) close(); }, true);

/** Open on release, not the native contextmenu event (which can fire on press). */
export function onRightClick(canvas: HTMLElement, open: (x: number, y: number) => void) {
  let press: { id: number; x: number; y: number; dragged: boolean } | null = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('pointerdown', (e) => {
    if (e.button === 2 && e.target === canvas) press = { id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false };
    else press = null;
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.dragged = true;
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (press?.id !== e.pointerId || e.button !== 2) return;
    const p = press;
    press = null;
    if (!p.dragged && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 4) {
      const r = canvas.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) open(e.clientX, e.clientY);
    }
  });
  window.addEventListener('pointercancel', () => { press = null; }, true);
  window.addEventListener('blur', () => { press = null; });
}
