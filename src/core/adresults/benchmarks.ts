/**
 * What imported results say: one summary per campaign, then benchmarks per business type and kind of result
 * (cost per order, per lead…). Computed fresh from the imported rows each time, so every new export updates them.
 */
import type { Q } from '../db.ts';
import { CONVERSION_KINDS, KIND_LABEL, kindFromObjective, kindOf, matchMapping, type Mapping, type ResultKind } from './import.ts';

/** A campaign must have spent at least this (in naira) to count as a real test. */
export const MIN_TEST_SPEND_NGN = 5000;
/** Benchmarks are shown only when this many campaigns produced the result. */
export const MIN_CAMPAIGNS_FOR_BENCHMARK = 3;

export interface CampaignSummary {
  /** Permission to learn from this account was refused. */
  refused: boolean;
  account: string;
  campaign: string;
  level: string;
  objective: string | null;
  businessType: string | null;
  clientCode: string | null;
  mapped: boolean;
  kind: ResultKind;
  indicator: string | null;
  /** The indicator is a custom conversion nobody has named yet. */
  unnamedConversion: boolean;
  first: string;
  last: string;
  activeDays: number;
  spendNgn: number;
  impressions: number;
  linkClicks: number;
  results: number;
  purchases: number;
  purchaseValueNgn: number | null;
  costPerResultNgn: number | null;
  linkCtrPercent: number;
  cpmNgn: number;
  clickToResultPercent: number | null;
  /** 3-second video plays per impression; null for image ads. */
  hookRatePercent: number | null;
  /** ThruPlays per 3-second play. */
  holdRatePercent: number | null;
  /** Cost per result in the second half of its days against the first half: above 1 means it got more expensive. */
  fatigue: number | null;
  /** Profit after ad spend, when the key sheet gives price and cost: orders × (price − cost) − spend. */
  profitNgn: number | null;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};

