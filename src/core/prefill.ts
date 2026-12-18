/**
 * Suggested interview answers from a connected Meta ad account. Read with the same read-only ads_read access as the
 * results: the account's recent ads (words, headline, button, link), who each ad set targeted, and 90 days of spend.
 *
 *   - where customers buy   ← the ads' buttons (WhatsApp, Messenger, Instagram, call, lead form, a website link)
 *   - where the buyers are  ← the ad sets' targeted cities, regions and countries
 *   - monthly ad budget     ← 90 days of spend ÷ 3, in naira accounts only
 *   - where to run ads      ← Meta, since they already do
 *   - business type, what they sell, who buys, price (only when the ads state it) ← the AI, reading the ads' words
 *
 * Nothing is saved as an answer: each suggestion is shown pre-filled, with what it was based on, for the owner to save.
 */
import { z } from 'zod';
import type { Gateway } from './ai/gateway.ts';
import { graph, graphAll } from './connections.ts';
import { open } from './secrets.ts';
import type { Db, Q } from './db.ts';
import { BUSINESS_TYPES, CONVERTS_WHERE } from './interview.ts';
import { creativeWords } from './meta/marketing.ts';
import * as P from './pipeline/prompts.ts';

const INTERNAL_CLIENT = 'craft_internal';

export interface MetaSignals {
  ads: { text: string | null; headline: string | null; cta: string | null; ctaType: string | null; link: string | null; leadForm: boolean }[];
  ages: { min: number; max: number } | null;
  places: string[];
  spend90: number | null;
  currency: string | null;
}

/** Reads what the account's own recent ads show. */
export async function metaSignals(accessToken: string, accountId: string, currency: string | null, fetchImpl: typeof fetch = fetch): Promise<MetaSignals> {
  const ads = await graphAll<any>(fetchImpl, `${accountId}/ads`, {
    access_token: accessToken, limit: '50',
    fields: 'name,creative{body,title,call_to_action_type,object_story_spec,asset_feed_spec},adset{targeting}',
  }, 50);
  const spend = await graph<{ data?: { spend?: string }[] }>(fetchImpl, `${accountId}/insights`, { access_token: accessToken, date_preset: 'last_90d', fields: 'spend' }).catch(() => null);
  const places = new Map<string, number>();
  let ageMin = Infinity, ageMax = 0;
  for (const a of ads) {
    const t = a.adset?.targeting;
    if (t?.age_min) ageMin = Math.min(ageMin, Number(t.age_min));
    if (t?.age_max) ageMax = Math.max(ageMax, Number(t.age_max));
    const geo = t?.geo_locations ?? {};
    for (const p of [...(geo.cities ?? []), ...(geo.regions ?? []), ...(geo.countries ?? []).map((c: string) => ({ name: c === 'NG' ? 'Nigeria' : c }))]) {
      if (p?.name) places.set(p.name, (places.get(p.name) ?? 0) + 1);
    }
  }
  return {
    ads: ads.map((a) => {
      const w = creativeWords(a.creative);
      const story = a.creative?.object_story_spec;
      const cta = story?.link_data?.call_to_action ?? story?.video_data?.call_to_action;
      return { text: w.text, headline: w.headline, cta: w.cta, ctaType: a.creative?.call_to_action_type ?? cta?.type ?? null,
        link: story?.link_data?.link ?? cta?.value?.link ?? null, leadForm: Boolean(cta?.value?.lead_gen_form_id) };
    }),
    ages: Number.isFinite(ageMin) && ageMax ? { min: ageMin, max: ageMax } : null,
    places: [...places.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 6),
    spend90: spend?.data?.[0]?.spend ? Number(spend.data[0].spend) : null,
    currency,
  };
}

