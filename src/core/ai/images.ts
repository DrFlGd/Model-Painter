// Making a picture from words, for painting a model from it: a texture that
// repeats over the model's UVs, or a concept picture of it from the front or
// side to project onto it as a photo. The picture comes from a generator the
// person chooses and sets up themselves (their own key, or their own
// generator running on their computer): OpenAI's Images API, Stability AI's
// Stable Image API, or a local Automatic1111 (Stable Diffusion web UI) or
// ComfyUI. Each is an ImageProvider; all of them talk through one `Http`
// function the page gives them (the desktop app sends the requests from its
// Rust side, so a browser's cross-origin rules don't block them), which also
// lets the tests answer with recorded responses: no key or network there.
//
// The key goes in a request to its own provider and nowhere else.

export type ProviderId = 'openai' | 'stability' | 'automatic1111' | 'comfyui';

export interface HttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: Uint8Array;
}
export interface HttpResponse {
  status: number;
  /** names in lower case */
  headers: Record<string, string>;
  body: Uint8Array;
}
export type Http = (request: HttpRequest) => Promise<HttpResponse>;

/** What the person set up: which generator, and their key or its address. */
export interface ProviderSettings {
  provider: ProviderId | '';
  /** the person's API key (OpenAI, Stability) */
  key?: string;
  /** where a local generator answers (Automatic1111, ComfyUI) */
  url?: string;
  /** a model name: OpenAI's (gpt-image-1, dall-e-3), or the checkpoint a ComfyUI workflow loads */
  model?: string;
}

export type PictureKind = 'texture' | 'front' | 'side';

export interface GenerateRequest {
  /** what the person typed */
  prompt: string;
  kind: PictureKind;
  /** pixels, square for a texture */
  size: number;
  negative?: string;
  seed?: number;
}

export interface GeneratedPicture {
  bytes: Uint8Array;
  /** image/png, image/jpeg… */
  type: string;
  /** what was asked for, the words added included */
  prompt: string;
}

export interface ImageProvider {
  id: ProviderId;
  label: string;
  /** needs the person's API key */
  key: boolean;
  /** needs the address of the generator */
  url: boolean;
  /** the address it answers at when left empty */
  defaultUrl?: string;
  defaultModel?: string;
  /** how to set it up, for the Settings */
  help: string;
  generate(request: GenerateRequest, settings: ProviderSettings, http: Http, wait?: (ms: number) => Promise<void>): Promise<GeneratedPicture>;
}

/** The words added to what the person typed, so the picture suits painting from it. */
export function fullPrompt(r: GenerateRequest): string {
  const what = r.prompt.trim();
  switch (r.kind) {
    case 'texture': return `${what}. Seamless tileable texture, flat even lighting, no shadows or highlights, viewed straight on, fills the whole image.`;
    case 'front': return `${what}. Orthographic front view, the whole object centred and upright, flat even lighting, no shadows, plain white background, clear distinct colours.`;
    case 'side': return `${what}. Orthographic side view from the right, the whole object centred and upright, flat even lighting, no shadows, plain white background, clear distinct colours.`;
  }
}

const NEGATIVE = 'shadows, highlights, reflections, text, watermark, frame, border, blurry';

// ---------------------------------------------------------------------------
// bytes, text and base64

const encoder = new TextEncoder(), decoder = new TextDecoder();
export const utf8 = (s: string) => encoder.encode(s);
export const text = (b: Uint8Array) => decoder.decode(b);

export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

/** What kind of picture the bytes are, from their first bytes. */
export function pictureType(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  return null;
}

function picture(bytes: Uint8Array, prompt: string): GeneratedPicture {
  const type = pictureType(bytes);
  if (!type) throw new Error('The generator answered with something that is not a picture');
  return { bytes, type, prompt };
}

