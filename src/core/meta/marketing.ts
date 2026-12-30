/**
 * Meta Marketing API, read-only: pulls connected ad accounts' ads (text, headline, button, image or video
 * thumbnail) and their daily results per ad, files the results with the Drive imports, and adds every ad to the
 * learning memory with its real outcome.
 *
 * Token: META_MARKETING_TOKEN — a system-user token with the ads_read permission and the "Analyze" (read-only) task on
 * the ad accounts. Docs: https://developers.facebook.com/docs/marketing-api/insights ,
 * https://developers.facebook.com/docs/marketing-api/reference/ad-creative/
 */
import { createHash } from 'node:crypto';
import type { Db } from '../db.ts';
import { benchmarksFrom, campaignSummaries } from '../adresults/benchmarks.ts';
import { kindFromObjective, kindOf, matchMapping, saveResultRows, type Mapping, type ResultRow } from '../adresults/import.ts';
import { saveLibraryAd } from '../library/ads.ts';
import { relearnOutcome, type Performance } from '../library/learn.ts';

export class MetaApiError extends Error {
  readonly code?: number;
  readonly rateLimited: boolean;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
    this.rateLimited = code !== undefined && [4, 17, 32, 613].includes(code) || (code !== undefined && code >= 80000 && code <= 80014);
  }
}

export interface MetaClient { get(path: string, params?: Record<string, string>): Promise<any>; all(path: string, params: Record<string, string>, max?: number): Promise<any[]> }

export function metaClient(opts: { token?: string; version?: string; fetchImpl?: typeof fetch } = {}): MetaClient {
  const token = opts.token ?? process.env.META_MARKETING_TOKEN;
  if (!token) throw new MetaApiError('Set META_MARKETING_TOKEN: a read-only system-user token with ads_read (see the back office for how).');
  const version = opts.version ?? process.env.META_GRAPH_VERSION ?? 'v27.0';
  const fetchImpl = opts.fetchImpl ?? fetch;
  const call = async (url: string) => {
    const res = await fetchImpl(url);
    const body = await res.json().catch(() => ({})) as any;
    if (!res.ok || body.error) {
      const e = body.error ?? {};
      // Never include the URL in the message: it carries the token.
      throw new MetaApiError(`Meta: ${e.message ?? `HTTP ${res.status}`}${e.code === 190 ? ' (the token is invalid or has expired)' : ''}`, e.code);
    }
    return body;
  };
  const url = (path: string, params: Record<string, string> = {}) =>
    `https://graph.facebook.com/${version}/${path.replace(/^\//, '')}?${new URLSearchParams({ ...params, access_token: token })}`;
  return {
    get: (path, params) => call(url(path, params)),
    async all(path, params, max = 5000) {
      const out: any[] = [];
      let next: string | null = url(path, params);
      while (next && out.length < max) {
        const body = await call(next);
        out.push(...(body.data ?? []));
        next = body.paging?.next ?? null;
      }
      return out.slice(0, max);
    },
  };
}

// ---- Accounts ----------------------------------------------------------------------------------------------

/** The ad accounts the token can read, saved so the back office can label and switch them on or off. */
export async function discoverAccounts(db: Db, client: MetaClient): Promise<{ id: string; name: string; currency: string; isNew: boolean }[]> {
  const accounts = await client.all('me/adaccounts', { fields: 'id,name,currency,account_status', limit: '100' });
  const out = [];
  for (const a of accounts) {
    const r = await db.one<{ inserted: boolean }>(
      `INSERT INTO meta_ad_accounts (id, name, account_label, currency) VALUES (?,?,?,?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, currency = excluded.currency RETURNING (xmax = 0) AS inserted`,
      [a.id, a.name ?? a.id, a.name ?? a.id, a.currency ?? null]);
    out.push({ id: a.id, name: a.name ?? a.id, currency: a.currency ?? '', isNew: Boolean(r?.inserted) });
  }
  return out;
}

/** Files an account's results under a label, e.g. "MY ACCONT", so they join the Drive imports and the key sheet. */
export async function labelAccount(db: Db, id: string, label: string, enabled = true): Promise<void> {
  const n = await db.run('UPDATE meta_ad_accounts SET account_label = ?, enabled = ? WHERE id = ?', [label.trim(), enabled, id]);
  if (!n) throw new MetaApiError(`No connected ad account ${id}. Run the account discovery first.`);
}

