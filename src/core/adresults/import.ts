/**
 * The importer for Meta Ads Manager exports: the platform's learning loop starts here.
 *
 * - Results: any Ads Manager table exported as CSV or .xlsx, at campaign, ad set or ad level, broken down by day
 *   or not. Columns are recognised by name; the whole row is kept too, so nothing in the export is lost.
 * - The key sheet: campaign name → client code → type of business (the ads creator's "MY CL CAMP" sheet),
 *   optionally with the product's price and cost per sale.
 *
 * Importing the same export again changes nothing; importing a newer one updates the days it covers.
 */
import { createHash } from 'node:crypto';
import type { Db, Q } from '../db.ts';
import { similarity } from '../similarity.ts';
import { readSheet } from './files.ts';

export type Level = 'campaign' | 'adset' | 'ad';
export type ResultKind = 'purchase' | 'lead' | 'message' | 'checkout' | 'booking' | 'profile_visit' | 'engagement' | 'click' | 'custom' | 'other';

/** Kinds that count as a customer, or close to one. Benchmarks use only these. */
export const CONVERSION_KINDS: ResultKind[] = ['purchase', 'lead', 'message', 'checkout', 'booking'];

export const KIND_LABEL: Record<ResultKind, string> = {
  purchase: 'order', lead: 'lead', message: 'chat started', checkout: 'checkout started', booking: 'booking',
  profile_visit: 'profile visit', engagement: 'like or engagement', click: 'click', custom: 'unnamed custom conversion', other: 'other result',
};

/** What a Meta result indicator counts, before any name the ads creator gave a custom conversion. */
export function kindOf(indicator: string | null | undefined): ResultKind {
  const i = (indicator ?? '').toLowerCase();
  if (!i) return 'other';
  if (/custom\.\d+/.test(i)) return 'custom';
  if (/purchase/.test(i)) return 'purchase';
  if (/lead/.test(i)) return 'lead';
  if (/messaging|conversation/.test(i)) return 'message';
  if (/initiate_checkout|checkout/.test(i)) return 'checkout';
  if (/schedule|appointment|booking/.test(i)) return 'booking';
  if (/profile_visit/.test(i)) return 'profile_visit';
  if (/like|engagement|post_reaction|follow/.test(i)) return 'engagement';
  if (/link_click|landing_page_view/.test(i)) return 'click';
  return 'other';
}

/** The kind a campaign was aiming for, from its objective, when it produced no result to read the indicator from. */
export function kindFromObjective(objective: string | null | undefined): ResultKind {
  const o = (objective ?? '').toLowerCase();
  if (o.includes('lead')) return 'lead';
  if (o.includes('sale') || o.includes('conversion')) return 'purchase';
  if (o.includes('message')) return 'message';
  if (o.includes('engagement')) return 'engagement';
  if (o.includes('traffic')) return 'click';
  return 'other';
}

/**
 * The key a campaign is matched by: lower case, punctuation gone, and any "– Copy", "Copy 2" or "Copy N"
 * suffix removed, so a duplicated campaign belongs to the same client as the original.
 */
export function campaignKey(name: string): string {
  let k = name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  for (let prev = ''; prev !== k;) { prev = k; k = k.replace(/\s+copy(\s+(\d+|n))?$/, '').trim(); }
  return k;
}

