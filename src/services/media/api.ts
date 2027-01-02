/**
 * What media offers the other services: the creative studio (reference uploads, pictures and videos, the owner's
 * decisions) and website banners. MediaApi is the contract; LocalMedia runs it on media's own schema (inside the media
 * service, or in one process on a developer's machine and in tests); HttpMedia calls the media service.
 * Files travel as base64 between services.
 */
import type { Db } from '../../core/db.ts';
import { serviceClient } from '../../platform/internal.ts';
import { BannerError, logoOf, previewBanner, requestBanners, type BannerContext, type BannerRequest, type PreviewRequest } from './banners.ts';
import type { BannerDesign } from './design.ts';
import { CreativeError, decide, MAX_ASSET_BYTES, MAX_ASSETS, preferenceNotes, requestImages, requestVideo, VIDEO_LENGTHS, type CreativeContext } from './creative.ts';

export { MAX_ASSET_BYTES, MAX_ASSETS, VIDEO_LENGTHS };
import { deleteBytes, loadBytes, saveBytes } from './store.ts';
import { commonSlis, pct, sli, type Sli } from '../../platform/slo.ts';

export type { BannerContext, CreativeContext };

export interface MediaFile { mime: string; data: Buffer }
export interface AssetInfo { id: number; kind: string; name: string | null; mime: string }
export interface CreativeInfo {
  id: number; campaign_id: string; hook_id: string; platform: string; kind: 'image' | 'video'; status: string; review: any; decision: string | null;
  error: string | null; source_creative_id: number | null; mime: string | null; seconds: number | null; created_at: string;
}
export interface BannerSetInfo { id: number; status: string; headline: string; cta: string; brief_id: number | null; error: string | null; review: any; decision: string | null; created_at: string; design: BannerDesign | null; /** Every file made: a size, or a size ending in _animated. */ sizes: string[] }

/** Pictures an owner may keep for banners, apart from the studio's reference pictures. */
export const MAX_GRAPHICS_KEPT = 20;

export interface MediaApi {
  assets(clientId: string): Promise<AssetInfo[]>;
  addAsset(clientId: string, a: { kind: string; name: string | null; mime: string; data: Buffer }): Promise<{ id: number }>;
  asset(clientId: string, id: number): Promise<MediaFile | null>;
  deleteAsset(clientId: string, id: number): Promise<void>;
  logo(clientId: string): Promise<Buffer | null>;
  /** What Craft has learned this owner likes, from their decisions. */
  preferenceNotes(clientId: string): Promise<string | null>;
  requestImages(clientId: string, o: { campaignId: string; hookId: string; platform: string; context: CreativeContext }): Promise<number[]>;
  /** seconds: one of VIDEO_LENGTHS, or null for Craft to decide. */
  requestVideo(clientId: string, sourceCreativeId: number, seconds?: number | null): Promise<number>;
  creatives(clientId: string, f?: { campaignId?: string; kind?: 'image' | 'video'; ready?: boolean; accepted?: boolean }): Promise<CreativeInfo[]>;
  /** A finished picture or video; for a video, also the picture it animates. */
  creativeFile(clientId: string, id: number): Promise<(MediaFile & { kind: string; source: MediaFile | null }) | null>;
  decide(clientId: string, id: number, decision: 'accepted' | 'rejected', reason?: string | null): Promise<void>;
  markUsed(clientId: string, ids: number[]): Promise<void>;
  requestBanners(clientId: string, o: BannerRequest): Promise<number>;
  previewBanner(clientId: string, o: PreviewRequest): Promise<MediaFile | null>;
  bannerSets(clientId: string, f?: { ready?: boolean }): Promise<BannerSetInfo[]>;
  bannerFile(clientId: string, setId: number, size: string): Promise<MediaFile | null>;
  acceptBannerSet(clientId: string, setId: number): Promise<void>;
  /** Media's own SLIs (src/platform/slo.ts). */
  slis(): Promise<Sli[]>;
}

