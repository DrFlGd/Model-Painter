import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  allowedUrl, automatic1111Request, comfyQueueRequest, formData, fullPrompt, generatePicture, missing, openaiRequest, pictureType, stabilityRequest, text,
  type HttpRequest, type HttpResponse, type ProviderSettings,
} from '../src/core/ai/images.ts';

// recorded-style answers: the shapes each provider documents, with a tiny PNG; no key or network here
const fixture = (name: string) => readFileSync(new URL(`./fixtures/ai/${name}`, import.meta.url));
const PNG = new Uint8Array(fixture('picture.png'));
const FAKE_KEY = 'test-key-not-real';

/** An Http that answers each request with the next recorded response, and keeps the requests. */
function recorded(...answers: [number, Uint8Array | string][]) {
  const asked: HttpRequest[] = [];
  const http = async (r: HttpRequest): Promise<HttpResponse> => {
    asked.push(r);
    const a = answers.shift();
    if (!a) throw new Error(`no answer recorded for ${r.method} ${r.url}`);
    const body = typeof a[1] === 'string' ? new Uint8Array(fixture(a[1])) : a[1];
    return { status: a[0], headers: { 'content-type': 'application/json' }, body };
  };
  return { http, asked };
}
const bodyJson = (r: HttpRequest) => JSON.parse(text(r.body!));

test('the words added suit painting: a seamless texture, or a plain front view', () => {
  assert.match(fullPrompt({ prompt: ' mossy stone ', kind: 'texture', size: 1024 }), /^mossy stone\. Seamless tileable texture/);
  assert.match(fullPrompt({ prompt: 'a red dragon', kind: 'front', size: 1024 }), /front view.*plain white background/);
  assert.match(fullPrompt({ prompt: 'a red dragon', kind: 'side', size: 1024 }), /side view/);
});

test('OpenAI: the request, the picture back, and a refused key', async () => {
  const s: ProviderSettings = { provider: 'openai', key: FAKE_KEY };
  const req = openaiRequest({ prompt: 'bark', kind: 'texture', size: 1024 }, s);
  assert.equal(req.url, 'https://api.openai.com/v1/images/generations');
  assert.equal(req.headers.authorization, `Bearer ${FAKE_KEY}`);
  assert.deepEqual({ ...bodyJson(req), prompt: undefined }, { model: 'gpt-image-1', n: 1, size: '1024x1024', prompt: undefined });
  // DALL·E is asked for the picture itself, not a link, and is tall for a front view
  const dalle = bodyJson(openaiRequest({ prompt: 'knight', kind: 'front', size: 1024 }, { ...s, model: 'dall-e-3' }));
  assert.equal(dalle.response_format, 'b64_json');
  assert.equal(dalle.size, '1024x1792');
  const ok = recorded([200, 'openai-generations.json']);
  const pic = await generatePicture({ prompt: 'bark', kind: 'texture', size: 1024 }, s, ok.http);
  assert.equal(pic.type, 'image/png');
  assert.deepEqual(pic.bytes, PNG);
  const no = recorded([401, 'openai-error-401.json']);
  await assert.rejects(generatePicture({ prompt: 'bark', kind: 'texture', size: 1024 }, s, no.http), /OpenAI did not accept the key: Incorrect API key/);
});

test('Stability AI: a form with the words, the picture back, filtered and out of credit', async () => {
  const s: ProviderSettings = { provider: 'stability', key: FAKE_KEY };
  const req = stabilityRequest({ prompt: 'scales', kind: 'texture', size: 1024, seed: 9 }, s);
  assert.equal(req.url, 'https://api.stability.ai/v2beta/stable-image/generate/core');
  assert.equal(req.headers.accept, 'application/json');
  assert.match(req.headers['content-type'], /^multipart\/form-data; boundary=/);
  const form = text(req.body!);
  assert.match(form, /name="prompt"\r\n\r\nscales\. Seamless/);
  assert.match(form, /name="aspect_ratio"\r\n\r\n1:1\r\n/);
  assert.match(form, /name="output_format"\r\n\r\npng\r\n/);
  assert.match(form, /name="seed"\r\n\r\n9\r\n/);
  assert.ok(form.endsWith('--\r\n'));
  const pic = await generatePicture({ prompt: 'scales', kind: 'texture', size: 1024 }, s, recorded([200, 'stability-core.json']).http);
  assert.deepEqual(pic.bytes, PNG);
  await assert.rejects(generatePicture({ prompt: 'x', kind: 'front', size: 1024 }, s, recorded([200, 'stability-filtered.json']).http), /filtered/);
  await assert.rejects(generatePicture({ prompt: 'x', kind: 'front', size: 1024 }, s, recorded([402, 'stability-error-402.json']).http), /402: You lack sufficient credits/);
});