/** The business types the platform serves, from the labels the ads creator uses ("GADGET", "DIGITALPRODUCT", …). */
export function businessTypeFromLabel(label: string | null | undefined): string | null {
  const l = (label ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (!l) return null;
  if (/gadget|electronic|phone|appliance/.test(l)) return 'gadgets_electronics';
  if (/digital|course|ebook|coach|training|info/.test(l)) return 'digital_products';
  if (/realestate|property|land|housing/.test(l)) return 'real_estate';
  if (/service/.test(l)) return 'services';
  if (/fashion|cloth|wear|shoe|bag/.test(l)) return 'fashion_retail';
  if (/food|drink|cater|restaurant/.test(l)) return 'food_delivery';
  if (/skin|beauty|hair|cosmetic/.test(l)) return 'skincare';
  return 'other';
}

// ---- Results files --------------------------------------------------------------------------------------------

/** Columns worth having that an export may leave out: shown to the ads creator so the next export includes them. */
export const USEFUL_COLUMNS: { name: string; why: string; test: RegExp }[] = [
  { name: 'Ad name', why: 'to know which ad (and so which video or picture) got the results', test: /^ad name$/ },
  { name: 'Ad set name', why: 'to know which audience it was shown to', test: /^ad set name$/ },
  { name: 'Purchases conversion value', why: 'to know how much money the ads brought in, not only how many orders', test: /purchases? conversion value/ },
  { name: 'Landing page views', why: 'to tell a weak ad from a weak website or form', test: /^landing page views$/ },
  { name: 'Adds to cart', why: 'to see where buyers drop off', test: /adds? to cart/ },
];

const HEADER: Record<string, RegExp> = {
  start: /^(reporting starts|day|date)$/,
  end: /^(reporting ends|day|date)$/,
  campaign: /^campaign name$/,
  adset: /^ad set name$/,
  ad: /^ad name$/,
  objective: /^objective$/,
  spend: /^amount spent( \((\w+)\))?$/,
  impressions: /^impressions$/,
  reach: /^reach$/,
  link_clicks: /^link clicks$/,
  results: /^results$/,
  indicator: /^(result indicator|result type)$/,
  purchases: /^(purchases|website purchases)$/,
  purchase_value: /^(purchases conversion value|website purchases conversion value|purchase conversion value)$/,
  leads: /^leads$/,
  messages: /^messaging conversations started$/,
  landing_page_views: /^landing page views$/,
  adds_to_cart: /^(adds to cart|website adds to cart)$/,
  video_3s: /^3-second video plays$/,
  thruplays: /^(thruplays|15-second thruplays)$/,
  video_p25: /^video plays at 25%$/,
  video_p50: /^video plays at 50%$/,
  video_p75: /^video plays at 75%$/,
  video_p95: /^video plays at 95%$/,
  video_p100: /^video plays at 100%$/,
};

export class ImportError extends Error {}

export interface ParsedResults {
  level: Level;
  currency: string;
  rows: ResultRow[];
  rowsRead: number;
  missingColumns: { name: string; why: string }[];
}
export interface ResultRow {
  campaign_name: string; adset_name: string; ad_name: string; period_start: string; period_end: string; objective: string | null;
  spend_minor: number; impressions: number; reach: number; link_clicks: number; results: number; result_indicator: string | null;
  purchases: number | null; purchase_value_minor: number | null; leads: number | null; messages: number | null; landing_page_views: number | null; adds_to_cart: number | null;
  video_3s: number | null; thruplays: number | null; video_p25: number | null; video_p50: number | null; video_p75: number | null; video_p95: number | null; video_p100: number | null;
  raw: Record<string, string>;
}

const num = (v: string | undefined) => {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v.replace(/[,\s₦$]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** Accepts 2026-12-06, 2026/12/06, 06/12/2026 and Excel serial day numbers. */
function isoDate(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000).toISOString().slice(0, 10);
  return null;
}

/** Reads an Ads Manager export into rows. Skips the all-campaigns total row and days with no spend and no impressions. */
export function parseResults(table: string[][]): ParsedResults {
  if (table.length < 2) throw new ImportError('The file has no rows.');
  const header = table[0].map((h) => h.trim().toLowerCase());
  const col: Partial<Record<keyof typeof HEADER, number>> = {};
  for (const [key, re] of Object.entries(HEADER) as [keyof typeof HEADER, RegExp][]) {
    const i = header.findIndex((h) => re.test(h));
    if (i >= 0) col[key] = i;
  }
  if (col.campaign === undefined) throw new ImportError('This does not look like an Ads Manager export: there is no "Campaign name" column.');
  if (col.start === undefined) throw new ImportError('The export has no dates. In Ads Manager, export with "Reporting starts" and "Reporting ends" (or break down by Day).');
  if (col.spend === undefined) throw new ImportError('The export has no "Amount spent" column.');
  const currency = (header[col.spend].match(/\((\w+)\)/)?.[1] ?? 'NGN').toUpperCase();
  const level: Level = col.ad !== undefined ? 'ad' : col.adset !== undefined ? 'adset' : 'campaign';
  const get = (r: string[], k: keyof typeof HEADER) => (col[k] === undefined ? undefined : r[col[k]!]);
  const minor = (v: number | null) => (v === null ? null : Math.round(v * 100));

  const rows: ResultRow[] = [];
  for (const r of table.slice(1)) {
    const campaign = (get(r, 'campaign') ?? '').trim();
    if (!campaign) continue; // the total row
    const start = isoDate(get(r, 'start'));
    const end = isoDate(get(r, 'end')) ?? start;
    if (!start || !end) continue;
    const spend = num(get(r, 'spend')) ?? 0;
    const impressions = num(get(r, 'impressions')) ?? 0;
    if (spend === 0 && impressions === 0) continue; // a day the campaign did not run
    rows.push({
      campaign_name: campaign, adset_name: (get(r, 'adset') ?? '').trim(), ad_name: (get(r, 'ad') ?? '').trim(),
      period_start: start, period_end: end, objective: get(r, 'objective')?.trim() || null,
      spend_minor: Math.round(spend * 100), impressions: Math.round(impressions), reach: Math.round(num(get(r, 'reach')) ?? 0),
      link_clicks: Math.round(num(get(r, 'link_clicks')) ?? 0), results: num(get(r, 'results')) ?? 0, result_indicator: get(r, 'indicator')?.trim() || null,
      purchases: num(get(r, 'purchases')), purchase_value_minor: minor(num(get(r, 'purchase_value'))), leads: num(get(r, 'leads')), messages: num(get(r, 'messages')),
      landing_page_views: num(get(r, 'landing_page_views')), adds_to_cart: num(get(r, 'adds_to_cart')),
      video_3s: num(get(r, 'video_3s')), thruplays: num(get(r, 'thruplays')), video_p25: num(get(r, 'video_p25')), video_p50: num(get(r, 'video_p50')),
      video_p75: num(get(r, 'video_p75')), video_p95: num(get(r, 'video_p95')), video_p100: num(get(r, 'video_p100')),
      raw: Object.fromEntries(table[0].map((h, i) => [h, r[i] ?? '']).filter(([, v]) => v !== '')),
    });
  }
  const missingColumns = USEFUL_COLUMNS.filter((c) => !header.some((h) => c.test.test(h))).map(({ name, why }) => ({ name, why }));
  return { level, currency, rows, rowsRead: table.length - 1, missingColumns };
}

const RESULT_COLUMNS = ['campaign_name', 'adset_name', 'ad_name', 'period_start', 'period_end', 'objective', 'spend_minor', 'impressions', 'reach', 'link_clicks', 'results', 'result_indicator',
  'purchases', 'purchase_value_minor', 'leads', 'messages', 'landing_page_views', 'adds_to_cart', 'video_3s', 'thruplays', 'video_p25', 'video_p50', 'video_p75', 'video_p95', 'video_p100'] as const;

export interface ImportSummary {
  kind: 'results' | 'key';
  importId?: number;
  account: string;
  fileName: string;
  level?: Level;
  rowsRead: number;
  rowsSaved: number;
  campaigns?: number;
  periodStart?: string | null;
  periodEnd?: string | null;
  missingColumns?: { name: string; why: string }[];
  alreadyImported?: boolean;
}

/**
 * Saves result rows (from an export or from the Marketing API), replacing the numbers of any day already saved:
 * Meta's figures settle over a few days, so the newest always wins.
 */
export async function saveResultRows(q: Q, o: { account: string; level: Level; currency: string; importId: number; rows: ResultRow[] }): Promise<void> {
  const cols = ['account', 'level', 'currency', 'import_id', ...RESULT_COLUMNS, 'raw'];
  for (let i = 0; i < o.rows.length; i += 400) {
    const batch = o.rows.slice(i, i + 400);
    const params: unknown[] = [];
    const values = batch.map((r) => {
      params.push(o.account, o.level, o.currency, o.importId, ...RESULT_COLUMNS.map((c) => r[c]), r.raw);
      return `(${cols.map((c) => (c === 'raw' ? '?::jsonb' : '?')).join(',')})`;
    });
    await q.run(
      `INSERT INTO ad_results (${cols.join(',')}) VALUES ${values.join(',')}
       ON CONFLICT (account, level, campaign_name, adset_name, ad_name, period_start, period_end) DO UPDATE SET
       ${[...RESULT_COLUMNS.filter((c) => !['campaign_name', 'adset_name', 'ad_name', 'period_start', 'period_end'].includes(c)), 'currency', 'import_id', 'raw']
         .map((c) => `${c} = excluded.${c}`).join(', ')}, updated_at = now()`,
      params);
  }
}

/** Saves an Ads Manager export. The same file twice is recognised and skipped. */
export async function importResults(db: Db, opts: { account: string; fileName: string; data: Buffer; source: 'upload' | 'drive' | 'cli'; importedBy?: string }): Promise<ImportSummary> {
  const account = opts.account.trim();
  if (!account) throw new ImportError('Say whose ad account this export is from.');
  const sha = createHash('sha256').update(opts.data).digest('hex');
  const parsed = parseResults(readSheet(opts.fileName, opts.data));
  const dates = parsed.rows.flatMap((r) => [r.period_start, r.period_end]).sort();
  const base: ImportSummary = {
    kind: 'results', account, fileName: opts.fileName, level: parsed.level, rowsRead: parsed.rowsRead, rowsSaved: parsed.rows.length,
    campaigns: new Set(parsed.rows.map((r) => r.campaign_name)).size, periodStart: dates[0] ?? null, periodEnd: dates.at(-1) ?? null, missingColumns: parsed.missingColumns,
  };
  const seen = await db.one<{ id: number }>('SELECT id FROM ad_imports WHERE account = ? AND file_sha256 = ?', [account, sha]);
  if (seen) return { ...base, importId: seen.id, alreadyImported: true };

  return db.tx(async (q) => {
    const imp = await q.one<{ id: number }>(
      `INSERT INTO ad_imports (account, source, file_name, level, currency, rows_read, rows_saved, period_start, period_end, file_sha256, missing_columns, imported_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?::jsonb,?) RETURNING id`,
      [account, opts.source, opts.fileName, parsed.level, parsed.currency, parsed.rowsRead, parsed.rows.length, base.periodStart, base.periodEnd, sha,
        JSON.stringify(parsed.missingColumns), opts.importedBy ?? null]);
    await saveResultRows(q, { account, level: parsed.level, currency: parsed.currency, importId: imp!.id, rows: parsed.rows });
    return { ...base, importId: imp!.id };
  });
}

// ---- The key sheet -------------------------------------------------------------------------------------------

/** Whether a table is a key sheet: it has a campaign name column and a type-of-business column. */
export function isKeySheet(table: string[][]): boolean {
  const h = (table[0] ?? []).map((x) => x.trim().toLowerCase());
  return h.some((x) => /campaign/.test(x)) && h.some((x) => /type of business|business type|^type$|category/.test(x));
}

/** Saves the campaign → client → business type key. Rows without a campaign name or a type are skipped. */
export async function importKey(db: Db, opts: { account: string; fileName: string; data?: Buffer; table?: string[][] }): Promise<ImportSummary> {
  const table = opts.table ?? readSheet(opts.fileName, opts.data!);
  if (!isKeySheet(table)) throw new ImportError('A key sheet needs a "campaign name" column and a "type of business" column.');
  const h = table[0].map((x) => x.trim().toLowerCase());
  const at = (re: RegExp) => h.findIndex((x) => re.test(x));
  const cName = at(/campaign/), cType = at(/type of business|business type|^type$|category/), cClient = at(/^(business|client|client code)$/);
  const cPrice = at(/price/), cCost = at(/cost/);
  let saved = 0;
  await db.tx(async (q) => {
    for (const r of table.slice(1)) {
      const label = (r[cName] ?? '').trim();
      const type = businessTypeFromLabel(r[cType]);
      if (!label || !type) continue;
      const price = cPrice >= 0 ? Math.round(Number((r[cPrice] ?? '').replace(/[^\d.]/g, ''))) || null : null;
      const cost = cCost >= 0 ? Math.round(Number((r[cCost] ?? '').replace(/[^\d.]/g, ''))) || null : null;
      await q.run(
        `INSERT INTO ad_campaign_map (account, campaign_key, campaign_label, client_code, business_type, product_price_ngn, product_cost_ngn, source)
         VALUES (?,?,?,?,?,?,?, 'key_sheet')
         ON CONFLICT (account, campaign_key) DO UPDATE SET campaign_label = excluded.campaign_label, client_code = excluded.client_code,
           business_type = excluded.business_type, product_price_ngn = COALESCE(excluded.product_price_ngn, ad_campaign_map.product_price_ngn),
           product_cost_ngn = COALESCE(excluded.product_cost_ngn, ad_campaign_map.product_cost_ngn), source = 'key_sheet', updated_at = now()
         WHERE ad_campaign_map.source <> 'back_office'`,
        [opts.account.trim(), campaignKey(label), label, cClient >= 0 ? (r[cClient] ?? '').trim().toUpperCase().replace(/^CO(\d)/, 'C0$1') || null : null, type, price, cost]);
      saved++;
    }
  });
  return { kind: 'key', account: opts.account.trim(), fileName: opts.fileName, rowsRead: table.length - 1, rowsSaved: saved };
}

/** Sets one campaign's client and business type by hand, from the back office. This wins over the key sheet. */
export async function setCampaignMapping(q: Q, m: { account: string; campaignName: string; businessType: string; clientCode?: string | null; priceNgn?: number | null; costNgn?: number | null }) {
  await q.run(
    `INSERT INTO ad_campaign_map (account, campaign_key, campaign_label, client_code, business_type, product_price_ngn, product_cost_ngn, source)
     VALUES (?,?,?,?,?,?,?, 'back_office')
     ON CONFLICT (account, campaign_key) DO UPDATE SET client_code = excluded.client_code, business_type = excluded.business_type,
       product_price_ngn = excluded.product_price_ngn, product_cost_ngn = excluded.product_cost_ngn, source = 'back_office', updated_at = now()`,
    [m.account, campaignKey(m.campaignName), m.campaignName, m.clientCode || null, m.businessType, m.priceNgn ?? null, m.costNgn ?? null]);
}

/** Names a custom conversion, so its results count as orders, leads or bookings in the benchmarks. */
export async function nameConversion(q: Q, c: { account: string; indicator: string; label: string; kind: string }) {
  await q.run(
    `INSERT INTO ad_conversion_names (account, indicator, label, kind) VALUES (?,?,?,?)
     ON CONFLICT (account, indicator) DO UPDATE SET label = excluded.label, kind = excluded.kind, updated_at = now()`,
    [c.account, c.indicator, c.label, c.kind]);
}

export interface Mapping { campaign_key: string; campaign_label: string; client_code: string | null; business_type: string | null; product_price_ngn: number | null; product_cost_ngn: number | null; source: string }

/** Letters to add, remove or change to turn one name into the other. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** A typo, not a different campaign: one letter off in a name of 6+ letters, two in a name of 12+. */
const isTypo = (a: string, b: string) => {
  const n = Math.min(a.length, b.length);
  const d = editDistance(a, b);
  return (n >= 6 && d <= 1) || (n >= 12 && d <= 2);
};

/**
 * The key-sheet row a campaign belongs to: the same key; else a key that starts the campaign's name
 * ("pch" → "pch sales campaign"); else a typo ("hormoal" ↔ "hormonal"); else a near-identical name.
 */
export function matchMapping(campaignName: string, maps: Mapping[]): Mapping | null {
  const key = campaignKey(campaignName);
  const exact = maps.find((m) => m.campaign_key === key);
  if (exact) return exact;
  const prefix = maps.filter((m) => m.campaign_key.length >= 3 && (key.startsWith(`${m.campaign_key} `))).sort((a, b) => b.campaign_key.length - a.campaign_key.length)[0];
  if (prefix) return prefix;
  const typo = maps.find((m) => isTypo(key, m.campaign_key));
  if (typo) return typo;
  let best: Mapping | null = null;
  let bestScore = 0.8;
  for (const m of maps) {
    const s = similarity(key, m.campaign_key);
    if (s >= bestScore) { best = m; bestScore = s; }
  }
  return best;
}
