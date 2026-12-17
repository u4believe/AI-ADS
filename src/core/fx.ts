/**
 * The dollar–naira rate, live, with a safety margin.
 *
 * Sources, in order:
 *   1. Open Exchange Rates (https://docs.openexchangerates.org/reference/latest-json), with OPEN_EXCHANGE_RATES_APP_ID.
 *      Its free plan updates hourly and allows 1,000 requests a month; fetching at most hourly uses up to ~744.
 *   2. ExchangeRate-API's open feed (https://www.exchangerate-api.com/docs/free) — no key, updated once a day — when
 *      there is no App ID, or Open Exchange Rates is down or refuses.
 * A fetched rate is stored and reused for an hour; after that the next use fetches again. If the feed is down, the
 * last stored rate is used for up to 7 days, then CRAFT_USD_NGN_RATE as a last resort — and the answer says which.
 *
 * The margin (CRAFT_FX_MARGIN_PCT, default 10%) makes the dollar dearer: dollar-priced ad costs come out higher in
 * naira and forecasts more cautious, never rosier than the market.
 */
import type { Q } from './db.ts';

export const OXR_URL = 'https://openexchangerates.org/api/latest.json';
export const FX_SOURCE_URL = 'https://open.er-api.com/v6/latest/USD';
const FRESH_HOURS = 1;
const USABLE_DAYS = 7;
/** Outside this band a "rate" is a broken feed, not the naira. */
const PLAUSIBLE = { low: 100, high: 100_000 };

export const marginPct = () => {
  const v = Number(process.env.CRAFT_FX_MARGIN_PCT ?? 10);
  return Number.isFinite(v) && v >= 0 && v <= 50 ? v : 10;
};
const fallbackRate = () => {
  const v = Number(process.env.CRAFT_USD_NGN_RATE ?? 1530);
  return Number.isFinite(v) && v > 0 ? v : 1530;
};

export interface UsdNgn {
  /** The rate to calculate with: market rate plus the margin. */
  rate: number;
  /** The market rate it came from. */
  market: number;
  marginPct: number;
  source: 'live' | 'stored' | 'fallback';
  /** When the source published the market rate (null for the fixed fallback). */
  asOf: string | null;
  note: string;
}

const plausible = (rate: number) => Number.isFinite(rate) && rate >= PLAUSIBLE.low && rate <= PLAUSIBLE.high;

/** Open Exchange Rates. The App ID goes in the request only: it is never logged or stored. */
export async function fetchOxr(appId: string, fetchImpl: typeof fetch = fetch): Promise<{ rate: number; publishedAt: string | null; source: string }> {
  const res = await fetchImpl(`${OXR_URL}?app_id=${encodeURIComponent(appId)}&symbols=NGN`, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
  const body = (await res.json().catch(() => ({}))) as { error?: boolean; status?: number; message?: string; timestamp?: number; base?: string; rates?: Record<string, number> };
  if (!res.ok || body.error) throw new Error(`Open Exchange Rates refused: ${body.message ?? `HTTP ${res.status}`}`);
  const rate = Number(body.rates?.NGN);
  if (body.base !== 'USD' || !plausible(rate)) throw new Error(`Open Exchange Rates gave no usable naira rate (base ${body.base ?? 'missing'}, NGN=${body.rates?.NGN ?? 'missing'})`);
  return { rate, publishedAt: body.timestamp ? new Date(body.timestamp * 1000).toISOString() : null, source: OXR_URL };
}

/** ExchangeRate-API's open feed: no key, updated once a day. */
export async function fetchUsdNgn(fetchImpl: typeof fetch = fetch): Promise<{ rate: number; publishedAt: string | null; source: string }> {
  const res = await fetchImpl(FX_SOURCE_URL, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Rate feed answered HTTP ${res.status}`);
  const body = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_unix?: number };
  const rate = Number(body.rates?.NGN);
  if (body.result !== 'success' || !plausible(rate)) {
    throw new Error(`Rate feed gave no usable naira rate (${body.result ?? 'no result'}, NGN=${body.rates?.NGN ?? 'missing'})`);
  }
  return { rate, publishedAt: body.time_last_update_unix ? new Date(body.time_last_update_unix * 1000).toISOString() : null, source: FX_SOURCE_URL };
}

/** Open Exchange Rates first when an App ID is set, the open feed if not or if it fails. */
async function fetchLive(fetchImpl: typeof fetch) {
  const appId = process.env.OPEN_EXCHANGE_RATES_APP_ID?.trim();
  if (appId) {
    try {
      return await fetchOxr(appId, fetchImpl);
    } catch (err) {
      console.error(`Exchange rate: ${err instanceof Error ? err.message : err}; trying the daily open feed.`);
    }
  }
  return fetchUsdNgn(fetchImpl);
}

const withMargin = (market: number) => Math.round(market * (1 + marginPct() / 100) * 100) / 100;
const fmt = (n: number) => `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

async function latest(q: Q) {
  return q.one<{ rate: string; published_at: string | null; age_hours: number }>(
    `SELECT rate::text, published_at::text, EXTRACT(EPOCH FROM now() - fetched_at) / 3600 AS age_hours
       FROM fx_rates WHERE base = 'USD' AND quote = 'NGN' ORDER BY fetched_at DESC LIMIT 1`);
}

/**
 * The rate to use now. Fetches from the feed only when the stored rate is over an hour old; call it before a
 * transaction opens (a tool's prefetch), since it may wait up to 5 seconds on the network.
 */
export async function usdNgn(q: Q, fetchImpl?: typeof fetch): Promise<UsdNgn> {
  const stored = await latest(q);
  // CRAFT_FX_LIVE=off: never fetch (tests, offline machines); stored rates and the fixed rate still apply.
  const fetcher = fetchImpl ?? (process.env.CRAFT_FX_LIVE === 'off' ? undefined : fetch);
  const m = marginPct();
  if (stored && Number(stored.age_hours) < FRESH_HOURS) {
    const market = Number(stored.rate);
    return { rate: withMargin(market), market, marginPct: m, source: 'live', asOf: stored.published_at, note: `Live rate ${fmt(market)} + ${m}% safety margin.` };
  }
  try {
    if (!fetcher) throw new Error('live rate fetching is switched off (CRAFT_FX_LIVE=off)');
    const live = await fetchLive(fetcher);
    await q.run("INSERT INTO fx_rates (base, quote, rate, source, published_at) VALUES ('USD', 'NGN', ?, ?, ?)", [live.rate, live.source, live.publishedAt]);
    return { rate: withMargin(live.rate), market: live.rate, marginPct: m, source: 'live', asOf: live.publishedAt, note: `Live rate ${fmt(live.rate)} + ${m}% safety margin.` };
  } catch (err) {
    console.error(`Exchange rate: ${err instanceof Error ? err.message : err}`);
    if (stored && Number(stored.age_hours) < USABLE_DAYS * 24) {
      const market = Number(stored.rate);
      return { rate: withMargin(market), market, marginPct: m, source: 'stored', asOf: stored.published_at,
        note: `The rate feed is unavailable; using the last rate fetched, ${fmt(market)}, + ${m}% safety margin.` };
    }
    const market = fallbackRate();
    return { rate: withMargin(market), market, marginPct: m, source: 'fallback', asOf: null,
      note: `No live rate available; using the fixed rate in settings (CRAFT_USD_NGN_RATE), ${fmt(market)}, + ${m}% safety margin. Check it is current.` };
  }
}
