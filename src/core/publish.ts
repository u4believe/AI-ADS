/**
 * Publishing a campaign straight to the owner's own ad account — always PAUSED, so the owner checks everything in the
 * platform's own ads manager and switches it on there. Uses the access the owner granted when connecting.
 *
 * Meta (developers.facebook.com/docs/marketing-api, Graph v27.0; needs ads_management, pages_show_list,
 *   pages_read_engagement): POST act_/campaigns {objective, status PAUSED, special_ad_categories} → act_/adsets
 *   {destination_type WHATSAPP|MESSENGER|INSTAGRAM_DIRECT|WEBSITE, optimization_goal, billing_event, promoted_object,
 *   targeting, daily_budget} → act_/adimages (bytes) and act_/advideos (source) → act_/adcreatives {object_story_spec}
 *   → act_/ads {creative: {creative_id}, status PAUSED}.
 * TikTok (TikTok API for Business v1.3, endpoints from TikTok's official SDK): campaign/create, tool/region (for
 *   Nigeria's location id), adgroup/create (operation_status DISABLE), file/video/ad/upload, file/image/ad/upload,
 *   ad/create. In-feed ads need a video. Enum values are TikTok's documented ones but were not all confirmed here.
 * Google Ads (API v26): video campaigns cannot be created through the API; Demand Gen is the supported way to run
 *   YouTube ads (in-stream, in-feed, Shorts). The clip is uploaded to YouTube through the Ads API
 *   (youTubeVideoUploads, unlisted), then one googleAds:mutate creates budget, campaign (PAUSED), location, ad group,
 *   assets and the Demand Gen video ad. Creating ads needs Basic access for the Cloud project.
 */
import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import { graph } from './connections.ts';
import { open } from './secrets.ts';

export class PublishError extends Error {}

export interface PublishSettings {
  daily_budget: number;            // in the ad account's currency, whole units
  start_date: string;              // YYYY-MM-DD
  age_min: number;
  age_max: number;
  destination: 'whatsapp' | 'messenger' | 'instagram_dm' | 'website';
  whatsapp_number?: string;
  website_url?: string;
  page_id?: string;                // Meta: the Facebook Page the ads run from
  housing?: boolean;               // Meta: declared as a housing ad
  ads: { hook_id: string; creative_id: number }[];
}

interface AdToPublish { hook_id: string; text: string; headline: string | null; cta: string | null; youtube: any; tiktok: any; media: { kind: string; mime: string; data: Buffer; source?: { mime: string; data: Buffer } } }

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');
const waLink = (n?: string) => (n ? `https://wa.me/${n.replace(/[^\d]/g, '')}` : null);