// ---- Results ---------------------------------------------------------------------------------------------

const sumActions = (list: { action_type: string; value: string }[] | undefined, types: string[]) =>
  (list ?? []).filter((a) => types.includes(a.action_type)).reduce((n, a) => n + Number(a.value || 0), 0);
const firstOf = (list: { action_type: string; value: string }[] | undefined, groups: string[][]) => {
  for (const g of groups) { const v = sumActions(list, g); if (v) return { value: v, type: g[0] }; }
  return null;
};
const OBJECTIVE: Record<string, string> = {
  OUTCOME_SALES: 'Sales', CONVERSIONS: 'Sales', PRODUCT_CATALOG_SALES: 'Sales', OUTCOME_LEADS: 'Leads', LEAD_GENERATION: 'Leads',
  OUTCOME_ENGAGEMENT: 'Engagement', MESSAGES: 'Engagement', POST_ENGAGEMENT: 'Engagement', OUTCOME_TRAFFIC: 'Traffic', LINK_CLICKS: 'Traffic',
  OUTCOME_AWARENESS: 'Awareness', REACH: 'Awareness', VIDEO_VIEWS: 'Awareness', OUTCOME_APP_PROMOTION: 'App promotion',
};
const PURCHASE = [['omni_purchase'], ['offsite_conversion.fb_pixel_purchase'], ['onsite_web_purchase']];
const LEAD = [['lead'], ['onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead']];
const MESSAGE = ['onsite_conversion.messaging_conversation_started_7d'];

/** Ads Manager's own result for the row: what the ad was aiming for, named even on days it got none. Null if Meta left it out. */
function metaResult(i: any): { indicator: string; value: number } | null {
  const list = (Array.isArray(i.results) ? i.results : []).filter((r: any) => r?.indicator)
    .map((r: any) => ({ indicator: String(r.indicator), value: Number(r.values?.[0]?.value ?? 0) || 0 }));
  return list.sort((a: { value: number }, b: { value: number }) => b.value - a.value)[0] ?? null;
}

/** One day of one ad's insights as a result row: Ads Manager's own result, or one worked out from the objective without it. */
export function insightToRow(i: any): ResultRow {
  const objective = OBJECTIVE[i.objective] ?? (i.objective ? String(i.objective) : null);
  const purchases = firstOf(i.actions, PURCHASE);
  const leads = firstOf(i.actions, LEAD);
  const messages = sumActions(i.actions, MESSAGE);
  const custom = (i.actions ?? []).filter((a: any) => String(a.action_type).startsWith('offsite_conversion.custom.')).sort((a: any, b: any) => Number(b.value) - Number(a.value))[0];
  let results = 0;
  let indicator: string | null = null;
  if (objective === 'Sales') {
    if (purchases) { results = purchases.value; indicator = `actions:${purchases.type === 'omni_purchase' ? 'offsite_conversion.fb_pixel_purchase' : purchases.type}`; }
    else if (custom) { results = Number(custom.value); indicator = `actions:${custom.action_type}`; }
  } else if (objective === 'Leads') {
    if (leads) { results = leads.value; indicator = `actions:${leads.type === 'lead' ? 'offsite_conversion.fb_pixel_lead' : leads.type}`; }
    else if (custom) { results = Number(custom.value); indicator = `actions:${custom.action_type}`; }
  } else if (objective === 'Engagement' && messages) { results = messages; indicator = `actions:${MESSAGE[0]}`; }
  else if (objective === 'Traffic') { results = Number(i.inline_link_clicks ?? 0); indicator = results ? 'actions:link_click' : null; }
  const own = metaResult(i);
  if (own) { results = own.value; indicator = own.indicator; }
  const value = firstOf(i.action_values, PURCHASE);
  const vids = (k: string) => (i[k] ? sumActions(i[k], ['video_view']) : null);
  const adName = `${i.ad_name ?? 'Ad'} · ${i.ad_id}`; // ad names repeat; the id keeps each ad's rows apart
  return {
    campaign_name: i.campaign_name ?? 'Unnamed campaign', adset_name: i.adset_name ?? '', ad_name: adName,
    period_start: i.date_start, period_end: i.date_stop ?? i.date_start, objective,
    // Counts arrive as text; whole numbers are stored, so anything odd is rounded rather than refused.
    spend_minor: Math.round(Number(i.spend ?? 0) * 100), impressions: Math.round(Number(i.impressions ?? 0)), reach: Math.round(Number(i.reach ?? 0)),
    link_clicks: Math.round(Number(i.inline_link_clicks ?? 0)), results, result_indicator: indicator,
    purchases: purchases?.value ?? null, purchase_value_minor: value ? Math.round(value.value * 100) : null,
    leads: leads?.value ?? null, messages: messages || null,
    landing_page_views: sumActions(i.actions, ['landing_page_view']) || null,
    adds_to_cart: firstOf(i.actions, [['omni_add_to_cart'], ['offsite_conversion.fb_pixel_add_to_cart']])?.value ?? null,
    video_3s: sumActions(i.actions, ['video_view']) || null, thruplays: vids('video_thruplay_watched_actions'),
    video_p25: vids('video_p25_watched_actions'), video_p50: vids('video_p50_watched_actions'), video_p75: vids('video_p75_watched_actions'),
    video_p95: vids('video_p95_watched_actions'), video_p100: vids('video_p100_watched_actions'),
    raw: { ad_id: i.ad_id, actions: i.actions ?? [], action_values: i.action_values ?? [] },
  };
}