/** Every imported campaign, summarised. When an account has the same campaign at several levels, the campaign level is used. */
export async function campaignSummaries(q: Q, opts: { account?: string } = {}): Promise<CampaignSummary[]> {
  const rows = await q.all<{
    account: string; campaign_name: string; level: string; objective: string | null; period_start: string; spend_minor: number; impressions: number; link_clicks: number;
    results: number; result_indicator: string | null; purchases: number | null; purchase_value_minor: number | null; video_3s: number | null; thruplays: number | null;
  }>(`SELECT account, campaign_name, level, objective, to_char(period_start, 'YYYY-MM-DD') AS period_start, spend_minor, impressions, link_clicks,
            results::float AS results, result_indicator, purchases::float AS purchases, purchase_value_minor, video_3s::float AS video_3s, thruplays::float AS thruplays
     FROM ad_results WHERE (?::text IS NULL OR account = ?) ORDER BY account, campaign_name, period_start`, [opts.account ?? null, opts.account ?? null]);
  const maps = await q.all<Mapping & { account: string }>('SELECT * FROM ad_campaign_map');
  const names = await q.all<{ account: string; indicator: string; kind: ResultKind }>('SELECT account, indicator, kind FROM ad_conversion_names');
  // An account whose owner refused: its campaigns are still listed in the back office, but count towards nothing.
  const refused = new Set((await q.all<{ account_label: string }>("SELECT account_label FROM meta_ad_accounts WHERE permission = 'refused'")).map((a) => a.account_label));
  const named = new Map(names.map((n) => [`${n.account}\u0000${n.indicator}`, n.kind]));

  // Group by account + campaign, keeping the most summarised level available.
  const rank: Record<string, number> = { campaign: 0, adset: 1, ad: 2 };
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.account}\u0000${r.campaign_name}`;
    const g = groups.get(k);
    if (!g || rank[r.level] < rank[g[0].level]) groups.set(k, [r]);
    else if (r.level === g[0].level) g.push(r);
  }

  const out: CampaignSummary[] = [];
  for (const g of groups.values()) {
    const { account, campaign_name: campaign, level } = g[0];
    const sum = (f: (r: (typeof g)[number]) => number | null) => g.reduce((n, r) => n + (f(r) ?? 0), 0);
    const spend = sum((r) => r.spend_minor) / 100;
    const impressions = sum((r) => r.impressions);
    const clicks = sum((r) => r.link_clicks);
    const results = sum((r) => r.results);
    const byIndicator = new Map<string, number>();
    for (const r of g) if (r.result_indicator && r.results > 0) byIndicator.set(r.result_indicator, (byIndicator.get(r.result_indicator) ?? 0) + r.results);
    const indicator = [...byIndicator.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const objective = g.find((r) => r.objective)?.objective ?? null;
    let kind: ResultKind = indicator ? kindOf(indicator) : kindFromObjective(objective);
    const unnamed = kind === 'custom' && indicator !== null && !named.has(`${account}\u0000${indicator}`);
    if (kind === 'custom' && indicator && named.has(`${account}\u0000${indicator}`)) kind = named.get(`${account}\u0000${indicator}`)! as ResultKind;
    const map = matchMapping(campaign, maps.filter((m) => m.account === account));
    const v3s = sum((r) => r.video_3s);
    const thru = sum((r) => r.thruplays);
    const days = [...new Set(g.map((r) => r.period_start))].sort();
    const half = Math.floor(days.length / 2);
    const cprOf = (part: typeof g) => {
      const res = part.reduce((n, r) => n + r.results, 0);
      return res ? part.reduce((n, r) => n + r.spend_minor, 0) / 100 / res : null;
    };
    const first = cprOf(g.filter((r) => days.indexOf(r.period_start) < half));
    const second = cprOf(g.filter((r) => days.indexOf(r.period_start) >= half));
    const purchases = sum((r) => r.purchases) || (kind === 'purchase' ? results : 0);
    const value = g.some((r) => r.purchase_value_minor !== null) ? sum((r) => r.purchase_value_minor) / 100 : null;
    const margin = map?.product_price_ngn && map.product_cost_ngn !== null ? map.product_price_ngn - (map.product_cost_ngn ?? 0) : null;
    out.push({
      account, campaign, level, objective, refused: refused.has(account),
      businessType: map?.business_type ?? null, clientCode: map?.client_code ?? null, mapped: Boolean(map),
      kind, indicator, unnamedConversion: unnamed,
      first: days[0], last: days.at(-1)!, activeDays: days.length,
      spendNgn: spend, impressions, linkClicks: clicks, results, purchases, purchaseValueNgn: value,
      costPerResultNgn: results ? spend / results : null,
      linkCtrPercent: impressions ? (clicks / impressions) * 100 : 0,
      cpmNgn: impressions ? (spend / impressions) * 1000 : 0,
      clickToResultPercent: clicks ? (results / clicks) * 100 : null,
      hookRatePercent: v3s && impressions ? (v3s / impressions) * 100 : null,
      holdRatePercent: v3s ? (thru / v3s) * 100 : null,
      fatigue: days.length >= 8 && first && second ? second / first : null,
      profitNgn: margin !== null && kind === 'purchase' ? purchases * margin - spend : null,
    });
  }
  return out.sort((a, b) => b.spendNgn - a.spendNgn);
}

export interface Benchmark {
  businessType: string;
  kind: ResultKind;
  kindLabel: string;
  /** Campaigns that spent enough to count as a test. */
  campaignsTested: number;
  /** Of those, the ones that produced at least one result. */
  campaignsWithResults: number;
  costPerResult: { low: number; median: number; high: number } | null;
  clickToResultPercent: number | null;
  linkCtrPercent: number | null;
  cpmNgn: number | null;
  hookRatePercent: number | null;
  /** How many more expensive results got in the second half of long-running winners (median ratio). */
  fatigue: number | null;
  spendNgn: number;
  results: number;
  from: string;
  to: string;
  accounts: number;
  /** Enough campaigns to quote it to an owner. */
  reliable: boolean;
}

/** Benchmarks per business type and kind of result, from every imported campaign that has a business type. */
export function benchmarksFrom(summaries: CampaignSummary[]): Benchmark[] {
  const groups = new Map<string, CampaignSummary[]>();
  for (const c of summaries) {
    if (c.refused || !c.businessType || !CONVERSION_KINDS.includes(c.kind) || c.unnamedConversion || c.spendNgn < MIN_TEST_SPEND_NGN) continue;
    const k = `${c.businessType}\u0000${c.kind}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const out: Benchmark[] = [];
  for (const cs of groups.values()) {
    const winners = cs.filter((c) => c.results > 0);
    const cprs = winners.map((c) => c.costPerResultNgn!);
    const med = (f: (c: CampaignSummary) => number | null, from = winners) => median(from.map(f).filter((x): x is number => x !== null));
    out.push({
      businessType: cs[0].businessType!, kind: cs[0].kind, kindLabel: KIND_LABEL[cs[0].kind],
      campaignsTested: cs.length, campaignsWithResults: winners.length,
      costPerResult: cprs.length ? { low: quantile(cprs, 0.25)!, median: median(cprs)!, high: quantile(cprs, 0.75)! } : null,
      clickToResultPercent: med((c) => c.clickToResultPercent), linkCtrPercent: med((c) => c.linkCtrPercent, cs), cpmNgn: med((c) => c.cpmNgn, cs),
      hookRatePercent: med((c) => c.hookRatePercent), fatigue: med((c) => c.fatigue),
      spendNgn: cs.reduce((n, c) => n + c.spendNgn, 0), results: winners.reduce((n, c) => n + c.results, 0),
      from: cs.map((c) => c.first).sort()[0], to: cs.map((c) => c.last).sort().at(-1)!,
      accounts: new Set(cs.map((c) => c.account)).size,
      reliable: winners.length >= MIN_CAMPAIGNS_FOR_BENCHMARK,
    });
  }
  return out.sort((a, b) => a.businessType.localeCompare(b.businessType) || b.campaignsWithResults - a.campaignsWithResults);
}

