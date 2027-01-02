/**
 * Website banners from one photo. The headline, button, logo, emojis and icons are drawn by Craft (./render.ts) in the
 * design the owner chose (./design.ts), never by the image model, which garbles text. Every standard size from the
 * brief is laid out for its shape and squeezed under the Nigerian mobile target (about 50 KB); Google Display gets its
 * two text-free pictures (1.91:1 and 1:1), since Google adds the words itself.
 *
 * The photo is a picture the owner kept in the studio, or one made from the creative brief: Qwen4 Max directs it
 * (product centred, room around it, no text), GPT Image makes it, Qwen4 Max checks it (one redo).
 */
import sharp from 'sharp';
import { CapReached, type Gateway } from '../../core/ai/gateway.ts';
import { generateImage } from '../../core/ai/media.ts';
import { DIRECTION_SYSTEM, DirectionOut, REVIEW_SYSTEM, ReviewOut, referenceImages } from './creative.ts';
import type { Db } from '../../core/db.ts';
import { ACCOUNTS, post } from '../../core/ledger.ts';
import { usageFor } from '../../core/usage.ts';
import { SIZES } from '../../core/openweb/data.ts';
import { emit } from '../../platform/outbox.ts';
import { cleanDesign, DEFAULT_DESIGN, withoutEmoji, type BannerDesign } from './design.ts';
import { renderBanner, samplePhoto } from './render.ts';
import { loadBytes, saveBytes } from './store.ts';

/** The sizes worth making for a small budget: the brief's first- and second-priority sizes. */
export const BANNER_SIZES = SIZES.filter((s) => s.priority <= 2).map((s) => s.size);
export const GOOGLE_SIZES = { google_landscape: [1200, 628], google_square: [1200, 1200] } as const;

export class BannerError extends Error {}

/** An animated banner is kept beside the still one, under this name. */
export const animatedSize = (size: string) => `${size}_animated`;

/** Google Display's text-free pictures, cut from the same photo. */
export async function googlePictures(photo: Buffer): Promise<Record<keyof typeof GOOGLE_SIZES, Buffer>> {
  const cut = async ([w, h]: readonly [number, number]) => sharp(photo).resize(w, h, { fit: 'cover', position: 'centre' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  return { google_landscape: await cut(GOOGLE_SIZES.google_landscape), google_square: await cut(GOOGLE_SIZES.google_square) };
}

// ---- Asking for banners, and the worker's part ------------------------------------------------------------------

/** What a banner set needs from core: the creative brief it was made for, if any (sent with the request). */
export interface BannerContext { brief?: { headlines?: string[]; designDirection?: string[] } | null }

export interface BannerRequest { briefId: number | null; sourceCreativeId?: number | null; /** An earlier set whose photo to use again, at no AI cost. */ sourceSetId?: number | null; headline: string; cta: string; design?: Partial<BannerDesign>; context?: BannerContext }

export async function requestBanners(db: Db, clientId: string, o: BannerRequest): Promise<number> {
  const headline = withoutEmoji(o.headline).slice(0, 90), cta = withoutEmoji(o.cta).slice(0, 24), design = cleanDesign(o.design);
  if (headline.length < 3 || cta.length < 2) throw new BannerError('Give a headline and a button label.');
  if (o.sourceCreativeId && !(await db.one("SELECT 1 FROM creatives WHERE id = ? AND client_id = ? AND kind = 'image' AND status = 'ready'", [o.sourceCreativeId, clientId]))) {
    throw new BannerError('Choose one of your own finished pictures.');
  }
  if (o.sourceSetId && !(await db.one("SELECT 1 FROM banner_sets WHERE id = ? AND client_id = ? AND status = 'ready'", [o.sourceSetId, clientId]))) throw new BannerError('Choose one of your own finished banner sets.');
  for (const g of design.graphics) if (g.startsWith('own:') && !(await ownGraphic(db, clientId)(Number(g.slice(4))))) throw new BannerError('One of your own pictures is gone. Choose another.');
  if (!o.sourceCreativeId && !o.sourceSetId) {
    const usage = await usageFor(db, clientId);
    if (!usage.active || usage.ai_left_usd_micro <= 0) throw new BannerError('Your AI allowance for this month is used up.');
  }
  const row = await db.one<{ id: number }>("INSERT INTO banner_sets (client_id, brief_id, source_creative_id, status, headline, cta, context) VALUES (?,?,?, 'queued', ?, ?, ?::jsonb) RETURNING id",
    [clientId, o.briefId, o.sourceCreativeId ?? null, headline, cta, JSON.stringify({ ...o.context, design, source_set_id: o.sourceSetId ?? null })]);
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
    const earlier = set.context?.source_set_id ? await db.one<{ data: Buffer | null; blob_key: string | null; mime: string }>('SELECT base_data AS data, base_blob_key AS blob_key, base_mime AS mime FROM banner_sets WHERE id = ? AND client_id = ?', [set.context.source_set_id, clientId]) : null;
    if (set.context?.source_set_id) {
      const bytes = earlier ? await loadBytes(earlier) : null;
      if (!bytes) throw new BannerError('The photo from that earlier set is gone.');
      photo = bytes; mime = earlier!.mime;
    } else if (set.source_creative_id) {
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
        images: refs.slice(0, 8), schema: DirectionOut,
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
        // The check is a second opinion: if it fails, the finished photo is still used rather than thrown away.
        const review = await gateway.generate({ clientId, task: 'creative_review', promptVersion: 'banner_review.v1', system: REVIEW_SYSTEM,
          user: `## THE SHOT ASKED FOR\n${direction.concept}\n${direction.prompt}\nThe first picture attached is the generated one; the rest are the owner's references.`,
          images: [{ mime: m.mime, base64: m.data.toString('base64') }, ...used.slice(0, 4)], schema: ReviewOut }).catch((err) => { console.error(`banner review skipped: ${err instanceof Error ? err.message : err}`); return null; });
        if (!review) { best ??= { data: m.data, mime: m.mime, score: 0, review: null }; break; }
        const score = review.natural + review.brand_fit + review.matches_brief;
        if (!best || score > best.score) best = { data: m.data, mime: m.mime, score, review };
        if (review.verdict === 'keep') break;
        prompt = `${prompt}\nFix from the last try: ${review.fix}`;
      }
      photo = best!.data; mime = best!.mime;
      await db.run('UPDATE banner_sets SET review = ?::jsonb WHERE id = ?', [JSON.stringify(best!.review), setId]);
    }
    const logo = await logoOf(db, clientId);
    const own = ownGraphic(db, clientId), design = cleanDesign(set.context?.design ?? DEFAULT_DESIGN);
    const made: [string, Buffer, string][] = [];
    for (const size of BANNER_SIZES) {
      const b = await renderBanner({ photo, size, headline: set.headline, cta: set.cta, design, logo, own });
      if (!b.still) throw new BannerError('A banner came out too large to use. Try another photo.');
      made.push([size, b.still, 'image/jpeg']);
      if (b.animated) made.push([animatedSize(size), b.animated, 'image/gif']);
    }
    for (const [k, v] of Object.entries(await googlePictures(photo))) made.push([k, v, 'image/jpeg']);
    const saved: [string, Awaited<ReturnType<typeof saveBytes>>, string][] = [];
    for (const [size, data, type] of made) saved.push([size, await saveBytes(clientId, type, data, fetchImpl), type]);
    const base = await saveBytes(clientId, mime, photo, fetchImpl);
    await db.tx(async (q) => {
      for (const [size, s, type] of saved) await q.run('INSERT INTO banners (set_id, size, mime, data, blob_key) VALUES (?,?,?,?,?) ON CONFLICT (set_id, size) DO UPDATE SET data = excluded.data, blob_key = excluded.blob_key, mime = excluded.mime', [setId, size, type, s.data, s.blob_key]);
      await q.run("UPDATE banner_sets SET status = 'ready', base_mime = ?, base_data = ?, base_blob_key = ? WHERE id = ?", [mime, base.data, base.blob_key, setId]);
      await emit(q, 'media', 'media.ready', { client_id: clientId, kind: 'banners', id: setId }, `media.ready:banners:${setId}`);
    });
  } catch (err) {
    await db.run("UPDATE banner_sets SET status = 'failed', error = ? WHERE id = ?", [err instanceof BannerError || err instanceof CapReached ? err.message : 'Something went wrong on our side while making these. Please try again.', setId]);
    if (!(err instanceof BannerError)) throw err;
  }
}