/** Where a click goes, by platform. Meta can open WhatsApp, Messenger or Instagram directly; TikTok and YouTube use a link. */
function landing(s: PublishSettings): string {
  const url = s.destination === 'website' ? s.website_url : waLink(s.whatsapp_number) ?? s.website_url;
  if (!url || !/^https:\/\//.test(url)) throw new PublishError('Give a website address (https://…) or a WhatsApp number for people to reach you.');
  return url;
}

// ---- Asking to publish ------------------------------------------------------------------------------------------

/** Checks what the owner chose and queues the publish job. Every ad must use a picture or video the owner kept. */
export async function requestPublish(db: Db, clientId: string, campaignId: string, platform: 'meta' | 'tiktok' | 'google_ads', s: PublishSettings): Promise<number> {
  const conn = await db.one<{ account_id: string | null }>("SELECT account_id FROM ad_connections WHERE client_id = ? AND platform = ? AND status = 'connected'", [clientId, platform]);
  if (!conn?.account_id) throw new PublishError('Connect this platform and choose the ad account first (Connected accounts).');
  if (!s.ads.length) throw new PublishError('Choose at least one ad, with a picture or video you kept.');
  if (!(s.daily_budget > 0)) throw new PublishError('Set a daily budget.');
  if (!(s.age_min >= 18 && s.age_max <= 65 && s.age_min < s.age_max)) throw new PublishError('Ages must be between 18 and 65.');
  if (platform === 'meta' && !s.page_id) throw new PublishError('Choose the Facebook Page your ads run from.');
  if (platform !== 'meta' || s.destination === 'website') landing(s);
  for (const a of s.ads) {
    const c = await db.one<{ kind: string; decision: string | null }>("SELECT kind, decision FROM creatives WHERE id = ? AND client_id = ? AND campaign_id = ? AND status = 'ready'", [a.creative_id, clientId, campaignId]);
    if (!c || c.decision !== 'accepted') throw new PublishError('Each ad needs a picture or video you kept in the studio.');
    if (platform !== 'meta' && c.kind !== 'video') throw new PublishError(`${platform === 'tiktok' ? 'TikTok' : 'YouTube'} ads need a video: make one from a picture in the studio.`);
  }
  const row = await db.one<{ id: number }>("INSERT INTO publications (client_id, campaign_id, platform, status, settings) VALUES (?,?,?, 'queued', ?::jsonb) RETURNING id",
    [clientId, campaignId, platform, JSON.stringify(s)]);
  await db.run("INSERT INTO jobs (client_id, campaign_id, stage, requested_by, payload) VALUES (?,?, 'publish', 'owner', ?::jsonb)", [clientId, campaignId, JSON.stringify({ publication_id: row!.id })]);
  return Number(row!.id);
}

/** Facebook Pages the owner manages (Meta needs one to run ads from), and whether publishing was allowed when connecting. */
export async function metaPublishSetup(db: Db, clientId: string, fetchImpl: typeof fetch = fetch): Promise<{ pages: { id: string; name: string }[]; canPublish: boolean }> {
  const c = await db.one<{ token_box: string }>("SELECT token_box FROM ad_connections WHERE client_id = ? AND platform = 'meta' AND status = 'connected'", [clientId]);
  if (!c) return { pages: [], canPublish: false };
  const token = open<{ access_token: string }>(c.token_box).access_token;
  const perms = await graph<{ data?: { permission: string; status: string }[] }>(fetchImpl, 'me/permissions', { access_token: token }).catch(() => ({ data: [] }));
  const granted = new Set((perms.data ?? []).filter((p) => p.status === 'granted').map((p) => p.permission));
  const pages = await graph<{ data?: { id: string; name: string }[] }>(fetchImpl, 'me/accounts', { access_token: token, fields: 'id,name', limit: '100' }).catch(() => ({ data: [] }));
  return { pages: pages.data ?? [], canPublish: granted.has('ads_management') };
}

// ---- The worker's part ----------------------------------------------------------------------------------------

/** Run by the worker: creates everything paused, remembering each id so a retry never makes anything twice. */
export async function runPublish(db: Db, clientId: string, publicationId: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  const pub = await db.one<any>("SELECT * FROM publications WHERE id = ? AND client_id = ?", [publicationId, clientId]);
  if (!pub || pub.status === 'done') return;
  await db.run("UPDATE publications SET status = 'working', updated_at = now() WHERE id = ?", [publicationId]);
  const created: Record<string, any> = pub.created ?? {};
  const save = async () => db.run('UPDATE publications SET created = ?::jsonb, updated_at = now() WHERE id = ?', [JSON.stringify(created), publicationId]);
  try {
    const conn = await db.one<{ token_box: string; account_id: string }>("SELECT token_box, account_id FROM ad_connections WHERE client_id = ? AND platform = ? AND status = 'connected'", [clientId, pub.platform]);
    if (!conn?.account_id) throw new PublishError('The ad account is no longer connected.');
    const token = open<{ access_token: string; refresh_token?: string; expires_at?: number }>(conn.token_box);
    const s: PublishSettings = pub.settings;
    const c = await db.one<{ copy_and_briefs: any; goal: string | null }>('SELECT copy_and_briefs, goal FROM campaigns WHERE id = ? AND client_id = ?', [pub.campaign_id, clientId]);
    const name = `Craft — ${c?.goal ?? pub.campaign_id}`.slice(0, 100);
    const textPlatform = pub.platform === 'meta' ? ['facebook', 'instagram'] : [pub.platform === 'google_ads' ? 'youtube' : 'tiktok'];
    const ads: AdToPublish[] = [];
    for (const a of s.ads) {
      const ad = textPlatform.map((p) => c?.copy_and_briefs?.ads?.find((x: any) => x.hook_id === a.hook_id && x.platform === p)).find(Boolean);
      const m = await db.one<{ kind: string; mime: string; data: Buffer; source_creative_id: number | null }>('SELECT kind, mime, data, source_creative_id FROM creatives WHERE id = ? AND client_id = ?', [a.creative_id, clientId]);
      if (!ad || !m) throw new PublishError('An ad or its picture is missing.');
      const source = m.source_creative_id ? await db.one<{ mime: string; data: Buffer }>('SELECT mime, data FROM creatives WHERE id = ?', [m.source_creative_id]) : null;
      ads.push({ hook_id: a.hook_id, text: ad.primary_text, headline: ad.headline ?? null, cta: ad.call_to_action ?? null, youtube: ad.youtube, tiktok: ad.tiktok,
        media: { kind: m.kind, mime: m.mime, data: Buffer.from(m.data), ...(source ? { source: { mime: source.mime, data: Buffer.from(source.data) } } : {}) } });
    }
    if (pub.platform === 'meta') await publishMeta(token.access_token, conn.account_id, name, s, ads, created, save, fetchImpl);
    else if (pub.platform === 'tiktok') await publishTikTok(token.access_token, conn.account_id, name, s, ads, created, save, fetchImpl);
    else await publishGoogle(db, clientId, token, conn.account_id, name, s, ads, created, save, fetchImpl);
    await save();
    await db.run("UPDATE publications SET status = 'done', error = NULL, updated_at = now() WHERE id = ?", [publicationId]);
    // What went into a published ad counts most when Craft learns what the owner likes.
    for (const a of s.ads) await db.run('UPDATE creatives SET used = true WHERE client_id = ? AND id = ?', [clientId, a.creative_id]);
  } catch (err) {
    await save();
    await db.run("UPDATE publications SET status = 'failed', error = ?, updated_at = now() WHERE id = ?", [(err instanceof Error ? err.message : String(err)).slice(0, 800), publicationId]);
    if (!(err instanceof PublishError)) throw err;
  }
}

type Save = () => Promise<unknown>;

// ---- Meta ------------------------------------------------------------------------------------------------------

const META = () => `https://graph.facebook.com/${process.env.META_GRAPH_VERSION ?? 'v27.0'}`;

async function metaPost(fetchImpl: typeof fetch, token: string, path: string, params: Record<string, unknown>, file?: { field: string; mime: string; data: Buffer; name: string }): Promise<any> {
  let body: BodyInit;
  if (file) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(params)) fd.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    fd.set('access_token', token);
    fd.set(file.field, new Blob([new Uint8Array(file.data)], { type: file.mime }), file.name);
    body = fd;
  } else {
    body = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), access_token: token });
  }
  const res = await fetchImpl(`${META()}/${path}`, { method: 'POST', body, signal: AbortSignal.timeout(300_000) });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || json.error) throw new PublishError(`Meta: ${json.error?.error_user_msg ?? json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

const META_DEST = {
  whatsapp: { objective: 'OUTCOME_ENGAGEMENT', destination_type: 'WHATSAPP', optimization_goal: 'CONVERSATIONS', cta: 'WHATSAPP_MESSAGE', app: 'WHATSAPP' },
  messenger: { objective: 'OUTCOME_ENGAGEMENT', destination_type: 'MESSENGER', optimization_goal: 'CONVERSATIONS', cta: 'MESSAGE_PAGE', app: 'MESSENGER' },
  instagram_dm: { objective: 'OUTCOME_ENGAGEMENT', destination_type: 'INSTAGRAM_DIRECT', optimization_goal: 'CONVERSATIONS', cta: 'INSTAGRAM_MESSAGE', app: 'INSTAGRAM_DIRECT' },
  website: { objective: 'OUTCOME_TRAFFIC', destination_type: 'WEBSITE', optimization_goal: 'LINK_CLICKS', cta: 'LEARN_MORE', app: null },
} as const;

async function publishMeta(token: string, account: string, name: string, s: PublishSettings, ads: AdToPublish[], created: Record<string, any>, save: Save, f: typeof fetch) {
  const d = META_DEST[s.destination];
  created.campaign ??= (await metaPost(f, token, `${account}/campaigns`, { name, objective: d.objective, status: 'PAUSED', special_ad_categories: s.housing ? ['HOUSING'] : [] })).id;
  await save();
  created.adset ??= (await metaPost(f, token, `${account}/adsets`, {
    name: `${name} — Nigeria ${s.age_min}-${s.age_max}`, campaign_id: created.campaign, status: 'PAUSED',
    daily_budget: String(Math.round(s.daily_budget * 100)), billing_event: 'IMPRESSIONS', optimization_goal: d.optimization_goal,
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP', destination_type: d.destination_type, ...(d.app ? { promoted_object: { page_id: s.page_id } } : {}),
    targeting: { geo_locations: { countries: ['NG'] }, age_min: s.age_min, age_max: s.age_max }, start_time: `${s.start_date}T08:00:00+0100`,
  })).id;
  await save();
  created.ads ??= {};
  for (const ad of ads) {
    if (created.ads[ad.hook_id]?.ad) continue;
    const step = (created.ads[ad.hook_id] ??= {});
    // A picture: uploaded for its hash. A video: uploaded, with the picture it animates as its cover.
    const picture = ad.media.kind === 'image' ? ad.media : ad.media.source;
    if (picture && !step.image_hash) {
      const up = await metaPost(f, token, `${account}/adimages`, { bytes: picture.data.toString('base64') });
      step.image_hash = (Object.values(up.images ?? {})[0] as any)?.hash;
      await save();
    }
    if (ad.media.kind === 'video' && !step.video_id) {
      step.video_id = (await metaPost(f, token, `${account}/advideos`, { name: `${name} ${ad.hook_id}` }, { field: 'source', mime: ad.media.mime, data: ad.media.data, name: 'ad.mp4' })).id;
      await save();
    }
    const link = s.destination === 'website' ? s.website_url! : 'https://api.whatsapp.com/send';
    const cta = { type: d.cta, value: d.app ? { app_destination: d.app } : { link } };
    const spec = ad.media.kind === 'video'
      ? { page_id: s.page_id, video_data: { video_id: step.video_id, image_hash: step.image_hash, message: ad.text, title: ad.headline ?? undefined, call_to_action: cta } }
      : { page_id: s.page_id, link_data: { message: ad.text, link, image_hash: step.image_hash, name: ad.headline ?? undefined, call_to_action: cta } };
    step.creative ??= (await metaPost(f, token, `${account}/adcreatives`, { name: `${name} ${ad.hook_id}`, object_story_spec: spec })).id;
    await save();
    step.ad = (await metaPost(f, token, `${account}/ads`, { name: `${name} ${ad.hook_id}`, adset_id: created.adset, creative: { creative_id: step.creative }, status: 'PAUSED' })).id;
    await save();
  }
  created.manage_url = `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${account.replace(/^act_/, '')}`;
}

// ---- TikTok ----------------------------------------------------------------------------------------------------

const TT = 'https://business-api.tiktok.com/open_api/v1.3';

async function ttCall(f: typeof fetch, token: string, path: string, o: { body?: unknown; query?: Record<string, unknown>; form?: FormData }): Promise<any> {
  const q = o.query ? `?${new URLSearchParams(Object.entries(o.query).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))}` : '';
  const res = await f(`${TT}${path}${q}`, {
    method: o.query && !o.body && !o.form ? 'GET' : 'POST',
    headers: { 'Access-Token': token, ...(o.body ? { 'content-type': 'application/json' } : {}) },
    ...(o.body ? { body: JSON.stringify(o.body) } : o.form ? { body: o.form } : {}), signal: AbortSignal.timeout(300_000),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || json.code !== 0) throw new PublishError(`TikTok: ${json.message ?? `HTTP ${res.status}`}`);
  return json.data;
}

async function publishTikTok(token: string, advertiser: string, name: string, s: PublishSettings, ads: AdToPublish[], created: Record<string, any>, save: Save, f: typeof fetch) {
  const url = landing(s);
  created.campaign ??= (await ttCall(f, token, '/campaign/create/', { body: { advertiser_id: advertiser, campaign_name: name, objective_type: 'TRAFFIC', budget_mode: 'BUDGET_MODE_INFINITE', operation_status: 'DISABLE' } })).campaign_id;
  await save();
  if (!created.location) {
    // Nigeria's location id, from TikTok's own list for this account (never hard-coded).
    const regions = await ttCall(f, token, '/tool/region/', { query: { advertiser_id: advertiser, placements: ['PLACEMENT_TIKTOK'], objective_type: 'TRAFFIC' } });
    const ng = (regions?.region_info ?? regions?.list ?? []).find((r: any) => /^nigeria$/i.test(String(r.name)) || r.region_code === 'NG');
    if (!ng) throw new PublishError('TikTok does not offer Nigeria as a location for this ad account.');
    created.location = String(ng.location_id ?? ng.id);
    await save();
  }
  created.adgroup ??= (await ttCall(f, token, '/adgroup/create/', { body: {
    advertiser_id: advertiser, campaign_id: created.campaign, adgroup_name: `${name} — Nigeria`, placement_type: 'PLACEMENT_TYPE_NORMAL', placements: ['PLACEMENT_TIKTOK'],
    location_ids: [created.location], budget_mode: 'BUDGET_MODE_DAY', budget: s.daily_budget, schedule_type: 'SCHEDULE_FROM_NOW', schedule_start_time: `${s.start_date} 08:00:00`,
    optimization_goal: 'CLICK', billing_event: 'CPC', bid_type: 'BID_TYPE_NO_BID', pacing: 'PACING_MODE_SMOOTH', promotion_type: 'WEBSITE', operation_status: 'DISABLE',
  } })).adgroup_id;
  await save();
  created.ads ??= {};
  for (const ad of ads) {
    const step = (created.ads[ad.hook_id] ??= {});
    if (step.ad) continue;
    if (!step.video_id) {
      const fd = new FormData();
      fd.set('advertiser_id', advertiser); fd.set('upload_type', 'UPLOAD_BY_FILE'); fd.set('video_signature', md5(ad.media.data));
      fd.set('video_file', new Blob([new Uint8Array(ad.media.data)], { type: ad.media.mime }), 'ad.mp4');
      const up = await ttCall(f, token, '/file/video/ad/upload/', { form: fd });
      step.video_id = (Array.isArray(up) ? up[0] : up)?.video_id;
      await save();
    }
    if (ad.media.source && !step.cover) {
      const fd = new FormData();
      fd.set('advertiser_id', advertiser); fd.set('upload_type', 'UPLOAD_BY_FILE'); fd.set('image_signature', md5(ad.media.source.data));
      fd.set('image_file', new Blob([new Uint8Array(ad.media.source.data)], { type: ad.media.source.mime }), 'cover.png');
      step.cover = (await ttCall(f, token, '/file/image/ad/upload/', { form: fd }))?.image_id;
      await save();
    }
    const res = await ttCall(f, token, '/ad/create/', { body: { advertiser_id: advertiser, adgroup_id: created.adgroup, creatives: [{
      ad_name: `${name} ${ad.hook_id}`, ad_format: 'SINGLE_VIDEO', ad_text: ad.text.slice(0, 100), display_name: ad.tiktok?.display_name ?? name.slice(0, 20),
      call_to_action: 'LEARN_MORE', video_id: step.video_id, ...(step.cover ? { image_ids: [step.cover] } : {}), landing_page_url: url,
    }] } });
    step.ad = res?.ad_ids?.[0] ?? res?.ad_id ?? true;
    await save();
  }
  created.manage_url = 'https://ads.tiktok.com/i18n/perf/campaign';
}

// ---- Google Ads (Demand Gen on YouTube) -------------------------------------------------------------------------

const GA = 'https://googleads.googleapis.com/v26';

export async function googleFreshToken(db: Db, clientId: string, t: { access_token: string; refresh_token?: string; expires_at?: number }, f: typeof fetch): Promise<string> {
  if (t.expires_at && t.expires_at > Date.now() + 60_000) return t.access_token;
  const res = await f('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_ADS_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET ?? '', refresh_token: t.refresh_token ?? '', grant_type: 'refresh_token' }) });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!json.access_token) throw new PublishError('Google access has ended: connect Google Ads again.');
  return json.access_token;
}

export async function gaCall(f: typeof fetch, token: string, path: string, body: unknown): Promise<any> {
  const res = await f(`${GA}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new PublishError(`Google Ads: ${json.error?.details?.[0]?.errors?.[0]?.message ?? json.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

/** Uploads the clip to YouTube (unlisted) through the Ads API and waits until YouTube has processed it. */
async function uploadToYouTube(f: typeof fetch, token: string, customer: string, title: string, video: { mime: string; data: Buffer }, created: Record<string, any>, save: Save, key: string): Promise<string> {
  const step = (created.ads[key] ??= {});
  if (!step.upload) {
    const start = await f(`https://googleads.googleapis.com/resumable/upload/v26/customers/${customer}/youTubeVideoUploads:create`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-goog-upload-protocol': 'resumable', 'x-goog-upload-command': 'start' },
      body: JSON.stringify({ you_tube_video_upload: { video_title: title.slice(0, 100), video_privacy: 'UNLISTED' } }),
    });
    const uploadUrl = start.headers.get('x-goog-upload-url');
    if (!start.ok || !uploadUrl) throw new PublishError(`Google Ads: could not start the YouTube upload (HTTP ${start.status}).`);
    const done = await f(uploadUrl, { method: 'POST', headers: { 'x-goog-upload-command': 'upload, finalize', 'x-goog-upload-offset': '0', 'content-type': video.mime }, body: new Uint8Array(video.data) });
    const json = (await done.json().catch(() => ({}))) as any;
    step.upload = json.resourceName ?? json.youTubeVideoUpload?.resourceName;
    if (!step.upload) throw new PublishError('Google Ads: the YouTube upload did not finish.');
    await save();
  }
  for (let i = 0; i < 30 && !step.youtube_id; i++) {
    const r = await gaCall(f, token, `/customers/${customer}/googleAds:search`, { query: `SELECT you_tube_video_upload.state, you_tube_video_upload.video_id FROM you_tube_video_upload WHERE you_tube_video_upload.resource_name = '${step.upload}'` });
    const u = r.results?.[0]?.youTubeVideoUpload;
    if (u?.state === 'PROCESSED' && u.videoId) { step.youtube_id = u.videoId; await save(); break; }
    if (['FAILED', 'REJECTED', 'UNAVAILABLE'].includes(u?.state)) throw new PublishError(`YouTube did not accept the video (${u.state}).`);
    await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT ? 0 : 10_000));
  }
  if (!step.youtube_id) throw new PublishError('YouTube is still processing the video. Press Publish again in a few minutes — nothing will be made twice.');
  return step.youtube_id;
}

