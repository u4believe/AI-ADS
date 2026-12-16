/**
 * Importers for the official ad libraries. All three cover ads shown in Europe (and political ads), not Nigerian
 * commercial ads: they are reference material for how ads are built and run. Nigerian ads are saved by hand.
 *
 * - Meta Ad Library API (needs a Meta developer app with identity confirmation and an access token).
 *   https://developers.facebook.com/docs/graph-api/reference/ads_archive/
 * - TikTok Commercial Content API (needs an approved research client: client key and secret).
 *   https://developers.tiktok.com/docs/en/commercial-content-api-query-ads
 * - Google Ads Transparency Center public dataset in BigQuery (needs a Google Cloud project; free up to 1 TB scanned a month).
 *   https://storage.googleapis.com/ads-transparency-center/api-data/README.txt
 */
import { createSign } from 'node:crypto';
import type { Db } from '../db.ts';
import { LibraryError, saveLibraryAd, type Platform } from './ads.ts';

const today = () => new Date().toISOString().slice(0, 10);
const ymd = (s: string | null | undefined) => (s ? (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s.slice(0, 10)) : null);

export interface ImportReport { source: string; saved: number; updated: number; skipped: number; note?: string }

// ---- Meta Ad Library API ---------------------------------------------------------------------------------------

const META_FIELDS = ['id', 'ad_creation_time', 'ad_creative_bodies', 'ad_creative_link_titles', 'ad_creative_link_captions', 'ad_creative_link_descriptions',
  'ad_delivery_start_time', 'ad_delivery_stop_time', 'page_id', 'page_name', 'publisher_platforms', 'languages', 'eu_total_reach'];

/**
 * Searches the Meta Ad Library and saves what it finds. Commercial ads come back only where they reached the EU;
 * search for Nigerian businesses that also advertise there (e.g. "Lagos", "Lekki", "naira", "Nigerian").
 */
export async function importMetaAds(db: Db, opts: { token: string; terms: string[]; countries: string[]; limit?: number; version?: string; fetchImpl?: typeof fetch }): Promise<ImportReport> {
  if (!opts.token) throw new LibraryError('Set META_AD_LIBRARY_TOKEN: a Meta access token from an app with Ad Library API access (identity confirmed).');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const version = opts.version ?? process.env.META_GRAPH_VERSION ?? 'v27.0';
  const limit = opts.limit ?? 200;
  const report: ImportReport = { source: 'meta_api', saved: 0, updated: 0, skipped: 0 };
  for (const term of opts.terms) {
    const params = new URLSearchParams({
      search_terms: term.slice(0, 100), ad_reached_countries: JSON.stringify(opts.countries), ad_type: 'ALL', ad_active_status: 'ALL',
      fields: META_FIELDS.join(','), limit: '100', access_token: opts.token,
    });
    let next: string | null = `https://graph.facebook.com/${version}/ads_archive?${params}`;
    let got = 0;
    while (next && got < limit) {
      const res = await fetchImpl(next);
      const body = await res.json().catch(() => ({})) as any;
      if (!res.ok || body.error) {
        const e = body.error ?? {};
        // Never echo the request URL: it carries the token.
        if (e.code === 613 || res.status === 429) { report.note = 'Meta rate limit reached; run again later to continue.'; return report; }
        throw new LibraryError(`Meta Ad Library: ${e.message ?? `HTTP ${res.status}`}${e.code === 190 ? ' (the access token is invalid or expired)' : ''}`);
      }
      for (const ad of body.data ?? []) {
        if (got >= limit) break;
        got++;
        const platforms: string[] = ad.publisher_platforms ?? [];
        const platform: Platform = platforms.length === 1 && (platforms[0] === 'facebook' || platforms[0] === 'instagram') ? platforms[0] : 'meta';
        const stop = ymd(ad.ad_delivery_stop_time);
        const r = await saveLibraryAd(db, {
          source: 'meta_api', platform, externalId: String(ad.id),
          url: `https://www.facebook.com/ads/library/?id=${encodeURIComponent(ad.id)}`, // the public page, never the token-bearing snapshot link
          market: opts.countries.join(','), advertiser: ad.page_name ?? null,
          adText: (ad.ad_creative_bodies ?? []).join('\n\n') || null, headline: ad.ad_creative_link_titles?.[0] ?? null,
          callToAction: ad.ad_creative_link_captions?.[0] ?? null, startedOn: ymd(ad.ad_delivery_start_time),
          lastSeenRunning: stop ? null : today(), stoppedOn: stop, reach: ad.eu_total_reach ? `${ad.eu_total_reach} reached in the EU` : null,
          raw: { search_term: term, page_id: ad.page_id, languages: ad.languages, publisher_platforms: platforms, descriptions: ad.ad_creative_link_descriptions },
        });
        if (r.created) report.saved++; else report.updated++;
      }
      next = body.paging?.next ?? null;
    }
  }
  return report;
}