const INSIGHT_FIELDS = ['ad_id', 'ad_name', 'adset_name', 'campaign_name', 'objective', 'spend', 'impressions', 'reach', 'inline_link_clicks', 'results', 'actions', 'action_values',
  'video_thruplay_watched_actions', 'video_p25_watched_actions', 'video_p50_watched_actions', 'video_p75_watched_actions', 'video_p95_watched_actions', 'video_p100_watched_actions'].join(',');
const AD_FIELDS = 'id,name,effective_status,created_time,campaign{name,objective},adset{name},creative{id,body,title,call_to_action_type,image_url,thumbnail_url,video_id,object_story_spec,asset_feed_spec}';
const ALL_STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'DISAPPROVED', 'PENDING_REVIEW', 'PREAPPROVED', 'PENDING_BILLING_INFO'];

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const prettyCta = (t: string | undefined) => (t ? t.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()).replace('Whatsapp', 'WhatsApp') : null);

/** The words of a creative, wherever Meta keeps them (plain, link post, video post, or dynamic creative). */
export function creativeWords(c: any): { text: string | null; headline: string | null; cta: string | null; format: string } {
  const link = c?.object_story_spec?.link_data;
  const video = c?.object_story_spec?.video_data;
  const feed = c?.asset_feed_spec;
  return {
    text: c?.body ?? link?.message ?? video?.message ?? feed?.bodies?.map((b: any) => b.text).join('\n\n') ?? null,
    headline: c?.title ?? link?.name ?? video?.title ?? feed?.titles?.[0]?.text ?? null,
    cta: prettyCta(c?.call_to_action_type ?? link?.call_to_action?.type ?? video?.call_to_action?.type ?? feed?.call_to_action_types?.[0]),
    format: feed ? 'dynamic' : c?.video_id || video ? 'video' : link?.child_attachments ? 'carousel' : 'image',
  };
}