export async function benchmarks(q: Q): Promise<Benchmark[]> {
  return benchmarksFrom(await campaignSummaries(q));
}

/** The kind of result an owner's ads should aim for, from where their customers buy. */
export function kindForConvertsWhere(convertsWhere: string | undefined): ResultKind[] {
  // Several places ("whatsapp,website"): each place's kinds in turn, the main (first) place first.
  const places = String(convertsWhere ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  if (places.length > 1) return [...new Set(places.flatMap((p) => kindForOne(p)))];
  return kindForOne(places[0]);
}

function kindForOne(convertsWhere: string | undefined): ResultKind[] {
  switch (convertsWhere) {
    case 'lead_form': return ['lead', 'booking'];
    case 'whatsapp': case 'instagram_dm': case 'facebook_messenger': case 'tiktok': return ['message', 'purchase', 'lead'];
    case 'phone_call': return ['lead', 'booking', 'message'];
    case 'website': return ['purchase', 'checkout'];
    default: return ['purchase', 'lead', 'message'];
  }
}

/** The benchmark to show an owner: their business type, the kind of result closest to how they sell, reliable only. */
export async function benchmarkForBusiness(q: Q, businessType: string | undefined, convertsWhere: string | undefined): Promise<Benchmark | null> {
  if (!businessType) return null;
  const mine = (await benchmarks(q)).filter((b) => b.businessType === businessType && b.reliable && b.costPerResult);
  for (const kind of kindForConvertsWhere(convertsWhere)) {
    const b = mine.find((x) => x.kind === kind);
    if (b) return b;
  }
  return mine.sort((a, b) => b.campaignsWithResults - a.campaignsWithResults)[0] ?? null;
}