/** The JSON of a response, or an error saying what the provider said went wrong. */
function json(r: HttpResponse, who: string): any {
  let body: any = null;
  try { body = JSON.parse(text(r.body)); } catch { /* not JSON */ }
  if (r.status >= 200 && r.status < 300 && body !== null) return body;
  const said = body?.error?.message ?? body?.errors?.join?.('; ') ?? body?.message ?? body?.detail ?? body?.error ?? (body ? '' : text(r.body).slice(0, 200));
  if (r.status === 401 || r.status === 403) throw new Error(`${who} did not accept the key${said ? `: ${said}` : ''}`);
  if (r.status === 429) throw new Error(`${who} says too many requests or no credit left${said ? `: ${said}` : ''}`);
  throw new Error(`${who} answered ${r.status}${said ? `: ${typeof said === 'string' ? said : JSON.stringify(said)}` : ''}`);
}

const jsonRequest = (url: string, body: unknown, headers: Record<string, string> = {}): HttpRequest =>
  ({ url, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...headers }, body: utf8(JSON.stringify(body)) });

/** A multipart/form-data body of text fields. */
export function formData(fields: Record<string, string>, boundary = 'model-workshop-form-boundary'): { body: Uint8Array; type: string } {
  const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  return { body: utf8(parts.join('') + `--${boundary}--\r\n`), type: `multipart/form-data; boundary=${boundary}` };
}

const needKey = (s: ProviderSettings, who: string) => {
  const k = s.key?.trim();
  if (!k) throw new Error(`Add your ${who} API key in the generator settings first`);
  return k;
};
const base = (s: ProviderSettings, p: ImageProvider) => (s.url?.trim() || p.defaultUrl || '').replace(/\/+$/, '');

// ---------------------------------------------------------------------------
// OpenAI Images

/** The sizes OpenAI's models make, nearest the shape asked for. */
function openaiSize(model: string, kind: PictureKind): string {
  if (kind === 'texture') return '1024x1024';
  return model.startsWith('dall-e-3') ? '1024x1792' : model.startsWith('dall-e-2') ? '1024x1024' : '1024x1536';
}

export function openaiRequest(r: GenerateRequest, s: ProviderSettings): HttpRequest {
  const model = s.model?.trim() || 'gpt-image-1';
  const body: Record<string, unknown> = { model, prompt: fullPrompt(r), n: 1, size: openaiSize(model, r.kind) };
  // the DALL·E models answer with a link unless asked for the picture itself; gpt-image-1 always sends it
  if (model.startsWith('dall-e')) body.response_format = 'b64_json';
  return jsonRequest('https://api.openai.com/v1/images/generations', body, { authorization: `Bearer ${needKey(s, 'OpenAI')}` });
}

export function openaiPicture(res: HttpResponse, prompt: string): GeneratedPicture {
  const body = json(res, 'OpenAI');
  const b64 = body?.data?.[0]?.b64_json;
  if (typeof b64 !== 'string') throw new Error('OpenAI sent no picture back');
  return picture(fromBase64(b64), prompt);
}

export const OPENAI: ImageProvider = {
  id: 'openai', label: 'OpenAI Images', key: true, url: false, defaultModel: 'gpt-image-1',
  help: 'Make an API key at platform.openai.com (API keys), with credit on the account, and paste it here. The model is gpt-image-1 unless you name another (dall-e-3).',
  async generate(r, s, http) {
    const req = openaiRequest(r, s);
    return openaiPicture(await http(req), fullPrompt(r));
  },
};

// ---------------------------------------------------------------------------
// Stability AI (Stable Image Core)

export function stabilityRequest(r: GenerateRequest, s: ProviderSettings): HttpRequest {
  const fields: Record<string, string> = {
    prompt: fullPrompt(r),
    negative_prompt: r.negative?.trim() || NEGATIVE,
    aspect_ratio: r.kind === 'texture' ? '1:1' : '2:3',
    output_format: 'png',
  };
  if (r.seed !== undefined) fields.seed = String(r.seed);
  const form = formData(fields);
  return {
    url: 'https://api.stability.ai/v2beta/stable-image/generate/core', method: 'POST',
    headers: { authorization: `Bearer ${needKey(s, 'Stability AI')}`, accept: 'application/json', 'content-type': form.type },
    body: form.body,
  };
}

