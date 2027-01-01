/**
 * Making pictures and video clips through OpenRouter's media APIs (openrouter.ai/docs, image and video generation):
 *   - images: POST /api/v1/images {model, prompt, n, aspect_ratio, response_format: "b64_json", input_references}
 *     → {data: [{b64_json, media_type}], usage: {cost}}. Up to 16 reference images, as data URLs.
 *   - video:  POST /api/v1/videos {model, prompt, duration, aspect_ratio, input_references | frame_images} → 202 {id, polling_url, status};
 *     poll polling_url until completed | failed | cancelled | expired; download unsigned_urls[0] with the API key.
 * Models: AIADS_IMAGE_MODEL (default openai/gpt-image-2.5-sunburst: up to 16 reference images) and AIADS_VIDEO_MODEL
 * (default meta/muse-video-2: 4–30 s, 720p, about $0.08 per second). Qwen4 Max directs and reviews
 * (src/core/creative.ts); these models only generate.
 * With AIADS_FAKE_AI=1, a plain placeholder picture is made instead and nothing is charged.
 */
import { deflateSync } from 'node:zlib';
import type { InputImage } from './gateway.ts';

export const imageModel = () => process.env.AIADS_IMAGE_MODEL?.trim() || 'openai/gpt-image-2.5-sunburst';
export const videoModel = () => process.env.AIADS_VIDEO_MODEL?.trim() || 'meta/muse-video-2';
const OR = 'https://openrouter.ai/api/v1';
/** Only providers that do not collect or train on what we send: requests can hold owners' logos and photos. */
const PRIVACY = { data_collection: 'deny' } as const;

export class MediaError extends Error {}

export interface MediaResult { mime: string; data: Buffer; costUsdMicro: number; model: string }

const fake = () => process.env.AIADS_FAKE_AI === '1';
function key(): string {
  const k = process.env.OPENROUTER_API_KEY;
  if (!k) throw new MediaError('Set OPENROUTER_API_KEY: pictures and videos are made through OpenRouter.');
  return k;
}
const dataUrl = (im: InputImage) => `data:${im.mime};base64,${im.base64}`;

async function call(fetchImpl: typeof fetch, path: string, body: unknown): Promise<any> {
  const res = await fetchImpl(`${OR}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${key()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...(body as object), provider: PRIVACY }), signal: AbortSignal.timeout(180_000),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new MediaError(`OpenRouter ${path.slice(1)}: ${json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

export async function generateImage(o: { prompt: string; aspectRatio: string; references: InputImage[] }, fetchImpl: typeof fetch = fetch): Promise<MediaResult> {
  if (fake()) return { mime: 'image/png', data: placeholderPng(o.aspectRatio), costUsdMicro: 0, model: 'fake' };
  const json = await call(fetchImpl, '/images', {
    model: imageModel(), prompt: o.prompt, n: 1, aspect_ratio: o.aspectRatio, response_format: 'b64_json',
    ...(o.references.length ? { input_references: o.references.slice(0, 16).map((r) => ({ type: 'image_url', image_url: { url: dataUrl(r) } })) } : {}),
  });
  const item = json.data?.[0];
  if (!item?.b64_json) throw new MediaError('The image model returned no picture.');
  return { mime: item.media_type ?? 'image/png', data: Buffer.from(item.b64_json, 'base64'), costUsdMicro: Math.round(Number(json.usage?.cost ?? 0) * 1e6), model: imageModel() };
}

/**
 * Starts a video job from pictures: the one to bring to life first, then the owner's references. Muse Video 2 lists no
 * first-frame support and takes them as references; other models get the first picture as the opening frame.
 */
export async function startVideo(o: { prompt: string; aspectRatio: string; durationS: number; pictures: InputImage[] }, fetchImpl: typeof fetch = fetch): Promise<{ id: string; pollingUrl: string }> {
  if (fake()) return { id: `fake_${Date.now()}`, pollingUrl: 'fake' };
  const image = (im: InputImage) => ({ type: 'image_url', image_url: { url: dataUrl(im) } });
  const json = await call(fetchImpl, '/videos', {
    model: videoModel(), prompt: o.prompt, duration: o.durationS, aspect_ratio: o.aspectRatio, resolution: '720p',   // some models default lower
    ...(videoModel().startsWith('meta/muse-') ? { input_references: o.pictures.slice(0, 4).map(image) } : { frame_images: [{ ...image(o.pictures[0]!), frame_type: 'first_frame' }] }),
  });
  if (!json.id || !json.polling_url) throw new MediaError('The video model did not start a job.');
  return { id: String(json.id), pollingUrl: String(json.polling_url) };
}

/** Checks a video job: still going, failed, or done (with the clip). */
export async function pollVideo(pollingUrl: string, fetchImpl: typeof fetch = fetch): Promise<{ status: 'working' } | { status: 'failed'; error: string } | ({ status: 'done' } & MediaResult)> {
  if (pollingUrl === 'fake') return { status: 'failed', error: 'Stand-in mode makes no real video.' };
  const res = await fetchImpl(pollingUrl, { headers: { authorization: `Bearer ${key()}` }, signal: AbortSignal.timeout(30_000) });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new MediaError(`OpenRouter video status: ${json.error?.message ?? `HTTP ${res.status}`}`);
  if (['failed', 'cancelled', 'expired'].includes(json.status)) return { status: 'failed', error: json.error?.message ?? `The video job ${json.status}.` };
  if (json.status !== 'completed') return { status: 'working' };
  const url = json.unsigned_urls?.[0] ?? json.urls?.[0];
  if (!url) return { status: 'failed', error: 'The finished video had no download address.' };
  const file = await fetchImpl(url, { headers: { authorization: `Bearer ${key()}` }, signal: AbortSignal.timeout(120_000) });
  if (!file.ok) throw new MediaError(`Downloading the video failed: HTTP ${file.status}`);
  return { status: 'done', mime: file.headers.get('content-type')?.split(';')[0] || 'video/mp4', data: Buffer.from(await file.arrayBuffer()),
    costUsdMicro: Math.round(Number(json.usage?.cost ?? 0) * 1e6), model: videoModel() };
}

/** A plain grey placeholder in the right shape, for stand-in mode. */
export function placeholderPng(aspect: string): Buffer {
  const [w0, h0] = aspect.split(':').map(Number);
  const w = w0 && h0 ? (w0 >= h0 ? 96 : Math.round((96 * w0) / h0)) : 96;
  const h = w0 && h0 ? (h0 >= w0 ? 96 : Math.round((96 * h0) / w0)) : 96;
  const row = Buffer.alloc(1 + w * 3, 0x55); row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c;
}
