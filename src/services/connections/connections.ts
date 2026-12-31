/**
 * Owners' own Meta, TikTok and Google Ads accounts, for reading results and for creating paused ads when the owner publishes. The owner signs in on the platform's own page
 * (OAuth); Craft keeps an encrypted token, lists the ad accounts it can read, and pulls each ad's daily results.
 *
 * Meta (developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow, Graph API v27.0):
 *   - sign-in: https://www.facebook.com/v27.0/dialog/oauth with client_id, redirect_uri, state, response_type=code and either
 *     config_id (Facebook Login for Business, META_LOGIN_CONFIG_ID) or scope=ads_read
 *   - GET /oauth/access_token (code → token), then grant_type=fb_exchange_token for a long-lived token: "about 60 days",
 *     with no refresh — the owner connects again when it ends.
 *   - ad accounts: id (act_…), name, currency, account_status (1 = active), funding_source (a payment method is set)
 *   - results: the ad account's insights per ad per day (the same reading as the ads creator's connector)
 *   - real owners can connect only once the app has Advanced Access to ads_read (App Review, after Business Verification).
 * TikTok API for Business (from TikTok's official SDK, github.com/tiktok/tiktok-business-api-sdk, v1.3):
 *   - sign-in: the advertiser authorization URL shown on the developer app's page (TIKTOK_ADS_AUTH_URL); Craft adds state.
 *   - POST /open_api/v1.3/oauth2/access_token/ {app_id, secret, auth_code}
 *   - GET  /open_api/v1.3/oauth2/advertiser/get/?app_id&secret, header Access-Token
 *   - GET  /open_api/v1.3/report/integrated/get/ (report_type, data_level, dimensions, metrics as JSON, Access-Token)
 *   - GET  /open_api/v1.3/ad/get/ (fields: ad_name, ad_text, call_to_action)
 *   - every answer: {code (0 = success), message, request_id, data}
 * Google Ads API v26 (developers.google.com/google-ads/api): OAuth with scope https://www.googleapis.com/auth/adwords and
 *   access_type=offline; GET /v26/customers:listAccessibleCustomers → resourceNames; POST /v26/customers/{id}/googleAds:search
 *   {query} with nextPageToken. Developer tokens were retired in September 2026: access belongs to the Google Cloud
 *   project of the OAuth client, which needs at least Explorer access for real (production) accounts.
 */
import { randomBytes } from 'node:crypto';
import type { Db } from '../../core/db.ts';
import { open, seal } from '../../core/secrets.ts';
import { emit } from '../../platform/outbox.ts';

export type ConnPlatform = 'meta' | 'tiktok' | 'google_ads';
export const CONN_PLATFORMS: ConnPlatform[] = ['meta', 'tiktok', 'google_ads'];
export const CONN_LABEL: Record<ConnPlatform, string> = { meta: 'Meta (Facebook and Instagram)', tiktok: 'TikTok', google_ads: 'Google Ads (YouTube)' };

export class ConnectionError extends Error {
  /** The platform no longer accepts the token: the owner must connect again. */
  readonly reconnect: boolean;
  constructor(message: string, reconnect = false) { super(message); this.reconnect = reconnect; }
}

interface Tokens { access_token: string; refresh_token?: string | null; expires_at?: number | null }
export interface AdAccount { id: string; name: string; currency: string | null; active?: boolean; has_payment?: boolean }
export interface ResultRow { ad_id: string; day: string; ad_name: string | null; ad_text: string | null; spend_micro: number; impressions: number; clicks: number; results: number }

const publicUrl = () => (process.env.AIADS_PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '');
export const callbackUrl = (p: ConnPlatform) => `${publicUrl()}/api/connections/${p}/callback`;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** Which connections this server can offer, and what is missing for the others. */
export function connectionSetup(p: ConnPlatform): { ready: boolean; missing: string[] } {
  const need = p === 'meta' ? ['META_APP_ID', 'META_APP_SECRET'] : p === 'tiktok' ? ['TIKTOK_ADS_APP_ID', 'TIKTOK_ADS_APP_SECRET', 'TIKTOK_ADS_AUTH_URL'] : ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET'];
  const missing = [...need.filter((k) => !process.env[k]?.trim()), ...(process.env.AIADS_TOKEN_KEY?.trim() ? [] : ['AIADS_TOKEN_KEY'])];
  return { ready: missing.length === 0, missing };
}