// ---- TikTok Commercial Content API -----------------------------------------------------------------------------

/** A client access token: client credentials, valid two hours. */
async function tiktokToken(clientKey: string, clientSecret: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, grant_type: 'client_credentials' }),
  });
  const body = await res.json().catch(() => ({})) as any;
  if (!res.ok || !body.access_token) throw new LibraryError(`TikTok token: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
  return body.access_token;
}

const TIKTOK_FIELDS = 'ad.id,ad.first_shown_date,ad.last_shown_date,ad.status,ad.videos,ad.image_urls,ad.reach,advertiser.business_id,advertiser.business_name';

/** Searches TikTok's Commercial Content Library (European markets) and saves the ads: videos, run dates and reach. */
export async function importTikTokAds(db: Db, opts: { clientKey: string; clientSecret: string; terms: string[]; countries: string[]; since: string; limit?: number; fetchImpl?: typeof fetch }): Promise<ImportReport> {
  if (!opts.clientKey || !opts.clientSecret) throw new LibraryError('Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET from an approved Commercial Content API research client.');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const token = await tiktokToken(opts.clientKey, opts.clientSecret, fetchImpl);
  const limit = opts.limit ?? 100;
  const report: ImportReport = { source: 'tiktok_api', saved: 0, updated: 0, skipped: 0 };
  const min = opts.since.replace(/-/g, '');
  const max = today().replace(/-/g, '');
  for (const term of opts.terms) {
    let searchId: string | undefined;
    let got = 0;
    for (;;) {
      const res = await fetchImpl(`https://open.tiktokapis.com/v2/research/adlib/ad/query/?fields=${TIKTOK_FIELDS}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filters: { ad_published_date_range: { min, max }, country_code_list: opts.countries },
          search_term: term.slice(0, 50), search_type: 'fuzzy_phrase', max_count: 10, ...(searchId ? { search_id: searchId } : {}),
        }),
      });
      const body = await res.json().catch(() => ({})) as any;
      if (!res.ok || (body.error && body.error.code && body.error.code !== 'ok')) {
        if (res.status === 429) { report.note = 'TikTok rate limit reached; run again later.'; return report; }
        throw new LibraryError(`TikTok Commercial Content API: ${body.error?.message ?? `HTTP ${res.status}`}`);
      }
      for (const item of body.data?.ads ?? []) {
        if (got >= limit) break;
        got++;
        const ad = item.ad ?? {};
        const videos: string[] = (ad.videos ?? []).map((v: any) => v.url).filter(Boolean);
        const images: string[] = ad.image_urls ?? [];
        const active = String(ad.status ?? '').toLowerCase() === 'active';
        const r = await saveLibraryAd(db, {
          source: 'tiktok_api', platform: 'tiktok', externalId: String(ad.id),
          url: `https://library.tiktok.com/ads/detail/?ad_id=${encodeURIComponent(ad.id)}`, market: opts.countries.join(','),
          advertiser: item.advertiser?.business_name ?? null, format: videos.length ? 'video' : images.length ? 'image' : 'text',
          startedOn: ymd(ad.first_shown_date), lastSeenRunning: active ? ymd(ad.last_shown_date) : null, stoppedOn: active ? null : ymd(ad.last_shown_date),
          reach: ad.reach?.unique_users_seen ?? ad.reach?.unique_user_seen ?? null, media: [...videos, ...images],
          raw: { search_term: term, business_id: item.advertiser?.business_id ?? item.advertiser?.buisness_id ?? null },
        });
        if (r.created) report.saved++; else report.updated++;
      }
      const more = body.data?.has_more === true || body.data?.has_more === 'true';
      if (!more || got >= limit || !body.data?.search_id) break;
      searchId = body.data.search_id;
    }
  }
  return report;
}

// ---- Google Ads Transparency Center (BigQuery) ---------------------------------------------------------------

const DATASET = '`bigquery-public-data.google_ads_transparency_center`';

interface GoogleCredentials { projectId: string; token: string }

