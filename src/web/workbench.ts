// The workbench's frame, set up once the page is: the icons, the menus and
// Help's dialogs (menus.ts), the tool rail and the panel's head (rail.ts), the
// status bar (statusbar.ts), and Export in the top bar, which shows the right
// panel's Export tab (opening the panel first if it is shut).

import { decorateIcons } from './icons.ts';
import { setupMenus, showAbout, showShortcuts } from './menus.ts';
import { setupRail, type Rail } from './rail.ts';
import { setupStatusBar } from './statusbar.ts';
import './tools.css';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function setupWorkbench(selectOn: () => void): Rail {
  const app = $('app');
  // Elements (its markup is another builder's to move): its icon given here when it has none
  const elements = document.querySelector<HTMLElement>('details.section[data-fold="model-elements"] summary h2:not([data-icon])');
  if (elements) elements.dataset.icon = 'part';
  decorateIcons(document);
  setupStatusBar();
  setupMenus();
  $('shortcuts').addEventListener('click', () => showShortcuts());
  $('about').addEventListener('click', () => showAbout());
  $('top-export').addEventListener('click', () => {
    if (app.classList.contains('right-collapsed')) $('right-collapse').click();
    $('export-tab-button').click();
  });
  return setupRail({
    panelShut: () => app.classList.contains('left-collapsed'),
    openPanel: () => { if (app.classList.contains('left-collapsed')) $('panel-collapse').click(); },
    selectOn,
  });
}