// ---- Meta ---------------------------------------------------------------------------------------------------------

const metaVersion = () => process.env.META_GRAPH_VERSION ?? 'v27.0';

export function metaAuthUrl(state: string): string {
  const u = new URL(`https://www.facebook.com/${metaVersion()}/dialog/oauth`);
  const config = process.env.META_LOGIN_CONFIG_ID?.trim();
  u.search = new URLSearchParams({
    client_id: process.env.META_APP_ID ?? '', redirect_uri: callbackUrl('meta'), state, response_type: 'code',
    // Facebook Login for Business uses a configuration made in the App Dashboard instead of a scope list.
    // ads_read for results; ads_management and the Pages permissions so Craft can create the owner's ads (paused).
    ...(config ? { config_id: config } : { scope: 'ads_read,ads_management,pages_show_list,pages_read_engagement' }),
  }).toString();
  return u.toString();
}

export async function graph<T>(fetchImpl: typeof fetch, path: string, params: Record<string, string>): Promise<T> {
  const res = await fetchImpl(`https://graph.facebook.com/${metaVersion()}/${path.replace(/^\//, '')}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(30_000) });
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || body.error) {
    const e = body.error ?? {};
    // Never include the address in the message: it carries the token. Code 190: the token is invalid or expired.
    throw new ConnectionError(`Meta: ${e.message ?? `HTTP ${res.status}`}`, e.code === 190 || res.status === 401);
  }
  return body as T;
}

export async function graphAll<T>(fetchImpl: typeof fetch, path: string, params: Record<string, string>, max = 5000): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  for (let i = 0; i < 100 && out.length < max; i++) {
    const page = await graph<{ data?: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(fetchImpl, path, { ...params, ...(after ? { after } : {}) });
    out.push(...(page.data ?? []));
    after = page.paging?.next ? page.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return out;
}

export async function metaExchange(code: string, fetchImpl: typeof fetch = fetch): Promise<{ tokens: Tokens; accounts: AdAccount[] }> {
  const app = { client_id: process.env.META_APP_ID ?? '', client_secret: process.env.META_APP_SECRET ?? '' };
  const short = await graph<{ access_token?: string }>(fetchImpl, 'oauth/access_token', { ...app, redirect_uri: callbackUrl('meta'), code });
  if (!short.access_token) throw new ConnectionError('Meta did not return an access token.');
  // A long-lived token (about 60 days) so daily updates keep working; Meta offers no refresh after that.
  const long = await graph<{ access_token?: string; expires_in?: number }>(fetchImpl, 'oauth/access_token', { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
  const tokens: Tokens = { access_token: long.access_token ?? short.access_token, refresh_token: null, expires_at: long.expires_in ? Date.now() + long.expires_in * 1000 : null };
  const list = await graphAll<{ id: string; name?: string; currency?: string; account_status?: number; funding_source?: string }>(fetchImpl, 'me/adaccounts',
    { access_token: tokens.access_token, fields: 'id,name,currency,account_status,funding_source', limit: '100' }, 200);
  return { tokens, accounts: list.map((a) => ({ id: a.id, name: a.name ?? a.id, currency: a.currency ?? null, active: a.account_status === 1, has_payment: Boolean(a.funding_source) })) };
}

export async function metaResults(tokens: Tokens, accountId: string, since: string, until: string, fetchImpl: typeof fetch = fetch): Promise<ResultRow[]> {
  if (tokens.expires_at && tokens.expires_at < Date.now()) throw new ConnectionError('Meta access has ended (it lasts about 60 days).', true);
  const { insightToRow } = await import('../../core/meta/marketing.ts');
  const insights = await graphAll<any>(fetchImpl, `${accountId}/insights`, {
    access_token: tokens.access_token, level: 'ad', time_increment: '1', time_range: JSON.stringify({ since, until }), limit: '500',
    fields: 'ad_id,ad_name,adset_name,campaign_name,objective,spend,impressions,reach,inline_link_clicks,results,actions,action_values',
  });
  // Results are counted the way Ads Manager does for each campaign's objective (shared with the ads creator's connector).
  return insights.map((i) => {
    const r = insightToRow(i);
    return { ad_id: String(i.ad_id), day: String(i.date_start), ad_name: i.ad_name ?? null, ad_text: null,
      spend_micro: Math.round(num(i.spend) * 1e6), impressions: num(i.impressions), clicks: num(i.inline_link_clicks), results: num(r.results) };
  });
}

// ---- TikTok ------------------------------------------------------------------------------------------------------

const TT = 'https://business-api.tiktok.com/open_api/v1.3';

async function tiktok<T>(fetchImpl: typeof fetch, path: string, o: { token?: string; query?: Record<string, unknown>; body?: unknown }): Promise<T> {
  const q = new URLSearchParams(Object.entries(o.query ?? {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const res = await fetchImpl(`${TT}${path}${q.size ? `?${q}` : ''}`, {
    method: o.body ? 'POST' : 'GET',
    headers: { accept: 'application/json', ...(o.token ? { 'Access-Token': o.token } : {}), ...(o.body ? { 'content-type': 'application/json' } : {}) },
    ...(o.body ? { body: JSON.stringify(o.body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { code?: number; message?: string; data?: T };
  if (!res.ok || body.code !== 0) {
    // TikTok reports a bad or revoked token in its message; asking the owner to reconnect is the only fix.
    const msg = body.message ?? `HTTP ${res.status}`;
    throw new ConnectionError(`TikTok: ${msg}`, res.status === 401 || /access[_ ]?token|unauthori[sz]ed|permission/i.test(msg));
  }
  return body.data as T;
}

const tiktokApp = () => ({ app_id: process.env.TIKTOK_ADS_APP_ID ?? '', secret: process.env.TIKTOK_ADS_APP_SECRET ?? '' });

export function tiktokAuthUrl(state: string): string {
  const base = process.env.TIKTOK_ADS_AUTH_URL ?? '';
  const u = new URL(base);
  u.searchParams.set('state', state);
  return u.toString();
}

export async function tiktokExchange(code: string, fetchImpl: typeof fetch = fetch): Promise<{ tokens: Tokens; accounts: AdAccount[] }> {
  const d = await tiktok<{ access_token: string; refresh_token?: string; access_token_expire_in?: number; advertiser_ids?: string[] }>(
    fetchImpl, '/oauth2/access_token/', { body: { ...tiktokApp(), auth_code: code } });
  if (!d?.access_token) throw new ConnectionError('TikTok did not return an access token.');
  const tokens: Tokens = { access_token: d.access_token, refresh_token: d.refresh_token ?? null,
    expires_at: d.access_token_expire_in ? Date.now() + d.access_token_expire_in * 1000 : null };
  const list = await tiktok<{ list?: { advertiser_id: string; advertiser_name?: string; currency?: string }[] }>(
    fetchImpl, '/oauth2/advertiser/get/', { token: tokens.access_token, query: tiktokApp() });
  const accounts = (list?.list ?? []).map((a) => ({ id: String(a.advertiser_id), name: a.advertiser_name ?? String(a.advertiser_id), currency: a.currency ?? null }));
  return { tokens, accounts: accounts.length ? accounts : (d.advertiser_ids ?? []).map((id) => ({ id: String(id), name: String(id), currency: null })) };
}

export async function tiktokResults(tokens: Tokens, advertiserId: string, since: string, until: string, fetchImpl: typeof fetch = fetch): Promise<ResultRow[]> {
  const rows: ResultRow[] = [];
  for (let page = 1, pages = 1; page <= pages && page <= 50; page++) {
    const d = await tiktok<{ list?: { dimensions: Record<string, string>; metrics: Record<string, string> }[]; page_info?: { total_page?: number } }>(fetchImpl, '/report/integrated/get/', {
      token: tokens.access_token,
      query: { advertiser_id: advertiserId, report_type: 'BASIC', data_level: 'AUCTION_AD', dimensions: ['ad_id', 'stat_time_day'],
        metrics: ['spend', 'impressions', 'clicks', 'conversion'], start_date: since, end_date: until, page: String(page), page_size: '1000' },
    });
    pages = d?.page_info?.total_page ?? 1;
    for (const r of d?.list ?? []) {
      rows.push({ ad_id: String(r.dimensions.ad_id), day: String(r.dimensions.stat_time_day).slice(0, 10), ad_name: null, ad_text: null,
        spend_micro: Math.round(num(r.metrics.spend) * 1e6), impressions: num(r.metrics.impressions), clicks: num(r.metrics.clicks), results: num(r.metrics.conversion) });
    }
  }
  // Names and words of the ads that had results.
  const ids = [...new Set(rows.map((r) => r.ad_id))];
  const words = new Map<string, { name: string | null; text: string | null }>();
  for (let i = 0; i < ids.length && i < 1000; i += 100) {
    const d = await tiktok<{ list?: { ad_id: string; ad_name?: string; ad_text?: string }[] }>(fetchImpl, '/ad/get/', {
      token: tokens.access_token,
      query: { advertiser_id: advertiserId, filtering: { ad_ids: ids.slice(i, i + 100) }, fields: ['ad_id', 'ad_name', 'ad_text', 'call_to_action'], page_size: '100' },
    }).catch(() => null);
    for (const a of d?.list ?? []) words.set(String(a.ad_id), { name: a.ad_name ?? null, text: a.ad_text ?? null });
  }
  return rows.map((r) => ({ ...r, ad_name: words.get(r.ad_id)?.name ?? null, ad_text: words.get(r.ad_id)?.text ?? null }));
}

// ---- Google Ads ----------------------------------------------------------------------------------------------------

const GA = 'https://googleads.googleapis.com/v26';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

export function googleAuthUrl(state: string): string {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({
    client_id: process.env.GOOGLE_ADS_CLIENT_ID ?? '', redirect_uri: callbackUrl('google_ads'), response_type: 'code',
    scope: 'https://www.googleapis.com/auth/adwords', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  }).toString();
  return u.toString();
}

async function googleToken(fetchImpl: typeof fetch, params: Record<string, string>): Promise<Tokens> {
  const res = await fetchImpl(GOOGLE_TOKEN, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_ADS_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET ?? '', ...params }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) throw new ConnectionError(`Google sign-in: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`, body.error === 'invalid_grant');
  return { access_token: body.access_token, refresh_token: body.refresh_token ?? params.refresh_token ?? null, expires_at: Date.now() + (body.expires_in ?? 3600) * 1000 };
}

async function googleAds<T>(fetchImpl: typeof fetch, tokens: Tokens, path: string, body?: unknown): Promise<T> {
  const res = await fetchImpl(`${GA}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    const e = json.error ?? json[0]?.error ?? {};
    const detail = e.details?.[0]?.errors?.[0]?.message;
    throw new ConnectionError(`Google Ads: ${detail ?? e.message ?? `HTTP ${res.status}`}`, res.status === 401);
  }
  return json as T;
}

