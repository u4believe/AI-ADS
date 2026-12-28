/**
 * Website banners from one photo. The headline, button and logo are drawn by Craft (Inter, bundled under
 * assets/fonts with its OFL licence), never by the image model, which garbles text. Every standard size from the
 * brief is laid out for its shape and squeezed under the Nigerian mobile target (about 50 KB); Google Display gets its
 * two text-free pictures (1.91:1 and 1:1), since Google adds the words itself.
 *
 * The photo is a picture the owner kept in the studio, or one made from the creative brief: Qwen4 Max directs it
 * (product centred, room around it, no text), GPT Image makes it, Qwen4 Max checks it (one redo).
 */
import { join } from 'node:path';
import sharp, { type OverlayOptions, type Sharp } from 'sharp';
import type { Gateway } from '../../core/ai/gateway.ts';
import { generateImage } from '../../core/ai/media.ts';
import { DIRECTION_SYSTEM, DirectionOut, REVIEW_SYSTEM, ReviewOut, referenceImages } from './creative.ts';
import type { Db } from '../../core/db.ts';
import { ACCOUNTS, post } from '../../core/ledger.ts';
import { usageFor } from '../../core/usage.ts';
import { SIZES } from '../../core/openweb/data.ts';
import { emit } from '../../platform/outbox.ts';
import { loadBytes, saveBytes } from './store.ts';

const FONT = join(process.cwd(), 'assets', 'fonts', 'Inter.ttf');
export const TARGET_BYTES = 50 * 1024;
const HARD_LIMIT = 150 * 1024;
/** The sizes worth making for a small budget: the brief's first- and second-priority sizes. */
export const BANNER_SIZES = SIZES.filter((s) => s.priority <= 2).map((s) => s.size);
export const GOOGLE_SIZES = { google_landscape: [1200, 628], google_square: [1200, 1200] } as const;

export class BannerError extends Error {}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Text as a transparent picture, as large as fits the box. */
async function textBlock(text: string, maxW: number, maxH: number, color: string, startPt: number): Promise<{ img: Buffer; w: number; h: number } | null> {
  for (let pt = startPt; pt >= 7; pt -= 1) {
    const img = await sharp({ text: { text: `<span foreground="${color}" font_weight="bold">${esc(text)}</span>`, font: `Inter ${pt}`, fontfile: FONT, rgba: true, width: maxW, dpi: 72, wrap: 'word' } }).png().toBuffer();
    const m = await sharp(img).metadata();
    if ((m.height ?? 0) <= maxH && (m.width ?? 0) <= maxW) return { img, w: m.width!, h: m.height! };
  }
  return null;
}

/** A rounded button with its label. */
async function button(label: string, maxW: number, h: number): Promise<{ img: Buffer; w: number; h: number } | null> {
  const t = await textBlock(label, maxW - 16, h - 6, '#18181b', Math.max(8, Math.round(h * 0.5)));
  if (!t) return null;
  const w = Math.min(maxW, t.w + 20);
  const pill = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${h / 2}" fill="#ffffff"/></svg>`);
  const img = await sharp(pill).composite([{ input: t.img, left: Math.round((w - t.w) / 2), top: Math.round((h - t.h) / 2) }]).png().toBuffer();
  return { img, w, h };
}

async function logoBadge(logo: Buffer | null, size: number): Promise<Buffer | null> {
  if (!logo || size < 18) return null;
  const inner = await sharp(logo).resize(size - 6, size - 6, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).png().toBuffer();
  return sharp({ create: { width: size, height: size, channels: 3, background: '#ffffff' } }).composite([{ input: inner, left: 3, top: 3 }]).png().toBuffer();
}

/** As small a JPEG as still looks clean, under the target where possible and never over Google's hard limit. */
async function squeeze(img: Sharp): Promise<Buffer> {
  const raw = await img.png().toBuffer();
  let out = raw;
  for (const q of [86, 78, 70, 62, 54, 46, 40]) {
    out = await sharp(raw).jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (out.length <= TARGET_BYTES) return out;
  }
  if (out.length > HARD_LIMIT) throw new BannerError('A banner came out too large to use.');
  return out;
}