/** Where customers buy, from the ads' buttons — only places a clear signal points to. */
export function placesFromButtons(ads: MetaSignals['ads']): string[] {
  const found = new Set<string>();
  for (const a of ads) {
    const t = String(a.ctaType ?? '').toUpperCase();
    const link = a.link ?? '';
    if (a.leadForm) found.add('lead_form');
    else if (t === 'WHATSAPP_MESSAGE' || /wa\.me|whatsapp/i.test(link)) found.add('whatsapp');
    else if (t === 'MESSAGE_PAGE') found.add('facebook_messenger');
    else if (t === 'INSTAGRAM_MESSAGE') found.add('instagram_dm');
    else if (t === 'CALL_NOW') found.add('phone_call');
    else if (/^https?:\/\//i.test(link) && !/facebook\.com|instagram\.com|fb\.me/i.test(link)) found.add('website');
  }
  return CONVERTS_WHERE.map((c) => c.value).filter((v) => found.has(v));
}

const PrefillOut = z.object({
  business_type: z.string().nullable(), what_they_sell: z.string().nullable(), target_customer: z.string().nullable(),
  price_ngn: z.number().nullable(), evidence: z.string(),
});

/** Run by the worker after the owner connects Meta and picks an account. Returns how many suggestions were saved. */
export async function suggestFromMeta(db: Db, gateway: Gateway, clientId: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  const c = await db.one<{ token_box: string; account_id: string | null; currency: string | null }>(
    "SELECT token_box, account_id, currency FROM ad_connections WHERE client_id = ? AND platform = 'meta' AND status = 'connected'", [clientId]);
  if (!c?.account_id) return 0;
  const s = await metaSignals(open<{ access_token: string }>(c.token_box).access_token, c.account_id, c.currency, fetchImpl);
  if (!s.ads.length) return 0;
  const n = s.ads.length;
  const suggestions: { question: string; value: string; evidence: string }[] = [];

  const places = placesFromButtons(s.ads);
  if (places.length) suggestions.push({ question: 'converts_where', value: places.join(','), evidence: `The buttons on your recent Meta ads (${[...new Set(s.ads.map((a) => a.cta).filter(Boolean))].slice(0, 3).join(', ')}).` });
  if (s.places.length) suggestions.push({ question: 'location', value: s.places.join(', '), evidence: 'The places your Meta ads targeted.' });
  if (s.spend90 && s.spend90 > 0 && s.currency === 'NGN') {
    suggestions.push({ question: 'monthly_ad_budget_ngn', value: String(Math.round(s.spend90 / 3 / 1000) * 1000), evidence: `You spent about ₦${Math.round(s.spend90).toLocaleString('en-NG')} on Meta ads in the last 90 days.` });
  }
  suggestions.push({ question: 'ad_platforms', value: 'meta', evidence: 'You already advertise on Facebook and Instagram. Add TikTok or YouTube if you want ads there too.' });

  // The words of the ads: the AI reads them for what is sold, the business type and who it is for (paid by Craft).
  const out = await gateway.generate({
    clientId: INTERNAL_CLIENT, task: 'interview_prefill', promptVersion: P.VERSIONS.interview_prefill, system: P.prefillSystem(),
    user: [P.PREFILL_TASK,
      P.section('BUSINESS TYPES (use one value)', BUSINESS_TYPES.map((t) => t.value)),
      P.section('TARGETING', { ages: s.ages, places: s.places }),
      P.section('ADS', s.ads.slice(0, 20).map((a) => ({ text: a.text?.slice(0, 600) ?? null, headline: a.headline, button: a.cta })))].join('\n\n'),
    schema: PrefillOut, maxTokens: 2000,
  });
  const why = out.evidence.trim().slice(0, 200) || `Your ${n} recent Meta ads.`;
  if (out.business_type && BUSINESS_TYPES.some((t) => t.value === out.business_type)) suggestions.push({ question: 'business_type', value: out.business_type, evidence: why });
  if (out.what_they_sell?.trim()) suggestions.push({ question: 'what_they_sell', value: out.what_they_sell.trim().slice(0, 300), evidence: why });
  if (out.target_customer?.trim()) suggestions.push({ question: 'target_customer', value: out.target_customer.trim().slice(0, 600), evidence: `Who your Meta ads speak to and target${s.ages ? ` (ages ${s.ages.min}–${s.ages.max})` : ''}.` });
  if (out.price_ngn && out.price_ngn > 0) suggestions.push({ question: 'price_ngn', value: String(Math.round(out.price_ngn)), evidence: 'The price your Meta ads state.' });

  await db.tx(async (q) => {
    for (const x of suggestions) {
      await q.run(`INSERT INTO interview_suggestions (client_id, question, value, source, evidence) VALUES (?,?,?, 'meta', ?)
                   ON CONFLICT (client_id, question) DO UPDATE SET value = excluded.value, evidence = excluded.evidence, created_at = now()`,
        [clientId, x.question, x.value, x.evidence]);
    }
  });
  return suggestions.length;
}

/** Queues reading the Meta account for suggestions (once at a time). */
export async function requestMetaSuggestions(db: Db, clientId: string): Promise<void> {
  if (await db.one("SELECT 1 FROM jobs WHERE client_id = ? AND stage = 'interview_prefill' AND status IN ('queued', 'running')", [clientId])) return;
  await db.run("INSERT INTO jobs (client_id, campaign_id, stage, requested_by) VALUES (?, NULL, 'interview_prefill', 'owner')", [clientId]);
}

/** Suggestions for questions the owner has not answered yet. */
export async function suggestionsFor(q: Q, clientId: string): Promise<Map<string, { value: string; evidence: string | null }>> {
  const rows = await q.all<{ question: string; value: string; evidence: string | null }>(
    `SELECT s.question, s.value, s.evidence FROM interview_suggestions s
      WHERE s.client_id = ? AND NOT EXISTS (SELECT 1 FROM interview_answers a WHERE a.client_id = s.client_id AND a.question = s.question)`, [clientId]);
  return new Map(rows.map((r) => [r.question, { value: r.value, evidence: r.evidence }]));
}