export async function googleExchange(code: string, fetchImpl: typeof fetch = fetch): Promise<{ tokens: Tokens; accounts: AdAccount[] }> {
  const tokens = await googleToken(fetchImpl, { code, grant_type: 'authorization_code', redirect_uri: callbackUrl('google_ads') });
  if (!tokens.refresh_token) throw new ConnectionError('Google did not give Craft lasting access. Remove Craft under your Google account\'s third-party access and connect again.');
  const list = await googleAds<{ resourceNames?: string[] }>(fetchImpl, tokens, '/customers:listAccessibleCustomers');
  const accounts: AdAccount[] = [];
  for (const rn of (list.resourceNames ?? []).slice(0, 50)) {
    const id = rn.replace(/^customers\//, '');
    // An account Craft cannot read on its own (e.g. a manager account) is listed by its number only.
    const r = await googleAds<{ results?: { customer?: { descriptiveName?: string; currencyCode?: string } }[] }>(fetchImpl, tokens, `/customers/${id}/googleAds:search`,
      { query: 'SELECT customer.descriptive_name, customer.currency_code FROM customer' }).catch(() => null);
    const c = r?.results?.[0]?.customer;
    accounts.push({ id, name: c?.descriptiveName || id, currency: c?.currencyCode ?? null });
  }
  return { tokens, accounts };
}

/** A fresh access token: Google's last an hour; the refresh token gets a new one. */
async function googleFresh(tokens: Tokens, fetchImpl: typeof fetch): Promise<Tokens> {
  if (tokens.expires_at && tokens.expires_at > Date.now() + 60_000) return tokens;
  if (!tokens.refresh_token) throw new ConnectionError('Google access has expired.', true);
  return googleToken(fetchImpl, { refresh_token: tokens.refresh_token, grant_type: 'refresh_token' });
}

export async function googleResults(tokens: Tokens, customerId: string, since: string, until: string, fetchImpl: typeof fetch = fetch): Promise<ResultRow[]> {
  const rows: ResultRow[] = [];
  const query = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions
    FROM ad_group_ad WHERE segments.date BETWEEN '${since}' AND '${until}'`;
  let pageToken: string | undefined;
  for (let i = 0; i < 50; i++) {
    const r = await googleAds<{ results?: any[]; nextPageToken?: string }>(fetchImpl, tokens, `/customers/${customerId}/googleAds:search`, { query, ...(pageToken ? { pageToken } : {}) });
    for (const x of r.results ?? []) {
      rows.push({ ad_id: String(x.adGroupAd?.ad?.id), day: String(x.segments?.date), ad_name: x.adGroupAd?.ad?.name ?? null, ad_text: null,
        spend_micro: num(x.metrics?.costMicros), impressions: num(x.metrics?.impressions), clicks: num(x.metrics?.clicks), results: num(x.metrics?.conversions) });
    }
    pageToken = r.nextPageToken;
    if (!pageToken) break;
  }
  return rows;
}

// ---- Storing connections, signing in, syncing ------------------------------------------------------------------

const STATE_MINUTES = 15;

/** Pages the owner may be sent back to after signing in. Anything else goes to the Connected accounts page. */
export const RETURN_PAGES = ['/interview'] as const;

/** Starts a sign-in: a one-time state tied to this business, and the platform's page to send the owner to. */
export async function startConnection(db: Db, clientId: string, p: ConnPlatform, returnTo?: string | null): Promise<string> {
  const setup = connectionSetup(p);
  if (!setup.ready) throw new ConnectionError(`${CONN_LABEL[p]} connections are not set up on this server yet.`);
  const state = randomBytes(24).toString('base64url');
  const back = RETURN_PAGES.find((r) => r === returnTo) ?? null;
  await db.run('INSERT INTO oauth_states (state, client_id, platform, return_to) VALUES (?,?,?,?)', [state, clientId, p, back]);
  await db.run(`DELETE FROM oauth_states WHERE created_at < now() - interval '1 day'`);
  return p === 'meta' ? metaAuthUrl(state) : p === 'tiktok' ? tiktokAuthUrl(state) : googleAuthUrl(state);
}

/**
 * Finishes a sign-in. The state must be one this business started, for this platform, in the last 15 minutes, and
 * it works once: a forged or replayed sign-in cannot attach someone else's account to this business.
 */
export async function finishConnection(db: Db, clientId: string, p: ConnPlatform, state: string, code: string, fetchImpl: typeof fetch = fetch): Promise<{ accounts: AdAccount[]; returnTo: string | null }> {
  const ok = await db.one<{ return_to: string | null }>(`DELETE FROM oauth_states WHERE state = ? AND client_id = ? AND platform = ? AND created_at > now() - make_interval(mins => ${STATE_MINUTES}) RETURNING return_to`, [state, clientId, p]);
  if (!ok) throw new ConnectionError('This sign-in link has expired or was not started here. Please press Connect again.');
  const { tokens, accounts } = p === 'meta' ? await metaExchange(code, fetchImpl) : p === 'tiktok' ? await tiktokExchange(code, fetchImpl) : await googleExchange(code, fetchImpl);
  const only = accounts.length === 1 ? accounts[0] : null;
  await db.run(
    `INSERT INTO ad_connections (client_id, platform, status, token_box, accounts, account_id, account_name, currency, access_ends_at)
     VALUES (?,?, 'connected', ?, ?::jsonb, ?, ?, ?, ?)
     ON CONFLICT (client_id, platform) DO UPDATE SET status = 'connected', token_box = excluded.token_box, accounts = excluded.accounts, last_error = NULL, updated_at = now(),
       access_ends_at = excluded.access_ends_at,
       account_id = COALESCE(CASE WHEN excluded.accounts @> jsonb_build_array(jsonb_build_object('id', ad_connections.account_id)) THEN ad_connections.account_id END, excluded.account_id),
       account_name = COALESCE(CASE WHEN excluded.accounts @> jsonb_build_array(jsonb_build_object('id', ad_connections.account_id)) THEN ad_connections.account_name END, excluded.account_name),
       currency = COALESCE(CASE WHEN excluded.accounts @> jsonb_build_array(jsonb_build_object('id', ad_connections.account_id)) THEN ad_connections.currency END, excluded.currency)`,
    [clientId, p, seal(tokens), JSON.stringify(accounts), only?.id ?? null, only?.name ?? null, only?.currency ?? null,
      // Only where access cannot be refreshed (Meta); Google and TikTok renew their own.
      p === 'meta' && tokens.expires_at ? new Date(tokens.expires_at).toISOString() : null]);
  if (p === 'meta' && only) await fillAdAccountSetup(db, clientId, only);
  return { accounts, returnTo: RETURN_PAGES.find((r) => r === ok.return_to) ?? null };
}

export async function chooseAccount(db: Db, clientId: string, p: ConnPlatform, accountId: string): Promise<void> {
  const c = await db.one<{ accounts: AdAccount[] }>('SELECT accounts FROM ad_connections WHERE client_id = ? AND platform = ?', [clientId, p]);
  const a = c?.accounts.find((x) => x.id === accountId);
  if (!a) throw new ConnectionError('That account is not one this connection can read.');
  await db.run('UPDATE ad_connections SET account_id = ?, account_name = ?, currency = ?, synced_until = NULL, updated_at = now() WHERE client_id = ? AND platform = ?',
    [a.id, a.name, a.currency, clientId, p]);
  if (p === 'meta') await fillAdAccountSetup(db, clientId, a);
}

/** A chosen Meta account answers core's ad-account page from Meta itself (core fills it in when it hears this). */
async function fillAdAccountSetup(db: Db, clientId: string, a: AdAccount): Promise<void> {
  await emit(db, 'connections', 'connection.account_chosen', { client_id: clientId, platform: 'meta', account: a });
}

/** Removes the connection and its stored token; Google's access is also revoked at Google. Results already pulled stay. */
export async function disconnect(db: Db, clientId: string, p: ConnPlatform, fetchImpl: typeof fetch = fetch): Promise<void> {
  const c = await db.one<{ token_box: string }>('SELECT token_box FROM ad_connections WHERE client_id = ? AND platform = ?', [clientId, p]);
  if (!c) return;
  if (p === 'meta') {
    try {
      const t = open<Tokens>(c.token_box);
      await fetchImpl(`https://graph.facebook.com/${metaVersion()}/me/permissions?${new URLSearchParams({ access_token: t.access_token })}`, { method: 'DELETE', signal: AbortSignal.timeout(10_000) });
    } catch { /* the stored token goes either way */ }
    await emit(db, 'connections', 'connection.removed', { client_id: clientId, platform: 'meta' });
  }
  if (p === 'google_ads') {
    try {
      const t = open<Tokens>(c.token_box);
      await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh_token ?? t.access_token)}`, { method: 'POST', signal: AbortSignal.timeout(10_000) });
    } catch { /* the stored token goes either way */ }
  }
  await db.run('DELETE FROM ad_connections WHERE client_id = ? AND platform = ?', [clientId, p]);
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Pulls the chosen account's results: the last 30 days on first sync, then from three days before the last sync. */
export async function syncConnection(db: Db, clientId: string, p: ConnPlatform, fetchImpl: typeof fetch = fetch): Promise<{ rows: number }> {
  const c = await db.one<{ token_box: string; account_id: string | null; synced_until: string | null }>(
    `SELECT token_box, account_id, synced_until::text FROM ad_connections WHERE client_id = ? AND platform = ? AND status = 'connected'`, [clientId, p]);
  if (!c?.account_id) return { rows: 0 };
  const until = day(new Date(Date.now() - 86_400_000));
  const since = c.synced_until ? day(new Date(Date.parse(c.synced_until) - 3 * 86_400_000)) : day(new Date(Date.now() - 30 * 86_400_000));
  try {
    let tokens = open<Tokens>(c.token_box);
    let rows: ResultRow[];
    if (p === 'meta') {
      rows = await metaResults(tokens, c.account_id, since, until, fetchImpl);
    } else if (p === 'google_ads') {
      const fresh = await googleFresh(tokens, fetchImpl);
      if (fresh !== tokens) { tokens = fresh; await db.run('UPDATE ad_connections SET token_box = ? WHERE client_id = ? AND platform = ?', [seal(tokens), clientId, p]); }
      rows = await googleResults(tokens, c.account_id, since, until, fetchImpl);
    } else {
      rows = await tiktokResults(tokens, c.account_id, since, until, fetchImpl);
    }
    await db.tx(async (q) => {
      for (const r of rows) {
        await q.run(
          `INSERT INTO connected_ad_results (client_id, platform, account_id, ad_id, day, ad_name, ad_text, spend_micro, impressions, clicks, results)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (client_id, platform, account_id, ad_id, day) DO UPDATE SET ad_name = COALESCE(excluded.ad_name, connected_ad_results.ad_name),
             ad_text = COALESCE(excluded.ad_text, connected_ad_results.ad_text), spend_micro = excluded.spend_micro, impressions = excluded.impressions,
             clicks = excluded.clicks, results = excluded.results`,
          [clientId, p, c.account_id, r.ad_id, r.day, r.ad_name, r.ad_text, r.spend_micro, r.impressions, r.clicks, r.results]);
      }
      await q.run(`UPDATE ad_connections SET last_synced_at = now(), synced_until = ?, last_error = NULL WHERE client_id = ? AND platform = ?`, [until, clientId, p]);
    });
    return { rows: rows.length };
  } catch (err) {
    const reconnect = err instanceof ConnectionError && err.reconnect;
    await db.run(`UPDATE ad_connections SET last_error = ?, status = CASE WHEN ? THEN 'needs_reconnect' ELSE status END, updated_at = now() WHERE client_id = ? AND platform = ?`,
      [(err instanceof Error ? err.message : String(err)).slice(0, 500), reconnect, clientId, p]);
    throw err;
  }
}

/** Every connected account with an account chosen, for the worker's daily run. */
export async function syncAllConnections(db: Db, fetchImpl: typeof fetch = fetch): Promise<{ done: number; failed: number }> {
  const list = await db.all<{ client_id: string; platform: ConnPlatform }>(`SELECT client_id, platform FROM ad_connections WHERE status = 'connected' AND account_id IS NOT NULL`);
  let done = 0, failed = 0;
  for (const c of list) {
    try { await syncConnection(db, c.client_id, c.platform, fetchImpl); done++; } catch { failed++; }
  }
  return { done, failed };
}

/**
 * A fresh access token for another service to use on the owner's behalf (publishing, reading ads for suggestions):
 * Google's is renewed first if it is about to run out. Each hand-out is recorded.
 */
export async function accessToken(db: Db, clientId: string, p: ConnPlatform, o: { caller: string; purpose: string; requestId?: string | null }, fetchImpl: typeof fetch = fetch): Promise<{ access_token: string; account_id: string; currency: string | null } | null> {
  const c = await db.one<{ token_box: string; account_id: string | null; currency: string | null }>(
    "SELECT token_box, account_id, currency FROM ad_connections WHERE client_id = ? AND platform = ? AND status = 'connected'", [clientId, p]);
  if (!c?.account_id) return null;
  let tokens = open<Tokens>(c.token_box);
  if (p === 'google_ads') {
    const fresh = await googleFresh(tokens, fetchImpl);
    if (fresh !== tokens) { tokens = fresh; await db.run('UPDATE ad_connections SET token_box = ? WHERE client_id = ? AND platform = ?', [seal(tokens), clientId, p]); }
  }
  await db.run('INSERT INTO token_handouts (client_id, platform, caller, purpose, request_id) VALUES (?,?,?,?,?)', [clientId, p, o.caller.slice(0, 40), o.purpose.slice(0, 80), o.requestId ?? null]);
  return { access_token: tokens.access_token, account_id: c.account_id, currency: c.currency };
}
