// Where the picture generators' settings are kept, and how their requests go
// out (core/ai/images.ts). The desktop app keeps the settings in its data
// folder and sends the requests from its Rust side (src-tauri/src/ai.rs), so
// no browser rule blocks them; a browser keeps them in this site's storage
// and sends them itself, which a provider has to allow (OpenAI does; a local
// generator needs its own setting for it).

import { desktop } from './desktop.ts';
import { allowedUrl, type Http, type HttpResponse, type ProviderSettings } from '../core/ai/images.ts';

const KEY = 'model-workshop-ai';

async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args as never, headers ? { headers } : undefined);
}

/** Where the settings are kept, in words for the Settings. */
export const settingsPlace = desktop
  ? 'Kept on this computer only, in the app\'s data folder, and sent only to the generator you choose.'
  : 'Kept in this browser\'s storage for this site, where anything running on the page could read it, and sent only to the generator you choose. The desktop app keeps it in its own folder instead.';

const clean = (s: Partial<ProviderSettings> | null): ProviderSettings | null =>
  s && typeof s === 'object' ? { provider: (s.provider ?? '') as ProviderSettings['provider'], key: s.key ?? '', url: s.url ?? '', model: s.model ?? '' } : null;

/** The settings saved, or null when there are none. */
export async function loadSettings(): Promise<ProviderSettings | null> {
  try {
    const text = desktop ? await invoke<string>('ai_settings_read') : localStorage.getItem(KEY) ?? '';
    return text ? clean(JSON.parse(text)) : null;
  } catch { return null; }
}

export async function saveSettings(s: ProviderSettings): Promise<void> {
  const text = JSON.stringify(clean(s));
  if (desktop) await invoke('ai_settings_write', { settings: text });
  else localStorage.setItem(KEY, text);
}

/** Forgets the settings, the key with them. */
export async function forgetSettings(): Promise<void> {
  if (desktop) await invoke('ai_settings_write', { settings: '{}' });
  else localStorage.removeItem(KEY);
}

/** Sends a generator's request: through the desktop app, or the browser's fetch. */
export const http: Http = async (r) => {
  if (!allowedUrl(r.url)) throw new Error(`Model Workshop only asks the providers or a generator on your computer or network, not ${new URL(r.url).host}`);
  if (desktop) {
    const meta = encodeURIComponent(JSON.stringify({ url: r.url, method: r.method, headers: Object.entries(r.headers) }));
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('ai_request', r.body ?? new Uint8Array(0), { 'x-request': meta });
    const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const n = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
    const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as { status: number; headers: [string, string][] };
    return { status: head.status, headers: Object.fromEntries(head.headers), body: bytes.slice(4 + n) };
  }
  let res: Response;
  try {
    res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body as BodyInit | undefined });
  } catch (e) {
    throw new Error(`Couldn't reach ${new URL(r.url).host}: in a browser the generator has to allow requests from this page (a local one needs its CORS setting), or use the desktop app. (${(e as Error).message})`);
  }
  const out: HttpResponse = { status: res.status, headers: {}, body: new Uint8Array(await res.arrayBuffer()) };
  res.headers.forEach((v, k) => { out.headers[k.toLowerCase()] = v; });
  return out;
};
