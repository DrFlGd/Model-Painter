// The interchange spec (docs/INTERCHANGE.md, also INTERCHANGE.md in the app's
// folder): what a model file must hold for Model Workshop's textures, relief
// and posing, shown from the header's Formats button.

import spec from '../../docs/INTERCHANGE.md?raw';
import { dialog, h } from './prepare-image.ts';

export function showFormats(): void {
  const d = dialog('File formats', true, () => {});
  d.element.id = 'formats-dialog';
  d.body.append(
    h('p', { class: 'muted' }, 'What a model file must hold for Model Workshop, for apps that make files for it. It is INTERCHANGE.md in the app\'s folder too.'),
    h('pre', { class: 'spec' }, spec),
  );
  d.footer.append(
    h('button', { type: 'button', onclick: () => void navigator.clipboard?.writeText(spec) }, 'Copy'),
    h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'),
  );
}