/** A Google access token from a service-account key (signed JWT), or one supplied directly (gcloud auth print-access-token). */
export async function googleCredentials(opts: { serviceAccountJson?: string; accessToken?: string; projectId?: string; fetchImpl?: typeof fetch }): Promise<GoogleCredentials> {
  if (opts.accessToken) {
    if (!opts.projectId) throw new LibraryError('Set GOOGLE_CLOUD_PROJECT to the project BigQuery should bill queries to.');
    return { projectId: opts.projectId, token: opts.accessToken };
  }
  if (!opts.serviceAccountJson) throw new LibraryError('Set GOOGLE_SERVICE_ACCOUNT_JSON (a service-account key with BigQuery Job User), or GOOGLE_BQ_ACCESS_TOKEN with GOOGLE_CLOUD_PROJECT.');
  let key: { client_email: string; private_key: string; project_id?: string; token_uri?: string };
  try { key = JSON.parse(opts.serviceAccountJson); } catch { throw new LibraryError('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON.'); }
  const tokenUri = key.token_uri ?? 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/bigquery', aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
  const res = await (opts.fetchImpl ?? fetch)(tokenUri, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  });
  const body = await res.json().catch(() => ({})) as any;
  if (!res.ok || !body.access_token) throw new LibraryError(`Google sign-in: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
  const projectId = opts.projectId ?? key.project_id;
  if (!projectId) throw new LibraryError('Set GOOGLE_CLOUD_PROJECT: the service-account key names no project.');
  return { projectId, token: body.access_token };
}

/** Runs a BigQuery query, refusing to scan more than maxGb (BigQuery fails the query rather than bill more). */
export async function bigQuery(creds: GoogleCredentials, sql: string, opts: { maxGb: number; params?: { name: string; type: string; value: string }[]; fetchImpl?: typeof fetch }): Promise<Record<string, unknown>[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(creds.projectId)}/queries`;
  const headers = { Authorization: `Bearer ${creds.token}`, 'Content-Type': 'application/json' };
  const res = await fetchImpl(base, {
    method: 'POST', headers,
    body: JSON.stringify({
      query: sql, useLegacySql: false, timeoutMs: 60_000, maximumBytesBilled: String(Math.round(opts.maxGb * 1e9)),
      ...(opts.params?.length ? { parameterMode: 'NAMED', queryParameters: opts.params.map((p) => ({ name: p.name, parameterType: { type: p.type }, parameterValue: { value: p.value } })) } : {}),
    }),
  });
  let body = await res.json().catch(() => ({})) as any;
  if (!res.ok || body.error) {
    const msg = body.error?.message ?? `HTTP ${res.status}`;
    throw new LibraryError(/bytes billed|maximumBytesBilled/i.test(msg) ? `This query would scan more than ${opts.maxGb} GB. Raise --max-gb if you accept the cost.` : `BigQuery: ${msg}`);
  }
  const job = body.jobReference;
  const rows: any[] = [];
  for (;;) {
    if (body.jobComplete === false) await new Promise((r) => setTimeout(r, 2000));
    else rows.push(...(body.rows ?? []));
    if (body.jobComplete !== false && !body.pageToken) break;
    const q = new URLSearchParams({ timeoutMs: '60000', ...(job.location ? { location: job.location } : {}), ...(body.pageToken ? { pageToken: body.pageToken } : {}) });
    const next = await fetchImpl(`${base}/${encodeURIComponent(job.jobId)}?${q}`, { headers });
    const fields = body.schema;
    body = await next.json();
    if (body.error) throw new LibraryError(`BigQuery: ${body.error.message}`);
    body.schema ??= fields;
  }
  const names: string[] = (body.schema?.fields ?? []).map((f: any) => f.name);
  return rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r.f?.[i]?.v ?? null])));
}

/** Ads by advertisers based in Nigeria that ran in Europe: their format, topic, run dates and how often shown. */
export async function importGoogleNigerianAdvertisers(db: Db, creds: GoogleCredentials, opts: { limit: number; maxGb: number; fetchImpl?: typeof fetch }): Promise<ImportReport> {
  const rows = await bigQuery(creds, `
    SELECT advertiser_disclosed_name, advertiser_id, creative_id, creative_page_url, ad_format_type, topic,
      (SELECT MIN(SAFE_CAST(r.first_shown AS DATE)) FROM UNNEST(region_stats) r) AS first_shown,
      (SELECT MAX(SAFE_CAST(r.last_shown AS DATE)) FROM UNNEST(region_stats) r) AS last_shown,
      (SELECT MAX(r.times_shown_lower_bound) FROM UNNEST(region_stats) r) AS shown_low,
      (SELECT MAX(r.times_shown_upper_bound) FROM UNNEST(region_stats) r) AS shown_high,
      (SELECT STRING_AGG(DISTINCT r.region_code ORDER BY r.region_code) FROM UNNEST(region_stats) r) AS regions
    FROM ${DATASET}.creative_stats
    WHERE advertiser_location = 'NG'
    ORDER BY last_shown DESC
    LIMIT @limit`, { maxGb: opts.maxGb, params: [{ name: 'limit', type: 'INT64', value: String(opts.limit) }], fetchImpl: opts.fetchImpl });
  const report: ImportReport = { source: 'google_bq', saved: 0, updated: 0, skipped: 0 };
  for (const r of rows) {
    const format = String(r.ad_format_type ?? '').toLowerCase() || null;
    const shown = r.shown_low || r.shown_high ? `shown ${Number(r.shown_low ?? 0).toLocaleString()}–${Number(r.shown_high ?? 0).toLocaleString()} times in its largest region` : null;
    const res = await saveLibraryAd(db, {
      source: 'google_bq', platform: format === 'video' ? 'youtube' : 'google', externalId: String(r.creative_id), url: String(r.creative_page_url ?? ''),
      market: String(r.regions ?? 'EU'), advertiser: String(r.advertiser_disclosed_name ?? ''), advertiserLocation: 'NG', format, topic: (r.topic as string) ?? null,
      startedOn: (r.first_shown as string) ?? null, lastSeenRunning: (r.last_shown as string) ?? null, reach: shown,
      raw: { advertiser_id: r.advertiser_id },
    });
    if (res.created) report.saved++; else report.updated++;
  }
  return report;
}