export function stabilityPicture(res: HttpResponse, prompt: string): GeneratedPicture {
  const body = json(res, 'Stability AI');
  if (body?.finish_reason === 'CONTENT_FILTERED') throw new Error('Stability AI filtered the picture out: try other words');
  if (typeof body?.image !== 'string') throw new Error('Stability AI sent no picture back');
  return picture(fromBase64(body.image), prompt);
}

export const STABILITY: ImageProvider = {
  id: 'stability', label: 'Stability AI', key: true, url: false,
  help: 'Make an API key at platform.stability.ai (account, API keys), with credit, and paste it here. Pictures come from Stable Image Core.',
  async generate(r, s, http) {
    return stabilityPicture(await http(stabilityRequest(r, s)), fullPrompt(r));
  },
};

// ---------------------------------------------------------------------------
// Automatic1111 (Stable Diffusion web UI), on your computer

export function automatic1111Request(r: GenerateRequest, s: ProviderSettings): HttpRequest {
  const size = Math.round(Math.min(Math.max(r.size, 256), 2048) / 64) * 64;
  return jsonRequest(`${base(s, AUTOMATIC1111)}/sdapi/v1/txt2img`, {
    prompt: fullPrompt(r),
    negative_prompt: r.negative?.trim() || NEGATIVE,
    width: size,
    height: r.kind === 'texture' ? size : Math.round((size * 1.5) / 64) * 64,
    steps: 25,
    cfg_scale: 7,
    seed: r.seed ?? -1,
    // the web UI's own seamless tiling, for a texture
    tiling: r.kind === 'texture',
    n_iter: 1,
    batch_size: 1,
  });
}

export function automatic1111Picture(res: HttpResponse, prompt: string): GeneratedPicture {
  const body = json(res, 'Automatic1111');
  const b64 = body?.images?.[0];
  if (typeof b64 !== 'string') throw new Error('Automatic1111 sent no picture back');
  return picture(fromBase64(b64), prompt);
}

export const AUTOMATIC1111: ImageProvider = {
  id: 'automatic1111', label: 'Automatic1111 (on your computer)', key: false, url: true, defaultUrl: 'http://127.0.0.1:7860',
  help: 'Start the Stable Diffusion web UI with --api (and, in a browser, --cors-allow-origins with this page\'s address). Its address is http://127.0.0.1:7860 unless you changed it.',
  async generate(r, s, http) {
    return automatic1111Picture(await http(automatic1111Request(r, s)), fullPrompt(r));
  },
};

// ---------------------------------------------------------------------------
// ComfyUI, on your computer: a plain text-to-picture workflow queued, waited for, and its picture fetched

/** ComfyUI's text-to-picture workflow (its API format), with the words, size and checkpoint. */
export function comfyWorkflow(r: GenerateRequest, s: ProviderSettings): Record<string, unknown> {
  const size = Math.round(Math.min(Math.max(r.size, 256), 2048) / 64) * 64;
  return {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: s.model?.trim() || 'sd_xl_base_1.0.safetensors' } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: size, height: r.kind === 'texture' ? size : Math.round((size * 1.5) / 64) * 64, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: fullPrompt(r), clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: r.negative?.trim() || NEGATIVE, clip: ['4', 1] } },
    '3': { class_type: 'KSampler', inputs: { seed: r.seed ?? Math.floor(Math.random() * 2 ** 32), steps: 25, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'ModelWorkshop', images: ['8', 0] } },
  };
}

export function comfyQueueRequest(r: GenerateRequest, s: ProviderSettings): HttpRequest {
  return jsonRequest(`${base(s, COMFYUI)}/prompt`, { prompt: comfyWorkflow(r, s), client_id: 'model-workshop' });
}