/** One banner of one size: the photo, the headline, the button and the logo, laid out for its shape. */
export async function composeBanner(photo: Buffer, size: string, headline: string, cta: string, logo: Buffer | null): Promise<Buffer> {
  const [w, h] = size.split('x').map(Number);
  const ratio = w / h;
  const pad = Math.max(4, Math.round(Math.min(w, h) * 0.06));
  const layers: OverlayOptions[] = [];
  let base: Sharp;

  if (ratio >= 3) {
    // A strip: the photo on the left, the words on a dark panel on the right.
    const pw = Math.min(Math.round(h * 1.3), Math.round(w * 0.38));
    const pic = await sharp(photo).resize(pw, h, { fit: 'cover', position: 'centre' }).toBuffer();
    base = sharp({ create: { width: w, height: h, channels: 3, background: '#141416' } });
    layers.push({ input: pic, left: 0, top: 0 });
    const btn = w - pw > 300 ? await button(cta, Math.round((w - pw) * 0.32), Math.min(36, Math.round(h * 0.42))) : null;
    const textW = w - pw - pad * 2 - (btn ? btn.w + pad : 0);
    const t = await textBlock(headline, textW, h - pad * 2, '#ffffff', Math.round(h * 0.34));
    if (t) layers.push({ input: t.img, left: pw + pad, top: Math.round((h - t.h) / 2) });
    if (btn) layers.push({ input: btn.img, left: w - pad - btn.w, top: Math.round((h - btn.h) / 2) });
    const lb = h >= 90 ? await logoBadge(logo, Math.round(h * 0.3)) : null;
    if (lb) layers.push({ input: lb, left: pad, top: pad });
  } else if (ratio <= 0.6) {
    // Tall: the photo on top, the words below.
    const ph = Math.round(h * 0.6);
    const pic = await sharp(photo).resize(w, ph, { fit: 'cover', position: 'centre' }).toBuffer();
    base = sharp({ create: { width: w, height: h, channels: 3, background: '#141416' } });
    layers.push({ input: pic, left: 0, top: 0 });
    const t = await textBlock(headline, w - pad * 2, Math.round((h - ph) * 0.55), '#ffffff', Math.round(w * 0.12));
    if (t) layers.push({ input: t.img, left: pad, top: ph + pad });
    const btn = await button(cta, w - pad * 2, Math.min(44, Math.round(w * 0.14)));
    if (btn) layers.push({ input: btn.img, left: pad, top: h - pad - btn.h });
    const lb = await logoBadge(logo, Math.round(w * 0.18));
    if (lb) layers.push({ input: lb, left: pad, top: pad });
  } else {
    // A box: the photo fills it; the words sit on a shaded lower part.
    base = sharp(photo).resize(w, h, { fit: 'cover', position: 'centre' });
    const band = Math.round(h * 0.46);
    layers.push({ input: Buffer.from(`<svg width="${w}" height="${band}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.45" stop-color="#000" stop-opacity="0.65"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/></linearGradient></defs><rect width="${w}" height="${band}" fill="url(#g)"/></svg>`), left: 0, top: h - band });
    const btn = await button(cta, Math.round(w * 0.5), Math.min(34, Math.round(h * 0.13)));
    const t = await textBlock(headline, w - pad * 2, band - pad * 3 - (btn?.h ?? 0), '#ffffff', Math.round(h * 0.1));
    if (t && btn) {
      layers.push({ input: t.img, left: pad, top: h - pad - btn.h - pad - t.h });
      layers.push({ input: btn.img, left: pad, top: h - pad - btn.h });
    } else if (t) layers.push({ input: t.img, left: pad, top: h - pad - t.h });
    const lb = await logoBadge(logo, Math.round(Math.min(w, h) * 0.16));
    if (lb) layers.push({ input: lb, left: pad, top: pad });
  }
  return squeeze(base.composite(layers));
}

