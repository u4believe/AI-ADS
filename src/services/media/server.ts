/** Media's internal API: the MediaApi contract over signed HTTP (src/platform/internal.ts). */
import type { Server } from 'node:http';
import { serve, ServiceError, type Routes } from '../../platform/internal.ts';
import { LocalMedia, MediaRefusal, type MediaFile } from './api.ts';

const cid = (b: any) => { if (!b?.clientId || typeof b.clientId !== 'string') throw new ServiceError(400, 'invalid', 'Which business?'); return b.clientId as string; };
const num = (v: unknown) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new ServiceError(400, 'invalid', 'Which one?'); return n; };
const plain = async <T>(fn: () => Promise<T>) => { try { return await fn(); } catch (err) { if (err instanceof MediaRefusal) throw new ServiceError(409, 'refused', err.message); throw err; } };
const out = (f: MediaFile | null) => (f ? { mime: f.mime, data: f.data.toString('base64') } : null);

export function mediaRoutes(m: LocalMedia): Routes {
  return {
    'POST /assets/list': async (b) => ({ assets: await m.assets(cid(b)) }),
    'POST /assets/add': (b) => plain(() => m.addAsset(cid(b), { kind: String(b.kind ?? ''), name: b.name ?? null, mime: String(b.mime ?? ''), data: Buffer.from(String(b.data ?? ''), 'base64') })),
    'POST /assets/get': async (b) => ({ file: out(await m.asset(cid(b), num(b.id))) }),
    'POST /assets/delete': async (b) => { await m.deleteAsset(cid(b), num(b.id)); return {}; },
    'POST /preferences': async (b) => ({ notes: await m.preferenceNotes(cid(b)) }),
    'POST /logo': async (b) => { const l = await m.logo(cid(b)); return { file: l ? { mime: 'image/*', data: l.toString('base64') } : null }; },
    'POST /creatives/images': async (b) => ({ ids: await plain(() => m.requestImages(cid(b), { campaignId: String(b.campaignId), hookId: String(b.hookId), platform: String(b.platform), context: b.context })) }),
    'POST /creatives/video': async (b) => ({ id: await plain(() => m.requestVideo(cid(b), num(b.sourceCreativeId), b.seconds == null ? null : num(b.seconds))) }),
    'POST /creatives/list': async (b) => ({ creatives: await m.creatives(cid(b), { campaignId: b.campaignId, kind: b.kind, ready: b.ready === true, accepted: b.accepted === true }) }),
    'POST /creatives/file': async (b) => {
      const f = await m.creativeFile(cid(b), num(b.id));
      return { file: f ? { kind: f.kind, ...out(f)!, source: out(f.source) } : null };
    },
    'POST /creatives/decide': async (b) => { await plain(() => m.decide(cid(b), num(b.id), b.decision === 'accepted' ? 'accepted' : 'rejected', b.reason ?? null)); return {}; },
    'POST /creatives/used': async (b) => { await m.markUsed(cid(b), (Array.isArray(b.ids) ? b.ids : []).map(num)); return {}; },
    'POST /banners/request': async (b) => ({ id: await plain(() => m.requestBanners(cid(b), { briefId: b.briefId ?? null, sourceCreativeId: b.sourceCreativeId ?? null, sourceSetId: b.sourceSetId ?? null, headline: String(b.headline ?? ''), cta: String(b.cta ?? ''), design: b.design, context: b.context })) }),
    'POST /banners/preview': async (b) => ({ file: out(await m.previewBanner(cid(b), { headline: String(b.headline ?? ''), cta: String(b.cta ?? ''), size: String(b.size ?? ''), design: b.design, sourceCreativeId: b.sourceCreativeId ?? null, sourceSetId: b.sourceSetId ?? null })) }),
    'POST /banners/list': async (b) => ({ sets: await m.bannerSets(cid(b), { ready: b.ready === true }) }),
    'POST /banners/file': async (b) => ({ file: out(await m.bannerFile(cid(b), num(b.setId), String(b.size ?? ''))) }),
    'POST /slis': async () => ({ slis: await m.slis() }),
    'POST /banners/accept': async (b) => { await m.acceptBannerSet(cid(b), num(b.setId)); return {}; },
  };
}

export const startMediaServer = (m: LocalMedia, port: number): Server =>
  serve(port, mediaRoutes(m), { 'GET /health': async () => {
    const up = await m.db.one('SELECT 1 AS ok').then(() => true, () => false);
    return { status: up ? 200 : 503, body: { ok: up, service: 'media' } };
  } });