async function publishGoogle(db: Db, clientId: string, tokens: { access_token: string; refresh_token?: string; expires_at?: number }, customer: string, name: string, s: PublishSettings, ads: AdToPublish[], created: Record<string, any>, save: Save, f: typeof fetch) {
  const token = await googleFreshToken(db, clientId, tokens, f);
  const url = landing(s);
  created.ads ??= {};
  const videos: string[] = [];
  for (const ad of ads) videos.push(await uploadToYouTube(f, token, customer, `${name} ${ad.hook_id}`, ad.media, created, save, ad.hook_id));
  if (created.campaign) { created.manage_url = 'https://ads.google.com/aw/campaigns'; return; }
  if (!created.geo) {
    const geo = await gaCall(f, token, `/customers/${customer}/googleAds:search`, { query: "SELECT geo_target_constant.resource_name FROM geo_target_constant WHERE geo_target_constant.country_code = 'NG' AND geo_target_constant.target_type = 'Country'" });
    created.geo = geo.results?.[0]?.geoTargetConstant?.resourceName;
    if (!created.geo) throw new PublishError('Google Ads did not return Nigeria as a location.');
    await save();
  }
  const logo = await db.one<{ data: Buffer }>("SELECT data FROM brand_assets WHERE client_id = ? AND kind = 'logo' ORDER BY created_at DESC LIMIT 1", [clientId]);
  const rn = (type: string, n: number) => `customers/${customer}/${type}/${n}`;
  const first = ads[0];
  const yt = first.youtube ?? {};
  const ops: any[] = [
    { campaignBudgetOperation: { create: { resourceName: rn('campaignBudgets', -1), name: `${name} budget ${Date.now()}`, amountMicros: String(Math.round(s.daily_budget * 1e6)), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
    { campaignOperation: { create: { resourceName: rn('campaigns', -2), name, advertisingChannelType: 'DEMAND_GEN', status: 'PAUSED', campaignBudget: rn('campaignBudgets', -1), targetSpend: {},
      startDate: s.start_date, containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING' } } },
    { campaignCriterionOperation: { create: { campaign: rn('campaigns', -2), location: { geoTargetConstant: created.geo } } } },
    { adGroupOperation: { create: { resourceName: rn('adGroups', -3), name: `${name} — YouTube`, campaign: rn('campaigns', -2), status: 'ENABLED',
      demandGenAdGroupSettings: { channelControls: { selectedChannels: { youtubeInFeed: true, youtubeInStream: true, youtubeShorts: true, gmail: false, discover: false, display: false } } } } } },
    ...videos.map((id, i) => ({ assetOperation: { create: { resourceName: rn('assets', -10 - i), name: `${name} video ${i + 1}`, youtubeVideoAsset: { youtubeVideoId: id } } } })),
    ...(logo ? [{ assetOperation: { create: { resourceName: rn('assets', -4), name: `${name} logo`, imageAsset: { data: Buffer.from(logo.data).toString('base64') } } } }] : []),
    { adGroupAdOperation: { create: { adGroup: rn('adGroups', -3), status: 'PAUSED', ad: { name, finalUrls: [url], demandGenVideoResponsiveAd: {
      headlines: (yt.headlines ?? [first.headline ?? name]).slice(0, 5).map((text: string) => ({ text })),
      longHeadlines: (yt.long_headlines ?? [first.text.slice(0, 90)]).slice(0, 5).map((text: string) => ({ text })),
      descriptions: (yt.descriptions ?? [first.text.slice(0, 90)]).slice(0, 5).map((text: string) => ({ text })),
      videos: videos.map((_, i) => ({ asset: rn('assets', -10 - i) })), ...(logo ? { logoImages: [{ asset: rn('assets', -4) }] } : {}),
      businessName: { text: String(yt.business_name ?? name).slice(0, 25) },
    } } } } },
  ];
  const res = await gaCall(f, token, `/customers/${customer}/googleAds:mutate`, { mutateOperations: ops });
  created.campaign = res.mutateOperationResponses?.find((r: any) => r.campaignResult)?.campaignResult?.resourceName ?? true;
  await save();
  created.manage_url = 'https://ads.google.com/aw/campaigns';
}