/** Google Display's text-free pictures, cut from the same photo. */
export async function googlePictures(photo: Buffer): Promise<Record<keyof typeof GOOGLE_SIZES, Buffer>> {
  const cut = async ([w, h]: readonly [number, number]) => sharp(photo).resize(w, h, { fit: 'cover', position: 'centre' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  return { google_landscape: await cut(GOOGLE_SIZES.google_landscape), google_square: await cut(GOOGLE_SIZES.google_square) };
}

// ---- Asking for banners, and the worker's part ------------------------------------------------------------------

/** What a banner set needs from core: the creative brief it was made for, if any (sent with the request). */
export interface BannerContext { brief?: { headlines?: string[]; designDirection?: string[] } | null }

export async function requestBanners(db: Db, clientId: string, o: { briefId: number | null; sourceCreativeId?: number | null; headline: string; cta: string; context?: BannerContext }): Promise<number> {
  const headline = o.headline.trim().slice(0, 90), cta = o.cta.trim().slice(0, 24);
  if (headline.length < 3 || cta.length < 2) throw new BannerError('Give a headline and a button label.');
  if (o.sourceCreativeId && !(await db.one("SELECT 1 FROM creatives WHERE id = ? AND client_id = ? AND kind = 'image' AND status = 'ready'", [o.sourceCreativeId, clientId]))) {
    throw new BannerError('Choose one of your own finished pictures.');
  }
  if (!o.sourceCreativeId) {
    const usage = await usageFor(db, clientId);
    if (!usage.active || usage.ai_left_usd_micro <= 0) throw new BannerError('Your AI allowance for this month is used up.');
  }
  const row = await db.one<{ id: number }>("INSERT INTO banner_sets (client_id, brief_id, source_creative_id, status, headline, cta, context) VALUES (?,?,?, 'queued', ?, ?, ?::jsonb) RETURNING id",
    [clientId, o.briefId, o.sourceCreativeId ?? null, headline, cta, JSON.stringify(o.context ?? {})]);
  await db.run("INSERT INTO jobs (client_id, kind, payload) VALUES (?, 'banners', ?::jsonb)", [clientId, JSON.stringify({ banner_set_id: row!.id })]);
  return Number(row!.id);
}

export async function runBanners(db: Db, gateway: Gateway, clientId: string, setId: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  const set = await db.one<any>('SELECT * FROM banner_sets WHERE id = ? AND client_id = ?', [setId, clientId]);
  if (!set || set.status !== 'queued') return;
  await db.run("UPDATE banner_sets SET status = 'working' WHERE id = ?", [setId]);
  try {
    let photo: Buffer;
    let mime = 'image/png';
    if (set.source_creative_id) {
      const c = await db.one<{ data: Buffer | null; blob_key: string | null; mime: string }>('SELECT data, blob_key, mime FROM creatives WHERE id = ? AND client_id = ?', [set.source_creative_id, clientId]);
      const bytes = c ? await loadBytes(c) : null;
      if (!c || !bytes) throw new BannerError('The chosen picture is gone.');
      photo = bytes; mime = c.mime;
    } else {
      const brief = set.context?.brief ? { output: { copy: { headlines: set.context.brief.headlines ?? [] }, designDirection: set.context.brief.designDirection ?? [] } } : null;
      const refs = await referenceImages(db, clientId);
      const direction = await gateway.generate({
        clientId, task: 'creative_direction', promptVersion: 'banner_direction.v1', system: DIRECTION_SYSTEM,
        user: [`## TASK\nThe background photo for website banners, aspect 16:9. Keep the product in the centre third with plain, uncluttered space around it: the banners crop it to many shapes and put words over the lower part. No text at all.`,
          `## THE BANNER\n${JSON.stringify({ headline: set.headline, offer: brief?.output?.copy?.headlines?.[0] ?? null, design: brief?.output?.designDirection ?? [] })}`,
          `## REFERENCE PICTURES (in the order attached)\n${JSON.stringify(refs.map((r) => ({ id: r.id, kind: r.kind, name: r.name })))}`].join('\n\n'),
        images: refs.slice(0, 8), schema: DirectionOut, maxTokens: 3000,
      });
      const used = refs.filter((r) => direction.reference_ids.includes(r.id));
      let prompt = `${direction.prompt}\nAvoid: ${[...direction.avoid, 'any text or letters', 'clutter at the edges'].join('; ')}`;
      let best: { data: Buffer; mime: string; score: number; review: unknown } | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const m = await generateImage({ prompt, aspectRatio: '16:9', references: used.length ? used : refs.slice(0, 4) }, fetchImpl);
        await db.tx(async (q) => {
          const r = await q.one<{ id: number }>("INSERT INTO ai_requests (client_id, task, prompt_version, provider, model, input, cost_usd_micro, status) VALUES (?, 'banner_image', 'media', 'openrouter', ?, ?::jsonb, ?, 'ok') RETURNING id",
            [clientId, m.model, JSON.stringify({ prompt: prompt.slice(0, 4000) }), m.costUsdMicro]);
          if (m.costUsdMicro > 0) await post(q, { kind: 'ai_cost', clientId, reference: `ai:${r!.id}`, memo: `banner_image on ${m.model}`,
            entries: [{ account: ACCOUNTS.aiExpense, direction: 'debit', amount: m.costUsdMicro, currency: 'USD_MICRO' }, { account: ACCOUNTS.aiPayable, direction: 'credit', amount: m.costUsdMicro, currency: 'USD_MICRO' }] });
        });
        const review = await gateway.generate({ clientId, task: 'creative_review', promptVersion: 'banner_review.v1', system: REVIEW_SYSTEM,
          user: `## THE SHOT ASKED FOR\n${direction.concept}\n${direction.prompt}\nThe first picture attached is the generated one; the rest are the owner's references.`,
          images: [{ mime: m.mime, base64: m.data.toString('base64') }, ...used.slice(0, 4)], schema: ReviewOut, maxTokens: 1500 });
        const score = review.natural + review.brand_fit + review.matches_brief;
        if (!best || score > best.score) best = { data: m.data, mime: m.mime, score, review };
        if (review.verdict === 'keep') break;
        prompt = `${prompt}\nFix from the last try: ${review.fix}`;
      }
      photo = best!.data; mime = best!.mime;
      await db.run('UPDATE banner_sets SET review = ?::jsonb WHERE id = ?', [JSON.stringify(best!.review), setId]);
    }
    const logoBuf = await logoOf(db, clientId);
    const made: [string, Buffer][] = [];
    for (const size of BANNER_SIZES) made.push([size, await composeBanner(photo, size, set.headline, set.cta, logoBuf)]);
    for (const [k, v] of Object.entries(await googlePictures(photo))) made.push([k, v]);
    const saved: [string, Awaited<ReturnType<typeof saveBytes>>][] = [];
    for (const [size, data] of made) saved.push([size, await saveBytes(clientId, 'image/jpeg', data, fetchImpl)]);
    const base = await saveBytes(clientId, mime, photo, fetchImpl);
    await db.tx(async (q) => {
      for (const [size, s] of saved) await q.run('INSERT INTO banners (set_id, size, mime, data, blob_key) VALUES (?,?,?,?,?) ON CONFLICT (set_id, size) DO UPDATE SET data = excluded.data, blob_key = excluded.blob_key', [setId, size, 'image/jpeg', s.data, s.blob_key]);
      await q.run("UPDATE banner_sets SET status = 'ready', base_mime = ?, base_data = ?, base_blob_key = ? WHERE id = ?", [mime, base.data, base.blob_key, setId]);
      await emit(q, 'media', 'media.ready', { client_id: clientId, kind: 'banners', id: setId }, `media.ready:banners:${setId}`);
    });
  } catch (err) {
    await db.run("UPDATE banner_sets SET status = 'failed', error = ? WHERE id = ?", [(err instanceof Error ? err.message : String(err)).slice(0, 500), setId]);
    if (!(err instanceof BannerError)) throw err;
  }
}

/** The owner's latest logo, if they uploaded one. */
export async function logoOf(db: Db, clientId: string): Promise<Buffer | null> {
  const logo = await db.one<{ data: Buffer | null; blob_key: string | null }>("SELECT data, blob_key FROM brand_assets WHERE client_id = ? AND kind = 'logo' ORDER BY created_at DESC LIMIT 1", [clientId]);
  return logo ? loadBytes(logo) : null;
}
