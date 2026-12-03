// Generate a picture: a picture made from words by a generator the person
// sets up (core/ai/images.ts), to paint the model from: a texture that
// repeats over the model's UVs (it becomes a material's texture and opens in
// Prepare texture), or a front or side view of it to project as a photo
// (photo-tool.ts). The generator's settings (which one, the person's key or
// its address) are in the dialog's Settings, kept only on this computer
// (ai-http.ts); with none set up, the dialog says how to add one.

import './picture.css';
import { dialog, h } from './prepare-image.ts';
import { forgetSettings, http, loadSettings, saveSettings, settingsPlace } from './ai-http.ts';
import { desktop } from './desktop.ts';
import { generatePicture, missing, PROVIDERS, providerOf, type GeneratedPicture, type PictureKind, type ProviderSettings } from '../core/ai/images.ts';

export interface GenerateHost {
  /** the model's materials, for a texture to go on; empty without a model */
  materials(): { index: number; name: string }[];
  /** whether the model has UVs for a texture to follow */
  hasUvs(): boolean;
  /** makes the picture a material's texture and opens Prepare texture */
  useAsTexture(material: number, name: string, bytes: Uint8Array): Promise<void>;
  /** adds the picture as a photo to line up and project */
  projectAsPhoto(name: string, bytes: Uint8Array): Promise<void>;
  status(text: string): void;
}

const KINDS: [PictureKind, string][] = [
  ['texture', 'A texture to repeat over the model (its UVs)'],
  ['front', 'A front view of it, to project as a photo'],
  ['side', 'A side view of it, to project as a photo'],
];