/** The owner's own pictures for banners (a graphic, or a logo or product cut-out they uploaded). */
export const ownGraphic = (db: Db, clientId: string) => async (id: number): Promise<Buffer | null> => {
  const a = await db.one<{ data: Buffer | null; blob_key: string | null }>('SELECT data, blob_key FROM brand_assets WHERE id = ? AND client_id = ?', [id, clientId]);
  return a ? loadBytes(a) : null;
};

export interface PreviewRequest { headline: string; cta: string; size: string; design?: Partial<BannerDesign>; sourceCreativeId?: number | null; sourceSetId?: number | null }

/** What a banner will look like, straight away and without AI: on the chosen photo, or an example photo if it is still to be made. */
export async function previewBanner(db: Db, clientId: string, o: PreviewRequest): Promise<{ mime: string; data: Buffer } | null> {
  if (!BANNER_SIZES.includes(o.size)) return null;
  const row = o.sourceCreativeId ? await db.one<{ data: Buffer | null; blob_key: string | null }>("SELECT data, blob_key FROM creatives WHERE id = ? AND client_id = ? AND kind = 'image' AND status = 'ready'", [o.sourceCreativeId, clientId])
    : o.sourceSetId ? await db.one<{ data: Buffer | null; blob_key: string | null }>("SELECT base_data AS data, base_blob_key AS blob_key FROM banner_sets WHERE id = ? AND client_id = ? AND status = 'ready'", [o.sourceSetId, clientId]) : null;
  const photo = (row ? await loadBytes(row) : null) ?? await samplePhoto();
  const design = cleanDesign(o.design);
  const b = await renderBanner({ photo, size: o.size, headline: o.headline.slice(0, 90) || 'Your headline here', cta: o.cta.slice(0, 24) || 'Order now', design, logo: await logoOf(db, clientId), own: ownGraphic(db, clientId) });
  return b.animated ? { mime: 'image/gif', data: b.animated } : b.still ? { mime: 'image/jpeg', data: b.still } : null;
}

/** The owner's latest logo, if they uploaded one. */
export async function logoOf(db: Db, clientId: string): Promise<Buffer | null> {
  const logo = await db.one<{ data: Buffer | null; blob_key: string | null }>("SELECT data, blob_key FROM brand_assets WHERE client_id = ? AND kind = 'logo' ORDER BY created_at DESC LIMIT 1", [clientId]);
  return logo ? loadBytes(logo) : null;
}