test('Automatic1111: txt2img with tiling for a texture, at its address', async () => {
  const s: ProviderSettings = { provider: 'automatic1111', url: 'http://127.0.0.1:7860/' };
  const req = automatic1111Request({ prompt: 'brick', kind: 'texture', size: 1000 }, s);
  assert.equal(req.url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
  const b = bodyJson(req);
  assert.equal(b.tiling, true);
  assert.equal(b.width, 1024);
  assert.equal(b.height, 1024);
  assert.equal(req.headers.authorization, undefined, 'no key goes to a local generator');
  assert.equal(bodyJson(automatic1111Request({ prompt: 'dragon', kind: 'front', size: 512 }, { provider: 'automatic1111' })).tiling, false);
  assert.equal(automatic1111Request({ prompt: 'x', kind: 'front', size: 512 }, { provider: 'automatic1111' }).url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
  const pic = await generatePicture({ prompt: 'brick', kind: 'texture', size: 1024 }, s, recorded([200, 'automatic1111-txt2img.json']).http);
  assert.deepEqual(pic.bytes, PNG);
});

test('ComfyUI: the workflow queued, waited for, and its picture fetched', async () => {
  const s: ProviderSettings = { provider: 'comfyui', url: 'http://localhost:8188', model: 'my_model.safetensors' };
  const q = comfyQueueRequest({ prompt: 'wood', kind: 'texture', size: 768, seed: 5 }, s);
  assert.equal(q.url, 'http://localhost:8188/prompt');
  const wf = bodyJson(q).prompt;
  assert.equal(wf['4'].inputs.ckpt_name, 'my_model.safetensors');
  assert.equal(wf['5'].inputs.width, 768);
  assert.equal(wf['3'].inputs.seed, 5);
  assert.match(wf['6'].inputs.text, /^wood\. Seamless/);
  const rec = recorded([200, 'comfyui-prompt.json'], [200, 'comfyui-history-running.json'], [200, 'comfyui-history-done.json'], [200, PNG]);
  let waits = 0;
  const pic = await generatePicture({ prompt: 'wood', kind: 'texture', size: 768 }, s, rec.http, async () => { waits++; });
  assert.deepEqual(pic.bytes, PNG);
  assert.equal(waits, 1);
  assert.equal(rec.asked[1].url, 'http://localhost:8188/history/5c0b4e3a-2f7e-4a54-9d0e-4b1f1c9e7a11');
  assert.equal(rec.asked[3].url, 'http://localhost:8188/view?filename=ModelWorkshop_00007_.png&subfolder=&type=output');
  const bad = recorded([200, 'comfyui-prompt.json'], [200, 'comfyui-history-error.json']);
  await assert.rejects(generatePicture({ prompt: 'wood', kind: 'texture', size: 768 }, s, bad.http, async () => {}), /Value not in list: ckpt_name/);
});

test('nothing set up: says what is missing, and asks nobody', async () => {
  assert.equal(missing(null), 'No picture generator is set up yet.');
  assert.match(missing({ provider: 'openai' })!, /needs your API key/);
  assert.equal(missing({ provider: 'automatic1111' }), null);
  const rec = recorded();
  await assert.rejects(generatePicture({ prompt: 'x', kind: 'texture', size: 512 }, { provider: '' }, rec.http), /No picture generator/);
  await assert.rejects(generatePicture({ prompt: '  ', kind: 'texture', size: 512 }, { provider: 'automatic1111' }, rec.http), /Say what/);
  assert.equal(rec.asked.length, 0);
});

test('only the providers and generators on this computer or network are asked', () => {
  for (const ok of ['https://api.openai.com/v1/images/generations', 'https://api.stability.ai/v2beta/x', 'http://127.0.0.1:7860/sdapi', 'http://localhost:8188/prompt', 'http://192.168.1.20:7860/', 'http://10.0.0.5/', 'http://172.20.1.1/', 'http://gpu-box.local:8188/', 'http://[::1]:8188/'])
    assert.ok(allowedUrl(ok), ok);
  for (const no of ['http://api.openai.com/v1/images', 'https://example.com/', 'https://api.openai.com.evil.com/', 'http://8.8.8.8/', 'http://172.32.0.1/', 'file:///etc/passwd', 'https://user:pw@api.openai.com/', 'not a url'])
    assert.ok(!allowedUrl(no), no);
});

test('pictures are told by their bytes; a form body is plain text fields', () => {
  assert.equal(pictureType(PNG), 'image/png');
  assert.equal(pictureType(Uint8Array.from([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(pictureType(Uint8Array.from([1, 2, 3])), null);
  const f = formData({ a: '1' }, 'B');
  assert.equal(text(f.body), '--B\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--B--\r\n');
  assert.equal(f.type, 'multipart/form-data; boundary=B');
});