/** Opens the dialog. */
export async function openGenerate(host: GenerateHost, kind: PictureKind = 'texture'): Promise<void> {
  let settings: ProviderSettings = (await loadSettings()) ?? { provider: '', key: '', url: '', model: '' };
  let got: GeneratedPicture | null = null;
  let running = false;
  const d = dialog('Generate a picture', false, () => { running = false; });
  d.element.id = 'ai-generate';
  d.element.classList.add('ai-dialog');

  const prompt = h('textarea', { id: 'ai-prompt', placeholder: 'What it should show: "weathered bronze with green patina", "a red and gold dragon"…' });
  const kindSelect = h('select', { id: 'ai-kind' }, ...KINDS.map(([k, label]) => h('option', { value: k, selected: k === kind }, label)));
  const note = h('p', { class: 'small muted', id: 'ai-note' });
  const result = h('div', { class: 'ai-result', id: 'ai-result' });
  const state = h('p', { class: 'small muted', id: 'ai-status' });
  const after = h('div', { class: 'row', id: 'ai-after' });
  const go = h('button', { type: 'button', class: 'primary', id: 'ai-go', onclick: () => void generate() }, 'Generate');

  // ---------- settings ----------
  const provider = h('select', { id: 'ai-provider' }, h('option', { value: '' }, 'None yet'), ...PROVIDERS.map((p) => h('option', { value: p.id }, p.label)));
  const key = h('input', { type: 'password', id: 'ai-key', autocomplete: 'off', spellcheck: false, placeholder: 'Your API key' });
  const url = h('input', { type: 'url', id: 'ai-url', spellcheck: false });
  const model = h('input', { type: 'text', id: 'ai-model', spellcheck: false });
  const help = h('p', { class: 'small muted', id: 'ai-help' });
  const keyRow = h('div', { class: 'ai-row' }, h('span', null, 'API key'), key);
  const urlRow = h('div', { class: 'ai-row' }, h('span', null, 'Address'), url);
  const modelRow = h('div', { class: 'ai-row' }, h('span', null, 'Model'), model);
  const saved = h('span', { class: 'small muted', id: 'ai-saved' });
  const settingsBox = h('details', { id: 'ai-settings' },
    h('summary', null, 'Settings: the picture generator'),
    h('p', { class: 'small muted' }, 'Pictures come from a generator you set up: OpenAI or Stability AI with your own API key (each picture is paid from your account with them), or Stable Diffusion running on your computer or network (Automatic1111 or ComfyUI, free). Nothing is sent anywhere else.'),
    h('div', { class: 'ai-row' }, h('span', null, 'Generator'), provider),
    help, keyRow, urlRow, modelRow,
    h('p', { class: `small ${desktop ? 'muted' : 'ai-warning'}` }, settingsPlace),
    h('div', { class: 'row' },
      h('button', { type: 'button', id: 'ai-save', onclick: () => void save() }, 'Save settings'),
      h('button', { type: 'button', id: 'ai-forget', title: 'Forget the generator and its key on this computer', onclick: () => void forget() }, 'Forget the key'),
      saved));

  const fill = () => {
    provider.value = settings.provider;
    key.value = settings.key ?? '';
    url.value = settings.url ?? '';
    model.value = settings.model ?? '';
    showProvider();
  };
  const showProvider = () => {
    const p = providerOf(provider.value);
    help.textContent = p ? p.help : 'Choose a generator.';
    keyRow.hidden = !p?.key;
    urlRow.hidden = !p?.url;
    modelRow.hidden = !(p?.id === 'openai' || p?.id === 'comfyui');
    url.placeholder = p?.defaultUrl ?? '';
    model.placeholder = p?.defaultModel ?? '';
  };
  provider.onchange = showProvider;
  const fromForm = (): ProviderSettings => ({ provider: provider.value as ProviderSettings['provider'], key: key.value.trim(), url: url.value.trim(), model: model.value.trim() });
  async function save() {
    settings = fromForm();
    try { await saveSettings(settings); saved.textContent = 'Saved.'; } catch (e) { saved.textContent = `Not saved: ${(e as Error).message}`; }
    refresh();
  }
  async function forget() {
    settings = { provider: '', key: '', url: '', model: '' };
    try { await forgetSettings(); saved.textContent = 'Forgotten.'; } catch (e) { saved.textContent = (e as Error).message; }
    fill();
    refresh();
  }

  const refresh = () => {
    const why = missing(settings);
    go.disabled = !!why || running;
    note.textContent = why
      ? `${why} Set one up in Settings below: your own OpenAI or Stability AI key, or Stable Diffusion on your computer (Automatic1111 or ComfyUI).`
      : `With ${providerOf(settings.provider)!.label}.${kindSelect.value === 'texture' && !host.hasUvs() ? ' This model has no UVs for a texture to follow: a front or side view to project suits it better.' : ''}`;
    if (why) settingsBox.open = true;
  };
  kindSelect.onchange = refresh;

  async function generate() {
    const k = kindSelect.value as PictureKind;
    running = true;
    refresh();
    state.textContent = `Asking ${providerOf(settings.provider)?.label ?? 'the generator'}… (this can take a minute)`;
    result.replaceChildren();
    after.replaceChildren();
    try {
      got = await generatePicture({ prompt: prompt.value, kind: k, size: 1024 }, settings, http);
      if (!running) return; // closed meanwhile
      const blob = new Blob([got.bytes as BlobPart], { type: got.type });
      const src = URL.createObjectURL(blob);
      result.replaceChildren(h('img', { src, alt: prompt.value, id: 'ai-picture' }));
      state.textContent = 'Here it is. Use it, or change the words and generate again.';
      showAfter(k);
    } catch (e) {
      state.textContent = `No picture: ${(e as Error).message}`;
    } finally {
      running = false;
      refresh();
    }
  }

  const fileName = () => `${(prompt.value.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'generated')}.${got?.type === 'image/jpeg' ? 'jpg' : got?.type === 'image/webp' ? 'webp' : 'png'}`;

  const showAfter = (k: PictureKind) => {
    if (!got) return;
    const bytes = got.bytes;
    const mats = host.materials();
    const target = h('select', { id: 'ai-material' }, ...mats.map((m) => h('option', { value: String(m.index) }, m.name)));
    after.replaceChildren(...[
      h('button', { type: 'button', class: k === 'texture' ? '' : 'primary', id: 'ai-project', disabled: !mats.length, title: 'Line it up with the model and paint from it, as a photo', onclick: async () => { d.close(); await host.projectAsPhoto(fileName(), bytes); } }, 'Project it as a photo…'),
      mats.length ? h('span', { class: 'row' },
        h('button', { type: 'button', class: k === 'texture' ? 'primary' : '', id: 'ai-texture', disabled: !host.hasUvs(), title: host.hasUvs() ? 'Make it this material\'s texture, then Paint custom texture' : 'The model has no UVs for a texture to follow', onclick: async () => { d.close(); await host.useAsTexture(Number(target.value), fileName(), bytes); } }, 'Use as the texture of'),
        target) : null,
      h('button', { type: 'button', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([bytes as BlobPart], { type: got!.type })), download: fileName() }); a.click(); } }, 'Save the picture…')].filter((e): e is HTMLElement => !!e));
  };

  d.body.append(
    note,
    h('div', { class: 'ai-row' }, h('span', null, 'Make'), kindSelect),
    prompt,
    h('div', { class: 'row' }, go),
    state, result, after,
    settingsBox);
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Close'));
  fill();
  refresh();
  prompt.focus();
}