/** A refusal with a message the owner can read as it stands. */
export class MediaRefusal extends Error {}
const refuse = async <T>(fn: () => Promise<T>): Promise<T> => {
  try { return await fn(); } catch (err) {
    if (err instanceof CreativeError || err instanceof BannerError) throw new MediaRefusal(err.message);
    throw err;
  }
};
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d));

export class LocalMedia implements MediaApi {
  readonly db: Db;
  constructor(db: Db) { this.db = db; }

  async assets(clientId: string) {
    return this.db.all<AssetInfo>('SELECT id, kind, name, mime FROM brand_assets WHERE client_id = ? ORDER BY created_at DESC', [clientId]);
  }
  async addAsset(clientId: string, a: { kind: string; name: string | null; mime: string; data: Buffer }) {
    if (!['logo', 'product', 'screenshot', 'other', 'graphic'].includes(a.kind)) throw new MediaRefusal('Choose what the picture is.');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(a.mime)) throw new MediaRefusal('Use a PNG, JPEG or WebP picture.');
    if (a.data.length > MAX_ASSET_BYTES) throw new MediaRefusal('That picture is over 5 MB.');
    const have = (await this.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM brand_assets WHERE client_id = ? AND (kind = 'graphic') = ?", [clientId, a.kind === 'graphic']))!.n;
    if (a.kind === 'graphic' && have >= MAX_GRAPHICS_KEPT) throw new MediaRefusal(`You can keep up to ${MAX_GRAPHICS_KEPT} banner pictures. Remove one first.`);
    if (a.kind !== 'graphic' && have >= MAX_ASSETS) throw new MediaRefusal(`You can keep up to ${MAX_ASSETS} reference pictures. Remove one first.`);
    const s = await saveBytes(clientId, a.mime, a.data);
    const row = await this.db.one<{ id: number }>('INSERT INTO brand_assets (client_id, kind, name, mime, data, blob_key) VALUES (?,?,?,?,?,?) RETURNING id',
      [clientId, a.kind, a.name?.slice(0, 120) ?? null, a.mime, s.data, s.blob_key]);
    return { id: Number(row!.id) };
  }
  async asset(clientId: string, id: number) {
    const r = await this.db.one<{ mime: string; data: Buffer | null; blob_key: string | null }>('SELECT mime, data, blob_key FROM brand_assets WHERE id = ? AND client_id = ?', [id, clientId]);
    const data = r ? await loadBytes(r) : null;
    return r && data ? { mime: r.mime, data } : null;
  }
  async deleteAsset(clientId: string, id: number) {
    const r = await this.db.one<{ blob_key: string | null }>('DELETE FROM brand_assets WHERE id = ? AND client_id = ? RETURNING blob_key', [id, clientId]);
    await deleteBytes([r?.blob_key]);
  }
  logo(clientId: string) { return logoOf(this.db, clientId); }
  preferenceNotes(clientId: string) { return preferenceNotes(this.db, clientId); }
  requestImages(clientId: string, o: { campaignId: string; hookId: string; platform: string; context: CreativeContext }) {
    return refuse(() => requestImages(this.db, clientId, o.campaignId, o.hookId, o.platform, o.context));
  }
  requestVideo(clientId: string, sourceCreativeId: number, seconds: number | null = null) { return refuse(() => requestVideo(this.db, clientId, sourceCreativeId, seconds)); }
  async creatives(clientId: string, f: { campaignId?: string; kind?: 'image' | 'video'; ready?: boolean; accepted?: boolean } = {}) {
    const where = ['client_id = ?']; const params: unknown[] = [clientId];
    if (f.campaignId) { where.push('campaign_id = ?'); params.push(f.campaignId); }
    if (f.kind) { where.push('kind = ?'); params.push(f.kind); }
    if (f.ready) where.push("status = 'ready'");
    if (f.accepted) where.push("decision = 'accepted'");
    const rows = await this.db.all<any>(`SELECT id, campaign_id, hook_id, platform, kind, status, review, decision, error, source_creative_id, mime, seconds, created_at FROM creatives WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 200`, params);
    return rows.map((r) => ({ ...r, id: Number(r.id), source_creative_id: r.source_creative_id === null ? null : Number(r.source_creative_id), created_at: iso(r.created_at) }));
  }
  async creativeFile(clientId: string, id: number) {
    const r = await this.db.one<{ kind: string; mime: string; data: Buffer | null; blob_key: string | null; source_creative_id: number | null }>(
      "SELECT kind, mime, data, blob_key, source_creative_id FROM creatives WHERE id = ? AND client_id = ? AND status = 'ready'", [id, clientId]);
    const data = r ? await loadBytes(r) : null;
    if (!r || !data) return null;
    const s = r.source_creative_id ? await this.db.one<{ mime: string; data: Buffer | null; blob_key: string | null }>('SELECT mime, data, blob_key FROM creatives WHERE id = ? AND client_id = ?', [r.source_creative_id, clientId]) : null;
    const sData = s ? await loadBytes(s) : null;
    return { kind: r.kind, mime: r.mime, data, source: s && sData ? { mime: s.mime, data: sData } : null };
  }
  decide(clientId: string, id: number, decision: 'accepted' | 'rejected', reason?: string | null) { return refuse(() => decide(this.db, clientId, id, decision, reason)); }
  async markUsed(clientId: string, ids: number[]) {
    for (const id of ids) await this.db.run('UPDATE creatives SET used = true WHERE client_id = ? AND id = ?', [clientId, id]);
  }
  previewBanner(clientId: string, o: PreviewRequest) { return previewBanner(this.db, clientId, o); }
  requestBanners(clientId: string, o: BannerRequest) {
    return refuse(() => requestBanners(this.db, clientId, o));
  }
  async bannerSets(clientId: string, f: { ready?: boolean } = {}) {
    const rows = await this.db.all<any>(`SELECT id, status, headline, cta, brief_id, error, review, decision, created_at, context->'design' AS design,
      ARRAY(SELECT b.size FROM banners b WHERE b.set_id = banner_sets.id) AS sizes FROM banner_sets WHERE client_id = ?${f.ready ? " AND status = 'ready'" : ''} ORDER BY created_at DESC LIMIT 50`, [clientId]);
    return rows.map((r) => ({ ...r, id: Number(r.id), brief_id: r.brief_id === null ? null : Number(r.brief_id), created_at: iso(r.created_at) }));
  }
  async bannerFile(clientId: string, setId: number, size: string) {
    const r = await this.db.one<{ mime: string; data: Buffer | null; blob_key: string | null }>(
      'SELECT b.mime, b.data, b.blob_key FROM banners b JOIN banner_sets t ON t.id = b.set_id WHERE b.set_id = ? AND b.size = ? AND t.client_id = ?', [setId, size, clientId]);
    const data = r ? await loadBytes(r) : null;
    return r && data ? { mime: r.mime, data } : null;
  }
  async acceptBannerSet(clientId: string, setId: number) {
    await this.db.run("UPDATE banner_sets SET decision = COALESCE(decision, 'accepted') WHERE id = ? AND client_id = ?", [setId, clientId]);
  }
  async slis(): Promise<Sli[]> {
    const c = await this.db.one<{ img: number; img_fast: number; vid: number; vid_fast: number }>(
      `SELECT COUNT(*) FILTER (WHERE kind = 'image')::int AS img, COUNT(*) FILTER (WHERE kind = 'image' AND status = 'ready' AND updated_at - created_at <= interval '3 minutes')::int AS img_fast,
              COUNT(*) FILTER (WHERE kind = 'video' AND COALESCE(seconds, 0) <= 30)::int AS vid, COUNT(*) FILTER (WHERE kind = 'video' AND COALESCE(seconds, 0) <= 30 AND status = 'ready' AND updated_at - created_at <= interval '15 minutes')::int AS vid_fast
         FROM creatives WHERE created_at > now() - interval '7 days' AND created_at < now() - interval '15 minutes'`);
    return [
      ...(await commonSlis(this.db, 'media', { worker: 'media' })),
      sli({ key: 'media.pictures', service: 'media', name: 'Pictures ready within 3 minutes', why: 'The studio feels broken.', value: pct(c!.img_fast, c!.img), unit: '%', target: 95, kind: 'min', window: '7 days', sample: c!.img }),
      sli({ key: 'media.videos', service: 'media', name: 'Short videos (up to 30 s) ready within 15 minutes', why: 'Video ads cannot be published.', value: pct(c!.vid_fast, c!.vid), unit: '%', target: 95, kind: 'min', window: '7 days', sample: c!.vid }),
    ];
  }
}