/** How ads run, by topic and format: how many there are and how long they keep running. Saved as reference figures. */
export async function importGoogleFormatStats(db: Db, creds: GoogleCredentials, opts: { maxGb: number; fetchImpl?: typeof fetch }): Promise<number> {
  const rows = await bigQuery(creds, `
    WITH ads AS (
      SELECT topic, ad_format_type,
        (SELECT MIN(SAFE_CAST(r.first_shown AS DATE)) FROM UNNEST(region_stats) r) AS first_shown,
        (SELECT MAX(SAFE_CAST(r.last_shown AS DATE)) FROM UNNEST(region_stats) r) AS last_shown
      FROM ${DATASET}.creative_stats WHERE topic IS NOT NULL)
    SELECT topic, ad_format_type, COUNT(*) AS ads,
      APPROX_QUANTILES(DATE_DIFF(last_shown, first_shown, DAY), 100)[OFFSET(50)] AS median_days,
      APPROX_QUANTILES(DATE_DIFF(last_shown, first_shown, DAY), 100)[OFFSET(90)] AS p90_days
    FROM ads WHERE first_shown IS NOT NULL AND last_shown IS NOT NULL
    GROUP BY topic, ad_format_type HAVING ads >= 50
    ORDER BY topic, ads DESC`, { maxGb: opts.maxGb, fetchImpl: opts.fetchImpl });
  const data = rows.map((r) => ({ topic: r.topic, format: r.ad_format_type, ads: Number(r.ads), median_days: Number(r.median_days), p90_days: Number(r.p90_days) }));
  await db.run(`INSERT INTO library_stats (source, name, data) VALUES ('google_bq', 'format_and_run_length_by_topic', ?::jsonb)
                ON CONFLICT (source, name) DO UPDATE SET data = excluded.data, fetched_at = now()`, [data]);
  return data.length;
}

/** Why Google removed ads: the policies broken, most common first. Reference for Craft's policy checks. */
export async function importGoogleRemovalReasons(db: Db, creds: GoogleCredentials, opts: { maxGb: number; fetchImpl?: typeof fetch }): Promise<number> {
  // The disapproval record is read as JSON, so the query works whether Google stores it as one record or a list.
  const rows = await bigQuery(creds, `
    SELECT TO_JSON_STRING(disapproval) AS d, COUNT(*) AS n
    FROM ${DATASET}.removed_creative_stats
    GROUP BY d ORDER BY n DESC LIMIT 500`, { maxGb: opts.maxGb, fetchImpl: opts.fetchImpl });
  const counts = new Map<string, { category: string; reason: string; ads: number }>();
  for (const r of rows) {
    let parsed: any;
    try { parsed = JSON.parse(String(r.d)); } catch { continue; }
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!item) continue;
      const reasons = Array.isArray(item.removal_reason) ? item.removal_reason : [item.removal_reason];
      for (const reason of reasons) {
        const key = `${item.violation_category}\u0000${reason}`;
        const c = counts.get(key) ?? { category: String(item.violation_category ?? 'unknown'), reason: String(reason ?? 'unknown'), ads: 0 };
        c.ads += Number(r.n);
        counts.set(key, c);
      }
    }
  }
  const data = [...counts.values()].sort((a, b) => b.ads - a.ads).slice(0, 100);
  await db.run(`INSERT INTO library_stats (source, name, data) VALUES ('google_bq', 'removal_reasons', ?::jsonb)
                ON CONFLICT (source, name) DO UPDATE SET data = excluded.data, fetched_at = now()`, [data]);
  return data.length;
}