/** The first picture a finished prompt's history lists, or null while it is not done. */
export function comfyOutput(history: any, id: string): { filename: string; subfolder: string; type: string } | null {
  const entry = history?.[id];
  if (!entry) return null;
  if (entry.status?.status_str === 'error') {
    const msg = entry.status?.messages?.find?.((m: any) => m?.[0] === 'execution_error')?.[1]?.exception_message;
    throw new Error(`ComfyUI could not make it${msg ? `: ${msg}` : ''}`);
  }
  for (const out of Object.values(entry.outputs ?? {}) as any[]) {
    const img = out?.images?.[0];
    if (img?.filename) return { filename: img.filename, subfolder: img.subfolder ?? '', type: img.type ?? 'output' };
  }
  if (entry.status?.completed) throw new Error('ComfyUI finished without a picture');
  return null;
}

export const COMFYUI: ImageProvider = {
  id: 'comfyui', label: 'ComfyUI (on your computer)', key: false, url: true, defaultUrl: 'http://127.0.0.1:8188', defaultModel: 'sd_xl_base_1.0.safetensors',
  help: 'Start ComfyUI (in a browser, with --enable-cors-header). Its address is http://127.0.0.1:8188 unless you changed it; name the checkpoint file to use (one in its models/checkpoints folder).',
  async generate(r, s, http, wait = (ms) => new Promise((res) => setTimeout(res, ms))) {
    const queued = json(await http(comfyQueueRequest(r, s)), 'ComfyUI');
    if (queued?.node_errors && Object.keys(queued.node_errors).length) throw new Error(`ComfyUI turned the workflow down: ${JSON.stringify(queued.node_errors).slice(0, 300)}`);
    const id = queued?.prompt_id;
    if (typeof id !== 'string') throw new Error('ComfyUI did not queue the picture');
    const root = base(s, COMFYUI);
    // wait for it, up to 10 minutes
    for (let i = 0; i < 600; i++) {
      const out = comfyOutput(json(await http({ url: `${root}/history/${encodeURIComponent(id)}`, method: 'GET', headers: { accept: 'application/json' } }), 'ComfyUI'), id);
      if (out) {
        const q = new URLSearchParams({ filename: out.filename, subfolder: out.subfolder, type: out.type });
        const res = await http({ url: `${root}/view?${q}`, method: 'GET', headers: {} });
        if (res.status !== 200) throw new Error(`ComfyUI answered ${res.status} for the picture`);
        return picture(res.body, fullPrompt(r));
      }
      await wait(1000);
    }
    throw new Error('ComfyUI took more than 10 minutes');
  },
};

export const PROVIDERS: ImageProvider[] = [OPENAI, STABILITY, AUTOMATIC1111, COMFYUI];

export const providerOf = (id: string): ImageProvider | null => PROVIDERS.find((p) => p.id === id) ?? null;

/** Why the settings can't make a picture yet, or null when they can. */
export function missing(s: ProviderSettings | null): string | null {
  const p = s ? providerOf(s.provider) : null;
  if (!s || !p) return 'No picture generator is set up yet.';
  if (p.key && !s.key?.trim()) return `${p.label} needs your API key.`;
  return null;
}

/** Makes a picture with the generator set up. */
export function generatePicture(r: GenerateRequest, s: ProviderSettings, http: Http, wait?: (ms: number) => Promise<void>): Promise<GeneratedPicture> {
  if (!r.prompt.trim()) return Promise.reject(new Error('Say what the picture should show'));
  const why = missing(s);
  if (why) return Promise.reject(new Error(why));
  return providerOf(s.provider)!.generate(r, s, http, wait);
}

/** Only these addresses are ever asked (the desktop's Rust side checks the same). */
export function allowedUrl(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (u.protocol === 'https:' && (host === 'api.openai.com' || host === 'api.stability.ai')) return true;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (host === 'localhost' || host.endsWith('.local') || host === '::1') return true;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }
  return /^f[cd][0-9a-f]{2}:/.test(host);
}