// ---- Calling the media service --------------------------------------------------------------------------------------

const file = (f: { mime: string; data: string } | null): MediaFile | null => (f ? { mime: f.mime, data: Buffer.from(f.data, 'base64') } : null);

export class HttpMedia implements MediaApi {
  private call: ReturnType<typeof serviceClient>;
  constructor(base: string, caller = 'core', fetchImpl?: typeof fetch) { this.call = serviceClient(base, caller, fetchImpl); }
  async assets(clientId: string) { return (await this.call<{ assets: AssetInfo[] }>('POST', '/assets/list', { clientId })).assets; }
  addAsset(clientId: string, a: { kind: string; name: string | null; mime: string; data: Buffer }) { return this.call<{ id: number }>('POST', '/assets/add', { clientId, ...a, data: a.data.toString('base64') }); }
  async asset(clientId: string, id: number) { return file((await this.call<{ file: any }>('POST', '/assets/get', { clientId, id })).file); }
  async deleteAsset(clientId: string, id: number) { await this.call('POST', '/assets/delete', { clientId, id }); }
  async preferenceNotes(clientId: string) { return (await this.call<{ notes: string | null }>('POST', '/preferences', { clientId })).notes; }
  async logo(clientId: string) { const f = (await this.call<{ file: any }>('POST', '/logo', { clientId })).file; return f ? Buffer.from(f.data, 'base64') : null; }
  async requestImages(clientId: string, o: { campaignId: string; hookId: string; platform: string; context: CreativeContext }) { return (await this.call<{ ids: number[] }>('POST', '/creatives/images', { clientId, ...o })).ids; }
  async requestVideo(clientId: string, sourceCreativeId: number, seconds: number | null = null) { return (await this.call<{ id: number }>('POST', '/creatives/video', { clientId, sourceCreativeId, seconds })).id; }
  async creatives(clientId: string, f: { campaignId?: string; kind?: 'image' | 'video'; ready?: boolean; accepted?: boolean } = {}) { return (await this.call<{ creatives: CreativeInfo[] }>('POST', '/creatives/list', { clientId, ...f })).creatives; }
  async creativeFile(clientId: string, id: number) {
    const f = (await this.call<{ file: any }>('POST', '/creatives/file', { clientId, id })).file;
    return f ? { kind: f.kind, ...file(f)!, source: file(f.source) } : null;
  }
  async decide(clientId: string, id: number, decision: 'accepted' | 'rejected', reason?: string | null) { await this.call('POST', '/creatives/decide', { clientId, id, decision, reason }); }
  async markUsed(clientId: string, ids: number[]) { await this.call('POST', '/creatives/used', { clientId, ids }); }
  async previewBanner(clientId: string, o: PreviewRequest) { return file((await this.call<{ file: any }>('POST', '/banners/preview', { clientId, ...o })).file); }
  async requestBanners(clientId: string, o: BannerRequest) { return (await this.call<{ id: number }>('POST', '/banners/request', { clientId, ...o })).id; }
  async bannerSets(clientId: string, f: { ready?: boolean } = {}) { return (await this.call<{ sets: BannerSetInfo[] }>('POST', '/banners/list', { clientId, ...f })).sets; }
  async bannerFile(clientId: string, setId: number, size: string) { return file((await this.call<{ file: any }>('POST', '/banners/file', { clientId, setId, size })).file); }
  async acceptBannerSet(clientId: string, setId: number) { await this.call('POST', '/banners/accept', { clientId, setId }); }
  async slis() { return (await this.call<{ slis: Sli[] }>('POST', '/slis', {})).slis; }
}
