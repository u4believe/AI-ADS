/**
 * The AI breakdown of a library ad: what its hook, offer and angle are, how it is built, and the reusable
 * structure behind it (a pattern, in general terms, never the advertiser's wording). Runs through the gateway
 * as Craft's internal business, so it is logged, costed and capped like every other AI call. For an ad from a connected
 * account the AI is given only the cleaned words, never the client's details (client-details.ts).
 */
import { z } from 'zod';
import type { Db } from '../db.ts';
import type { Gateway } from '../ai/gateway.ts';
import { BUSINESS_TYPES } from '../interview.ts';
import { section } from '../pipeline/prompts.ts';
import { LibraryError } from './ads.ts';
import { cleanAds } from './client-details.ts';
import { learnFromAd } from './learn.ts';
import { mayLearn } from './permission.ts';

export const INTERNAL_CLIENT = 'craft_internal';
export const BREAKDOWN_VERSION = 'ad_breakdown.v2'; // v2: a pattern per stage (hook, offer, angle), learned automatically

const PatternOut = z.object({
  name: z.string().describe('A short name for the reusable structure.'),
  summary: z.string(),
  template: z.string().describe('The structure with [placeholders], in no brand’s wording.'),
  why_it_works: z.string().describe('Why this structure can work — even if this particular ad did not.'),
});

export const Breakdown = z.object({
  hook: z.string().describe('The opening line or first words, as the ad has them.'),
  hook_type: z.enum(['question', 'bold_claim', 'story', 'proof', 'demonstration', 'offer_first']),
  language_style: z.enum(['english', 'pidgin', 'mixed', 'other']),
  offer: z.string().nullable().describe('What the customer gets for what price, if the ad says; null if no offer.'),
  offer_type: z.enum(['discount', 'bundle', 'free_delivery', 'free_gift', 'guarantee', 'payment_plan', 'scarcity', 'price_only', 'none', 'other']),
  angle: z.string().describe('The one idea about why to buy now.'),
  proof: z.string().nullable().describe('What the ad offers as proof, if anything.'),
  call_to_action: z.string(),
  conversion_route: z.enum(['whatsapp', 'instagram_dm', 'website', 'phone_call', 'lead_form', 'walk_in', 'unknown']),
  structure: z.array(z.string()).describe('How the ad is built, step by step, in general terms.'),
  why_it_might_work: z.string(),
  weaknesses: z.string().describe('What could make it fail, including Meta or TikTok policy risks.'),
  business_type_guess: z.enum(BUSINESS_TYPES.map((t) => t.value) as [string, ...string[]]),
  patterns: z.object({
    hook: PatternOut.describe('The structure of the opening.'),
    offer: PatternOut.nullable().describe('The structure of the offer; null when the ad makes none.'),
    angle: PatternOut.describe('The structure of the reason to buy now.'),
  }),
});
export type BreakdownResult = z.infer<typeof Breakdown>;

const SYSTEM = `You study real ads for an advertising platform that writes Meta, TikTok and YouTube ads for small Nigerian businesses.
Break the ad down so a copywriter can learn from it without copying it:
- Quote the hook as it appears. Everything else is your analysis in plain English.
- Judge only from what is given. If the ad text is missing a part (no offer, no proof), say so; never invent prices, results or claims.
- The patterns are the reusable structures behind the ad's hook, offer and angle, written so they fit any business of this kind: placeholders in [brackets], none of the advertiser's own words, brand or product names. Describe them the same way whether the ad looks strong or weak: the platform learns from failures too.
- Note policy risks honestly: health or income claims, before-and-after, personal attributes ("Are you fat?"), misleading urgency.
- Pidgin and mixed English are normal for Nigerian ads; label the language style accurately.`;

/** Breaks down one saved ad and stores the result. Needs the ad's words (typed, or from the library). */
export async function analyzeLibraryAd(db: Db, gateway: Gateway, id: string): Promise<BreakdownResult> {
  await cleanAds(db, id);
  const ad = await db.one<Record<string, any>>(
    `SELECT id, platform, market, advertiser, business_type, format, ad_text, headline, call_to_action, reach,
            to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(COALESCE(stopped_on, last_seen_running), 'YYYY-MM-DD') AS seen_until, notes, permission, source, clean_text, clean_headline, words_checked
     FROM library_ads WHERE id = ?`, [id]);
  if (!ad) throw new LibraryError('No such ad.');
  if (!mayLearn(ad.permission)) throw new LibraryError(ad.permission === 'refused' ? 'Permission to learn from this ad was refused.' : 'Nobody has said yet whether Craft may learn from this ad. Record the permission first.');
  if (!ad.ad_text && !ad.headline) throw new LibraryError('This ad has no words saved yet. Add the ad text (or what is said in the video) first.');
  const connected = ad.source === 'meta_account';
  if (connected && !ad.words_checked) throw new LibraryError('Nobody has checked this ad for client details yet. Do that in Back office → Craft AI first.');
  if (connected) Object.assign(ad, { ad_text: ad.clean_text, headline: ad.clean_headline, advertiser: null, notes: null });
  const facts = Object.fromEntries(Object.entries({
    platform: ad.platform, market: ad.market, advertiser: ad.advertiser, business_type: ad.business_type, format: ad.format,
    running: ad.started_on ? `from ${ad.started_on}${ad.seen_until ? ` to at least ${ad.seen_until}` : ''}` : null, reach: ad.reach, notes: ad.notes,
  }).filter(([, v]) => v));
  const out = await gateway.generate({
    clientId: INTERNAL_CLIENT, task: 'ad_breakdown', promptVersion: BREAKDOWN_VERSION, system: SYSTEM,
    user: [section('ABOUT THE AD', facts), section('AD TEXT', [ad.headline && `Headline: ${ad.headline}`, ad.ad_text, ad.call_to_action && `Button: ${ad.call_to_action}`].filter(Boolean).join('\n'))].join('\n\n'),
    schema: Breakdown, maxTokens: 6000,
  });
  await db.run(
    `UPDATE library_ads SET analysis = ?::jsonb, analysis_version = ?, business_type = COALESCE(business_type, ?), updated_at = now() WHERE id = ?`,
    [out, BREAKDOWN_VERSION, out.business_type_guess === 'other' ? null : out.business_type_guess, id]);
  // Every breakdown goes straight into the pattern memory, whatever the ad's outcome.
  await learnFromAd(db, id);
  return out;
}

/** Breaks down every saved ad Craft may learn from that has words and no breakdown yet, oldest first. */
export async function analyzePending(db: Db, gateway: Gateway, limit = 20): Promise<{ done: number; failed: { id: string; error: string }[] }> {
  await cleanAds(db);
  const rows = await db.all<{ id: string }>(
    `SELECT id FROM library_ads WHERE analysis IS NULL AND permission IN ('patterns', 'training') AND (ad_text IS NOT NULL OR headline IS NOT NULL)
       AND (source <> 'meta_account' OR words_checked)
     ORDER BY (market = 'NG') DESC, created_at LIMIT ?::int`, [limit]);
  const failed: { id: string; error: string }[] = [];
  let done = 0;
  for (const r of rows) {
    try {
      await analyzeLibraryAd(db, gateway, r.id);
      done++;
    } catch (err) {
      failed.push({ id: r.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { done, failed };
}