async function downloadImage(url: string, fetchImpl: typeof fetch): Promise<{ data: Buffer; type: string } | null> {
  try {
    const res = await fetchImpl(url);
    const type = res.headers.get('content-type')?.split(';')[0] ?? '';
    if (!res.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
    const data = Buffer.from(await res.arrayBuffer());
    return data.length <= 4 * 1024 * 1024 ? { data, type } : null;
  } catch {
    return null;
  }
}

export interface SyncReport { account: string; days: string; resultRows: number; ads: number; newAds: number; withWords: number }

/**
 * Pulls one account: results per ad per day (from a few days before the last sync, since Meta's figures settle),
 * then every ad's creative into the ad library, with its real performance so the memory learns from it.
 */
export async function syncAccount(db: Db, client: MetaClient, accountId: string, opts: { since?: string; fetchImpl?: typeof fetch } = {}): Promise<SyncReport> {
  const acct = await db.one<{ id: string; name: string; account_label: string; currency: string | null; synced_until: string | null }>(
    "SELECT id, name, account_label, currency, to_char(synced_until, 'YYYY-MM-DD') AS synced_until FROM meta_ad_accounts WHERE id = ?", [accountId]);
  if (!acct) throw new MetaApiError(`No connected ad account ${accountId}.`);
  const until = today();
  const since = opts.since ?? (acct.synced_until ? addDays(acct.synced_until, -3) : process.env.META_SYNC_SINCE ?? '2025-01-01');
  try {
    // 1. Results, in 30-day windows to keep each answer small.
    const rows: ResultRow[] = [];
    for (let from = since; from <= until; from = addDays(from, 30)) {
      const to = addDays(from, 29) < until ? addDays(from, 29) : until;
      const data = await client.all(`${acct.id}/insights`, {
        level: 'ad', time_increment: '1', time_range: JSON.stringify({ since: from, until: to }), fields: INSIGHT_FIELDS, limit: '500',
      }, 50_000);
      for (const i of data) {
        const row = insightToRow(i);
        if (row.spend_minor > 0 || row.impressions > 0) rows.push(row);
      }
    }
    const currency = acct.currency ?? 'NGN';
    await db.tx(async (q) => {
      const imp = await q.one<{ id: number }>(
        `INSERT INTO ad_imports (account, source, file_name, level, currency, rows_read, rows_saved, period_start, period_end, file_sha256, imported_by)
         VALUES (?, 'meta_api', ?, 'ad', ?, ?, ?, ?, ?, ?, 'marketing_api') RETURNING id`,
        [acct.account_label, `Marketing API · ${acct.name} (${acct.id})`, currency, rows.length, rows.length, since, until,
          createHash('sha256').update(`${acct.id}:${since}:${until}:${Date.now()}`).digest('hex')]);
      await saveResultRows(q, { account: acct.account_label, level: 'ad', currency, importId: imp!.id, rows });
    });

    // 2. Every ad's creative into the library, with its real performance.
    const ads = await client.all(`${acct.id}/ads`, { fields: AD_FIELDS, effective_status: JSON.stringify(ALL_STATUSES), limit: '100' }, 5000);
    const perf = await performanceByAd(db, acct.account_label);
    const maps = await db.all<Mapping & { account: string }>('SELECT * FROM ad_campaign_map WHERE account = ?', [acct.account_label]);
    let newAds = 0;
    let withWords = 0;
    for (const ad of ads) {
      const w = creativeWords(ad.creative);
      const p = perf.get(String(ad.id)) ?? null;
      const map = matchMapping(ad.campaign?.name ?? '', maps);
      const existing = await db.one('SELECT id, permission, screenshot IS NOT NULL OR blob_key IS NOT NULL AS has_image FROM library_ads WHERE source = ? AND platform = ? AND external_id = ?', ['meta_account', 'meta', String(ad.id)]);
      const imageUrl = ad.creative?.image_url ?? ad.creative?.thumbnail_url ?? null;
      const image = imageUrl && !existing?.has_image && existing?.permission !== 'refused' ? await downloadImage(imageUrl, opts.fetchImpl ?? fetch) : null;
      const active = ad.effective_status === 'ACTIVE';
      const saved = await saveLibraryAd(db, {
        source: 'meta_account', platform: 'meta', externalId: String(ad.id),
        url: `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${acct.id.replace(/^act_/, '')}&selected_ad_ids=${ad.id}`,
        market: currency === 'NGN' ? 'NG' : acct.account_label, advertiser: acct.account_label, businessType: map?.business_type ?? null,
        format: w.format, adText: w.text, headline: w.headline, callToAction: w.cta,
        startedOn: ad.created_time ? String(ad.created_time).slice(0, 10) : null,
        lastSeenRunning: active ? today() : p?.last_day ?? null, stoppedOn: active ? null : p?.last_day ?? null,
        media: [ad.creative?.image_url, ad.creative?.thumbnail_url].filter(Boolean),
        raw: { ad_name: ad.name, campaign: ad.campaign?.name, adset: ad.adset?.name, status: ad.effective_status, creative_id: ad.creative?.id, video_id: ad.creative?.video_id ?? null },
        screenshot: image, addedBy: 'marketing_api', accountId: acct.id,
      });
      // A paused ad switched back on is running again.
      if (active) await db.run('UPDATE library_ads SET stopped_on = NULL WHERE id = ?', [saved.id]);
      if (saved.created) newAds++;
      if (w.text || w.headline) withWords++;
      if (p) {
        const { last_day: _drop, ...performance } = p;
        await db.run('UPDATE library_ads SET performance = ?::jsonb WHERE id = ?', [performance, saved.id]);
        await relearnOutcome(db, saved.id);
      }
    }
    await db.run('UPDATE meta_ad_accounts SET last_synced_at = now(), synced_until = ?, last_error = NULL WHERE id = ?', [until, acct.id]);
    return { account: acct.account_label, days: `${since} to ${until}`, resultRows: rows.length, ads: ads.length, newAds, withWords };
  } catch (err) {
    await db.run('UPDATE meta_ad_accounts SET last_error = ? WHERE id = ?', [err instanceof Error ? err.message.slice(0, 500) : String(err), acct.id]);
    throw err;
  }
}

/** Each ad's real performance over all its days, judged against the benchmark for its type of business. */
async function performanceByAd(db: Db, accountLabel: string): Promise<Map<string, Performance & { last_day: string }>> {
  const rows = await db.all<{ ad_id: string; campaign_name: string; spend: number; results: number; indicator: string | null; objective: string | null; purchases: number; last_day: string }>(
    `SELECT raw->>'ad_id' AS ad_id, MIN(campaign_name) AS campaign_name, SUM(spend_minor)::float / 100 AS spend, SUM(results)::float AS results,
            MODE() WITHIN GROUP (ORDER BY result_indicator) FILTER (WHERE result_indicator IS NOT NULL) AS indicator,
            MAX(objective) AS objective, COALESCE(SUM(purchases), 0)::float AS purchases, to_char(MAX(period_start), 'YYYY-MM-DD') AS last_day
     FROM ad_results WHERE account = ? AND level = 'ad' AND raw->>'ad_id' IS NOT NULL GROUP BY raw->>'ad_id'`, [accountLabel]);
  const names = new Map((await db.all<{ indicator: string; kind: string }>('SELECT indicator, kind FROM ad_conversion_names WHERE account = ?', [accountLabel])).map((n) => [n.indicator, n.kind]));
  const maps = await db.all<Mapping & { account: string }>('SELECT * FROM ad_campaign_map WHERE account = ?', [accountLabel]);
  const bench = benchmarksFrom(await campaignSummaries(db));
  const out = new Map<string, Performance & { last_day: string }>();
  for (const r of rows) {
    let kind: string = r.indicator ? kindOf(r.indicator) : kindFromObjective(r.objective);
    if (kind === 'custom' && r.indicator) kind = names.get(r.indicator) ?? 'custom';
    const map = matchMapping(r.campaign_name, maps);
    const typical = bench.find((b) => b.businessType === map?.business_type && b.kind === kind && b.reliable)?.costPerResult?.median ?? null;
    const orders = kind === 'purchase' ? r.purchases || r.results : 0;
    const margin = map?.product_price_ngn && map.product_cost_ngn !== null && map.product_cost_ngn !== undefined ? map.product_price_ngn - map.product_cost_ngn : null;
    out.set(r.ad_id, {
      spend_ngn: Math.round(r.spend), results: r.results, kind, cost_per_result_ngn: r.results ? Math.round(r.spend / r.results) : null,
      typical_cost_ngn: typical ? Math.round(typical) : null,
      profit_ngn: margin !== null && kind === 'purchase' ? Math.round(orders * margin - r.spend) : null,
      last_day: r.last_day,
    });
  }
  return out;
}

/** Syncs every connected, switched-on account. Stops early on Meta's rate limit and says so. */
export async function syncAll(db: Db, client: MetaClient, opts: { fetchImpl?: typeof fetch } = {}): Promise<{ done: SyncReport[]; failed: { account: string; error: string }[] }> {
  const accounts = await db.all<{ id: string; account_label: string }>('SELECT id, account_label FROM meta_ad_accounts WHERE enabled ORDER BY id');
  const done: SyncReport[] = [];
  const failed: { account: string; error: string }[] = [];
  for (const a of accounts) {
    try {
      done.push(await syncAccount(db, client, a.id, opts));
    } catch (err) {
      failed.push({ account: a.account_label, error: err instanceof Error ? err.message : String(err) });
      if (err instanceof MetaApiError && err.rateLimited) break;
    }
  }
  return { done, failed };
}
