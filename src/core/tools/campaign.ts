import { recordChoice } from '../craftai/choices.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { defineTool, Refusal, type ToolContext } from '../gate.ts';
import { checkSimilarity, NEAR_COPY, similarity, type SimilarityResult } from '../similarity.ts';
import { textToPdf } from '../pdf.ts';
import { profileOf, missingRequired } from './business.ts';
import { adPlatformsFor, marginCheck } from '../interview.ts';
import { checkPolicy } from '../content.ts';
import { learning } from '../services.ts';

const id = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
const CAMPAIGN_ID = z.string().min(1).max(64).describe('The campaign_id returned by start_campaign.');
const slug = (what: string) =>
  z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,40}$/, `${what} must be a short lowercase label like "pidgin" or "question_hook"`);

export const PLATFORMS = ['facebook', 'instagram', 'tiktok', 'youtube'] as const;

/**
 * Each platform's own fields, with the limits from its help pages (checked December 2026):
 *   TikTok (ads.tiktok.com/help, "TikTok Auction In-Feed Ads"): the display name shows at most 20 characters; a
 *     non-Spark caption takes no clickable links, @mentions or hashtags.
 *   YouTube (support.google.com/google-ads/answer/17141078, Demand Gen video ads): at least 3 headlines of up to 40
 *     characters, 3 long headlines and 3 descriptions of up to 90, and a business name of up to 25.
 */
export const TikTokExtras = z.object({
  display_name: z.string().trim().min(1).max(20).describe('The account name shown on the ad: at most 20 characters.'),
  spark_ads: z.string().trim().max(400).describe('Whether to run this as a Spark Ad (boosting a post from the owner\'s own TikTok account) and why, in one or two sentences.'),
});
export const YouTubeExtras = z.object({
  format: z.enum(['skippable_in_stream', 'shorts', 'in_feed']).describe('skippable_in_stream: plays before videos, skip after 5 seconds, 16:9. shorts: vertical 9:16, under 60 seconds. in_feed: a thumbnail and text in search and recommendations.'),
  headlines: z.array(z.string().trim().min(1).max(40)).min(3).max(5),
  long_headlines: z.array(z.string().trim().min(1).max(90)).min(3).max(5),
  descriptions: z.array(z.string().trim().min(1).max(90)).min(3).max(5),
  business_name: z.string().trim().min(1).max(25),
});
export const BEST_HOOKS = 10;
/** Build step 9: each hook is under 12 words. */
export const MAX_HOOK_WORDS = 11;
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

const STAGE_NEXT: Record<string, string> = {
  offers: 'The Strategist proposes three offers with save_offers.',
  offer_approval: 'Waiting for the owner to choose one offer in the app. No agent can do this.',
  angles: 'The Strategist proposes five angles for the approved offer with save_angles.',
  angle_approval: 'Waiting for the owner to choose three angles in the app. No agent can do this.',
  hooks: 'The Copywriter writes hooks for the approved angles with save_hooks.',
  critic: 'The Critic scores every hook with save_critic_scores, discarding the weak ones; the Copywriter then replaces those.',
  selection: 'Waiting for the owner to star the hooks they want from the best ten (record_selection).',
  copy_and_briefs: 'The Copywriter writes ad text and briefs for the starred hooks with save_copy_and_briefs.',
  tracking_plan: 'Save the tracking plan with save_tracking_plan.',
  complete: 'The package is ready: get_campaign_package or export_package_pdf.',
};

interface CampaignRow {
  id: string;
  goal: string | null;
  copy_and_briefs: any;
  tracking_plan: any;
  created_at: Date;
}

interface HookRow {
  id: string;
  angle_id: string;
  pattern_id: string | null;
  text: string;
  language_style: string;
  hook_type: string;
  platform: string;
  critic_score: number | null;
  critic_reason: string | null;
  selected: boolean;
  discarded: boolean;
}

/** Loads a campaign — only if it belongs to the calling client. Every campaign tool starts here. */
async function load(ctx: ToolContext, campaignId: string) {
  const { q, caller } = ctx;
  const row = await q.one('SELECT id, goal, copy_and_briefs, tracking_plan, created_at FROM campaigns WHERE id = ? AND client_id = ?', [campaignId, caller.clientId]) as CampaignRow | undefined;
  if (!row) throw new Refusal(`No campaign "${campaignId}" exists for this business. Use the campaign_id returned by start_campaign.`);

  const items = async (table: 'offers' | 'angles') =>
    (await q.all(`SELECT id, body, approved FROM ${table} WHERE campaign_id = ? AND client_id = ? ORDER BY seq`, [campaignId, caller.clientId]) as { id: string; body: Record<string, unknown>; approved: boolean }[])
      .map((r) => ({ id: r.id, ...r.body, approved: r.approved }));
  const offers = await items('offers');
  const angles = await items('angles');
  const hooks = (await q.all('SELECT id, angle_id, pattern_id, text, language_style, hook_type, platform, critic_score, critic_reason, selected, discarded ' +
    'FROM hooks WHERE campaign_id = ? AND client_id = ? ORDER BY seq', [campaignId, caller.clientId]) as unknown as HookRow[]);

  const live = hooks.filter((h) => !h.discarded);
  // The owner sees the best ten live hooks, highest Critic score first.
  const bestTen = live.filter((h) => h.critic_score !== null).sort((a, b) => b.critic_score! - a.critic_score!).slice(0, BEST_HOOKS).map((h) => h.id);
  const copy = row.copy_and_briefs;
  const tracking = row.tracking_plan;

  let stage: keyof typeof STAGE_NEXT;
  if (!offers.length) stage = 'offers';
  else if (!offers.some((o) => o.approved)) stage = 'offer_approval';
  else if (!angles.length) stage = 'angles';
  else if (!angles.some((a) => a.approved)) stage = 'angle_approval';
  else if (!live.length) stage = 'hooks';
  else if (live.some((h) => h.critic_score === null)) stage = 'critic';
  else if (!live.some((h) => h.selected)) stage = 'selection';
  else if (!copy) stage = 'copy_and_briefs';
  else if (!tracking) stage = 'tracking_plan';
  else stage = 'complete';

  return { campaign_id: row.id, goal: row.goal, created_at: row.created_at, stage, next_step: STAGE_NEXT[stage], offers, angles, hooks, best_hook_ids: bestTen, copy_and_briefs: copy, tracking_plan: tracking };
}

/** The finished package. Shared by the tool, the resource and the PDF. */
export async function assemblePackage(ctx: ToolContext, campaignId: string) {
  const c = await load(ctx, campaignId);
  if (c.stage !== 'complete') {
    throw new Refusal(`The package is not ready. The campaign is at the "${c.stage}" stage. Next: ${c.next_step}`);
  }
  return {
    campaign_id: c.campaign_id,
    goal: c.goal,
    business: await profileOf(ctx),
    offer: c.offers.find((o) => o.approved),
    angles: c.angles.filter((a) => a.approved),
    hooks: c.hooks.filter((h) => h.selected),
    copy_and_briefs: c.copy_and_briefs,
    tracking_plan: c.tracking_plan,
  };
}

export function packageToText(pkg: Awaited<ReturnType<typeof assemblePackage>>): string {
  const out: string[] = [];
  const section = (title: string) => out.push('', title.toUpperCase(), '-'.repeat(title.length));
  const fields = (o: unknown, indent = '') => {
    for (const [k, v] of Object.entries((o ?? {}) as Record<string, unknown>)) {
      if (v === null || v === undefined || k === 'approved' || k === 'selected') continue;
      if (Array.isArray(v)) {
        out.push(`${indent}${k}:`);
        v.forEach((item, i) => (typeof item === 'object' ? (out.push(`${indent}  ${i + 1}.`), fields(item, `${indent}     `)) : out.push(`${indent}  - ${item}`)));
      } else if (typeof v === 'object') {
        out.push(`${indent}${k}:`);
        fields(v, `${indent}  `);
      } else {
        String(v).split('\n').forEach((line, i) => out.push(i === 0 ? `${indent}${k}: ${line}` : `${indent}  ${line}`));
      }
    }
  };
  out.push(`Campaign package - ${pkg.business.business_name ?? 'your business'}`, `Campaign ${pkg.campaign_id}${pkg.goal ? ` - ${pkg.goal}` : ''}`);
  section('Offer');
  fields(pkg.offer);
  section('Angles');
  pkg.angles.forEach((a, i) => (out.push(`${i + 1}.`), fields(a, '   ')));
  section('Hooks');
  pkg.hooks.forEach((h, i) => out.push(`${i + 1}. ${h.text}  [${h.platform}, ${h.language_style}, ${h.hook_type}]`));
  section('Ad text and briefs');
  fields(pkg.copy_and_briefs);
  section('Tracking plan');
  fields(pkg.tracking_plan);
  return out.join('\n');
}

const PATTERN_ID = z.string().max(64).optional().describe('The pattern this draws on, if any (from search_patterns).');

export const OfferInput = z.object({
  title: z.string().trim().min(3).max(120).describe('A short name for the offer.'),
  what_customer_gets: z.string().trim().min(10).max(1500).describe('Exactly what the customer gets for the price, in plain words.'),
  price_ngn: z.number().int().min(0).describe('What the customer pays for this offer, in naira.'),
  extra_cost_ngn: z.number().int().min(0).describe('What this offer costs the business per sale on top of its normal cost (a free extra, free delivery, a discount given), in naira. 0 if none.'),
  rationale: z.string().trim().min(10).max(1000).describe('Why this offer suits this business and customer, and why it is clearly different from the other two.'),
  pattern_id: PATTERN_ID,
});

export const AngleInput = z.object({
  title: z.string().trim().min(3).max(120).describe('A short name for the angle.'),
  description: z.string().trim().min(10).max(1200).describe('The idea the ads will carry, in plain language the owner can judge.'),
  who_it_is_for: z.string().trim().min(5).max(400).describe('The customer this angle speaks to.'),
  who_it_repels: z.string().trim().min(5).max(400).describe('Who this angle will put off — and why that is acceptable.'),
  objection_answered: z.string().trim().min(5).max(400).describe('The hesitation from the interview this angle answers.'),
  pattern_id: PATTERN_ID,
});

/** The numbers shown with each offer are computed here, never taken from the model. */
function priceOffer(offer: z.infer<typeof OfferInput>, baseCost: number) {
  const m = marginCheck(offer.price_ngn, baseCost + offer.extra_cost_ngn);
  return { ...offer, numbers: { cost_per_sale_ngn: m.cost_ngn, margin_ngn: m.margin_ngn, margin_percent: m.margin_percent, max_cost_per_customer_ngn: m.max_cost_per_customer_ngn, target_cost_per_customer_ngn: m.target_cost_per_customer_ngn, warning: m.warning } };
}

async function replaceProposals(ctx: ToolContext, table: 'offers' | 'angles', prefix: string, campaignId: string, list: unknown[]) {
  await ctx.q.run(`DELETE FROM ${table} WHERE campaign_id = ? AND client_id = ?`, [campaignId, ctx.caller.clientId]);
  const ids: string[] = [];
  for (const body of list) {
    const newId = id(prefix);
    await ctx.q.run(`INSERT INTO ${table} (id, campaign_id, client_id, body) VALUES (?,?,?,?::jsonb)`, [newId, campaignId, ctx.caller.clientId, JSON.stringify(body)]);
    ids.push(newId);
  }
  return ids;
}

export const campaignTools = [
  defineTool({
    name: 'start_campaign',
    group: 'campaign',
    changes: true,
    description:
      'Creates a new campaign for the business and returns its campaign_id, which every later campaign tool needs. Call it once per campaign, after the business interview is answered — not to look up an existing campaign (use get_campaign for that).',
    input: z.object({
      goal: z.string().trim().max(300).optional().describe('What the owner wants from this campaign, in their words, e.g. "more WhatsApp orders for the new bags".'),
    }),
    async run(ctx, { goal }) {
      const profile = await profileOf(ctx);
      const missing = missingRequired(profile);
      if (missing.length) throw new Refusal(`The business interview is not finished. Still needed before a campaign can start: ${missing.join(', ')}.`);
      const campaignId = id('cmp');
      await ctx.q.run('INSERT INTO campaigns (id, client_id, goal) VALUES (?,?,?)', [campaignId, ctx.caller.clientId, goal ?? null]);
      return { campaign_id: campaignId, stage: 'offers', next_step: STAGE_NEXT.offers };
    },
  }),

  defineTool({
    name: 'get_campaign',
    group: 'campaign',
    changes: false,
    description:
      'Returns the campaign\'s current stage, what must happen next, and everything produced so far: offers, angles, hooks with their Critic scores, ad text and tracking plan. Call it before every piece of work so you build on what is approved, and to check whether the owner has approved yet.',
    input: z.object({ campaign_id: CAMPAIGN_ID }),
    run: (ctx, { campaign_id }) => load(ctx, campaign_id),
  }),

  defineTool({
    name: 'save_offers',
    group: 'campaign',
    changes: true,
    description:
      'Stores the three offer options for the owner to choose from, replacing any earlier unapproved set. Exactly three. Run get_margin_check first so no offer costs more than the business can afford. After this the campaign waits for the owner; once an offer is approved the offers can no longer be replaced.',
    input: z.object({ campaign_id: CAMPAIGN_ID, offers: z.array(OfferInput).length(3).describe('Exactly three clearly different offers.') }),
    async run(ctx, { campaign_id, offers }) {
      const c = await load(ctx, campaign_id);
      const profile = await profileOf(ctx);
      if (typeof profile.cost_ngn !== 'number') throw new Refusal('The interview has no cost_ngn yet, so offers cannot be priced.');
      if (new Set(offers.map((o) => o.title.toLowerCase())).size < 3) throw new Refusal('The three offers must be different. Two have the same title.');
      if (c.offers.some((o) => o.approved)) throw new Refusal('The owner has already approved an offer for this campaign, so the offers cannot be replaced. Start a new campaign to propose different offers.');
      return { offer_ids: await replaceProposals(ctx, 'offers', 'off', campaign_id, offers.map((o) => priceOffer(o, profile.cost_ngn as number))), stage: 'offer_approval', next_step: STAGE_NEXT.offer_approval };
    },
  }),

  defineTool({
    name: 'approve_offer',
    group: 'campaign',
    changes: true,
    description: 'Records which offer the owner chose, with any edits they made to it. Only the owner\'s own click in the app can trigger this; it is never available to an agent.',
    input: z.object({
      campaign_id: CAMPAIGN_ID,
      offer_id: z.string().max(64).describe('The id of the chosen offer, from get_campaign.'),
      edits: OfferInput.pick({ title: true, what_customer_gets: true, price_ngn: true, extra_cost_ngn: true }).partial().optional().describe('Changes the owner made to the offer before choosing it.'),
    }),
    async run(ctx, { campaign_id, offer_id, edits }) {
      const c = await load(ctx, campaign_id);
      const chosen = c.offers.find((o) => o.id === offer_id);
      if (!chosen) throw new Refusal(`Offer "${offer_id}" is not one of this campaign's offers.`);
      if (c.angles.length) throw new Refusal('Angles have already been written for the approved offer. Start a new campaign to choose a different offer.');
      if (edits && Object.keys(edits).length) {
        const profile = await profileOf(ctx);
        const { id: _id, approved: _a, numbers: _n, ...body } = chosen as Record<string, unknown>;
        const edited = priceOffer({ ...(body as z.infer<typeof OfferInput>), ...edits }, profile.cost_ngn as number);
        await ctx.q.run('UPDATE offers SET body = ?::jsonb WHERE id = ? AND client_id = ?', [JSON.stringify({ ...edited, edited_by_owner: true }), offer_id, ctx.caller.clientId]);
      }
      await ctx.q.run('UPDATE offers SET approved = (id = ?) WHERE campaign_id = ? AND client_id = ?', [offer_id, campaign_id, ctx.caller.clientId]);
      await recordChoice(ctx.q, { campaignId: campaign_id, clientId: ctx.caller.clientId, stage: 'offer', options: c.offers.map(({ approved: _a, ...o }) => o), chosenIds: [offer_id], ownerEdit: edits });
      return { approved_offer_id: offer_id, stage: 'angles', next_step: STAGE_NEXT.angles };
    },
  }),

  defineTool({
    name: 'save_angles',
    group: 'campaign',
    changes: true,
    description:
      'Stores the five angles for the approved offer, replacing any earlier unapproved set. Exactly five. Refused until the owner has approved an offer — check get_campaign first. After this the campaign waits for the owner to choose three.',
    input: z.object({ campaign_id: CAMPAIGN_ID, angles: z.array(AngleInput).length(5).describe('Exactly five different ideas, not five wordings of one idea.') }),
    async run(ctx, { campaign_id, angles }) {
      const c = await load(ctx, campaign_id);
      if (!c.offers.some((o) => o.approved)) throw new Refusal(`Angles cannot be saved yet: the owner has not approved an offer. The campaign is at the "${c.stage}" stage. ${c.next_step}`);
      if (c.angles.some((a) => a.approved)) throw new Refusal('The owner has already approved angles for this campaign, so they cannot be replaced.');
      return { angle_ids: await replaceProposals(ctx, 'angles', 'ang', campaign_id, angles), stage: 'angle_approval', next_step: STAGE_NEXT.angle_approval };
    },
  }),

  defineTool({
    name: 'approve_angles',
    group: 'campaign',
    changes: true,
    description: 'Records the three angles the owner chose. Only the owner\'s own click in the app can trigger this; it is never available to an agent.',
    input: z.object({ campaign_id: CAMPAIGN_ID, angle_ids: z.array(z.string().max(64)).length(3).describe('The ids of the three chosen angles.') }),
    async run(ctx, { campaign_id, angle_ids }) {
      const c = await load(ctx, campaign_id);
      if (new Set(angle_ids).size !== 3) throw new Refusal('Choose three different angles.');
      const unknown = angle_ids.filter((a) => !c.angles.some((x) => x.id === a));
      if (unknown.length) throw new Refusal(`Not angles of this campaign: ${unknown.join(', ')}.`);
      if (c.hooks.length) throw new Refusal('Hooks have already been written for the approved angles. Start a new campaign to choose different angles.');
      for (const a of c.angles) {
        await ctx.q.run('UPDATE angles SET approved = ? WHERE id = ? AND campaign_id = ? AND client_id = ?', [angle_ids.includes(a.id), a.id, campaign_id, ctx.caller.clientId]);
      }
      await recordChoice(ctx.q, { campaignId: campaign_id, clientId: ctx.caller.clientId, stage: 'angle', options: c.angles.map(({ approved: _a, ...a }) => a), chosenIds: angle_ids });
      return { approved_angle_ids: angle_ids, stage: 'hooks', next_step: STAGE_NEXT.hooks };
    },
  }),

  defineTool({
    name: 'save_hooks',
    group: 'campaign',
    changes: true,
    description:
      'Stores a batch of hooks, each tagged with its angle, language style, hook type and platform. Adds to hooks already saved. Refused until the owner has approved angles, and every hook must belong to an approved angle. The server compares each hook to stored ads and other businesses\' hooks: if any is a near-copy the whole batch is refused and you are told which ones to rewrite. Take tag names from the annotation guidelines.',
    input: z.object({
      campaign_id: CAMPAIGN_ID,
      hooks: z.array(z.object({
        text: z.string().trim().min(5).max(120).refine((t) => words(t) <= MAX_HOOK_WORDS, `A hook must be under 12 words.`).describe('The hook itself: the first line or first three seconds of the ad. Under 12 words.'),
        angle_id: z.string().max(64).describe('The approved angle this hook expresses.'),
        language_style: slug('language_style').describe('e.g. english, pidgin, mixed — as defined in the annotation guidelines.'),
        hook_type: slug('hook_type').describe('e.g. question, bold_claim, story — as defined in the annotation guidelines.'),
        platform: z.enum(PLATFORMS),
        pattern_id: z.string().max(64).optional().describe('The pattern this hook follows, if any. Used to measure how saturated a pattern is.'),
      })).min(1).max(40),
    }),
    async run(ctx, { campaign_id, hooks }) {
      const c = await load(ctx, campaign_id);
      const approved = new Set(c.angles.filter((a) => a.approved).map((a) => a.id));
      if (!approved.size) throw new Refusal(`Hooks cannot be saved yet: the owner has not approved angles. The campaign is at the "${c.stage}" stage. ${c.next_step}`);
      const wrongAngle = hooks.filter((h) => !approved.has(h.angle_id)).map((h) => h.angle_id);
      if (wrongAngle.length) throw new Refusal(`These angle_ids are not approved angles of this campaign: ${[...new Set(wrongAngle)].join(', ')}. Use only: ${[...approved].join(', ')}.`);
      for (const h of hooks) {
        if (h.pattern_id && !await learning().one('SELECT 1 FROM patterns WHERE id = ?', [h.pattern_id])) throw new Refusal(`Unknown pattern_id "${h.pattern_id}".`);
      }
      // No copied ads: enforced here by the server, not left to the Critic's judgement.
      const copies: { i: number; text: string; sim: SimilarityResult }[] = [];
      for (const [i, h] of hooks.entries()) {
        const sim = await checkSimilarity(ctx.q, ctx.caller.clientId, h.text);
        if (sim.verdict === 'near_copy') copies.push({ i, text: h.text, sim });
      }
      if (copies.length) {
        const list = copies.map((x) => `#${x.i + 1} "${x.text}" (${x.sim.score} similar to ${x.sim.closest_source === 'swipe_ad' ? 'an existing ad' : "another business's hook"})`).join('; ');
        throw new Refusal(`Nothing was saved. These hooks are near-copies of existing material and must be rewritten in original wording: ${list}.`);
      }
      // None repeats another: compare against the campaign's live hooks and the rest of this batch.
      const existing = c.hooks.filter((h) => !h.discarded).map((h) => h.text);
      const repeats: string[] = [];
      hooks.forEach((h, i) => {
        const others = [...existing, ...hooks.slice(0, i).map((x) => x.text)];
        if (others.some((o) => similarity(o, h.text) >= NEAR_COPY)) repeats.push(`#${i + 1} "${h.text}"`);
      });
      if (repeats.length) throw new Refusal(`Nothing was saved. These hooks repeat another hook in this campaign; write a different idea for each: ${repeats.join('; ')}.`);
      const hookIds: string[] = [];
      for (const h of hooks) {
        const hookId = id('hk');
        await ctx.q.run(
          'INSERT INTO hooks (id, campaign_id, client_id, angle_id, pattern_id, text, language_style, hook_type, platform) VALUES (?,?,?,?,?,?,?,?,?)',
          [hookId, campaign_id, ctx.caller.clientId, h.angle_id, h.pattern_id ?? null, h.text, h.language_style, h.hook_type, h.platform],
        );
        hookIds.push(hookId);
      }
      return { hook_ids: hookIds, stage: 'critic', next_step: STAGE_NEXT.critic };
    },
  }),

  defineTool({
    name: 'save_critic_scores',
    group: 'campaign',
    changes: true,
    description:
      'Stores the Critic\'s scores for hooks in a campaign: one 0–10 score on each of cliché (10 = fresh), distinctness, language style and three-second fit, plus an overall score and a one-or-two-sentence reason the owner can read. Set discard to true for hooks too weak to show; the Copywriter then writes replacements. Re-scoring replaces earlier scores. The owner cannot star hooks until every live hook is scored.',
    input: z.object({
      campaign_id: CAMPAIGN_ID,
      scores: z.array(z.object({
        hook_id: z.string().max(64),
        score: z.number().min(0).max(10).describe('Overall: how likely this hook is to stop the target customer.'),
        cliche: z.number().min(0).max(10).describe('10 = fresh, 0 = heard a thousand times.'),
        distinctness: z.number().min(0).max(10).describe('How different it is from the other hooks in this campaign and from competitors.'),
        language_style: z.number().min(0).max(10).describe('How natural it reads in its tagged language style.'),
        three_second_fit: z.number().min(0).max(10).describe('Whether it lands in the first line or first three seconds.'),
        reason: z.string().trim().min(5).max(600),
        discard: z.boolean().default(false).describe('true to drop this hook so a better one is written.'),
      })).min(1).max(80),
    }),
    async run(ctx, { campaign_id, scores }) {
      const c = await load(ctx, campaign_id);
      const unknown = scores.filter((s) => !c.hooks.some((h) => h.id === s.hook_id)).map((s) => s.hook_id);
      if (unknown.length) throw new Refusal(`Not hooks of this campaign: ${unknown.join(', ')}.`);
      for (const s of scores) {
        await ctx.q.run('UPDATE hooks SET critic_score = ?, critic_reason = ?, critic_detail = ?::jsonb, discarded = ? WHERE id = ? AND campaign_id = ? AND client_id = ? AND NOT selected',
          [s.score, s.reason, JSON.stringify({ cliche: s.cliche, distinctness: s.distinctness, language_style: s.language_style, three_second_fit: s.three_second_fit }), s.discard, s.hook_id, campaign_id, ctx.caller.clientId]);
      }
      const after = await load(ctx, campaign_id);
      return { scored: scores.length, discarded: scores.filter((s) => s.discard).length, unscored_remaining: after.hooks.filter((h) => !h.discarded && h.critic_score === null).length, stage: after.stage, next_step: after.next_step };
    },
  }),

  defineTool({
    name: 'record_selection',
    group: 'campaign',
    changes: true,
    description:
      'Records that the owner starred (or un-starred) a hook. Use it only to record a choice the owner actually made — never to pick hooks for them. Refused until the Critic has scored the hook.',
    input: z.object({
      campaign_id: CAMPAIGN_ID,
      hook_id: z.string().max(64),
      selected: z.boolean().default(true).describe('true to star the hook, false to remove the star.'),
    }),
    async run(ctx, { campaign_id, hook_id, selected }) {
      const c = await load(ctx, campaign_id);
      const hook = c.hooks.find((h) => h.id === hook_id);
      if (!hook) throw new Refusal(`Hook "${hook_id}" is not part of this campaign.`);
      if (hook.discarded) throw new Refusal('The Critic discarded this hook, so it cannot be starred.');
      if (hook.critic_score === null) throw new Refusal('This hook has not been scored by the Critic yet. Hooks are scored before the owner chooses.');
      if (c.copy_and_briefs && !selected) throw new Refusal('Ad text has already been written for the starred hooks, so a star cannot be removed now.');
      await ctx.q.run('UPDATE hooks SET selected = ? WHERE id = ? AND campaign_id = ? AND client_id = ?', [selected, hook_id, campaign_id, ctx.caller.clientId]);
      const after = await load(ctx, campaign_id);
      const shown = after.hooks.filter((h) => !h.discarded);
      await recordChoice(ctx.q, { campaignId: campaign_id, clientId: ctx.caller.clientId, stage: 'hook', options: shown.map((h) => ({ id: h.id, text: h.text, angle_id: h.angle_id, language_style: h.language_style, hook_type: h.hook_type, platform: h.platform, critic_score: h.critic_score })), chosenIds: shown.filter((h) => h.selected).map((h) => h.id) });
      return { hook_id, selected, stage: after.stage, next_step: after.next_step };
    },
  }),

  defineTool({
    name: 'save_copy_and_briefs',
    group: 'campaign',
    changes: true,
    description:
      'Stores the finished ad text, video scripts, shot lists and platform versions for the hooks the owner starred, replacing any earlier version. One item per starred hook per platform. Refused until the owner has starred at least one hook, and refused for any hook the owner did not star. Run check_ad_policy on the text before saving.',
    input: z.object({
      campaign_id: CAMPAIGN_ID,
      ads: z.array(z.object({
        hook_id: z.string().max(64).describe('The starred hook this ad opens with.'),
        platform: z.enum(PLATFORMS),
        primary_text: z.string().trim().min(10).max(3000).describe('The ad text shown with the creative.'),
        headline: z.string().trim().max(200).optional(),
        call_to_action: z.string().trim().max(80).optional().describe('e.g. "Send WhatsApp message", "Shop now".'),
        video_script: z.array(z.object({
          time: z.string().trim().max(20).describe('When the line runs, e.g. "0-3s".'),
          spoken: z.string().trim().max(400).describe('What is said. Empty if nothing is said.'),
          on_screen: z.string().trim().max(300).describe('Text or action on screen.'),
        })).min(1).max(20).describe('The video, second by second. The first line is the hook.'),
        shot_list: z.array(z.string().trim().max(300)).min(1).max(30).describe('Every shot to film, in order, specific enough that an editor needs to ask nothing.'),
        tiktok: TikTokExtras.optional().describe('TikTok ads only.'),
        youtube: YouTubeExtras.optional().describe('YouTube ads only.'),
      })).min(1).max(60),
    }),
    async run(ctx, { campaign_id, ads }) {
      const c = await load(ctx, campaign_id);
      const starred = new Set(c.hooks.filter((h) => h.selected).map((h) => h.id as string));
      if (!starred.size) throw new Refusal(`Ad text cannot be saved yet: the owner has not starred any hooks. The campaign is at the "${c.stage}" stage. ${c.next_step}`);
      const notStarred = [...new Set(ads.map((a) => a.hook_id).filter((h) => !starred.has(h)))];
      if (notStarred.length) throw new Refusal(`These hooks were not starred by the owner: ${notStarred.join(', ')}. Write ads only for: ${[...starred].join(', ')}.`);
      // The platforms the owner chose to advertise on (all of them if they have not said).
      const platforms = adPlatformsFor((await profileOf(ctx)).ad_platforms);
      const missing = [...starred].flatMap((h) => platforms.filter((p) => !ads.some((a) => a.hook_id === h && a.platform === p)).map((p) => `${h} on ${p}`));
      if (missing.length) throw new Refusal(`Every starred hook needs a version for each platform the owner chose (${platforms.join(', ')}). Missing: ${missing.join(', ')}.`);
      const extra = ads.filter((a) => !(platforms as string[]).includes(a.platform)).map((a) => a.platform);
      if (extra.length) throw new Refusal(`The owner does not advertise on ${[...new Set(extra)].join(', ')}. Write only for: ${platforms.join(', ')}.`);
      // Each platform's own rules.
      const problems = ads.flatMap((a) => {
        const at = `${a.hook_id} on ${a.platform}`;
        if (a.platform === 'tiktok') {
          if (!a.tiktok) return [`${at}: give the TikTok fields (display_name, spark_ads).`];
          if (/https?:\/\/|www\.|[@#]/i.test(a.primary_text)) return [`${at}: a TikTok caption cannot hold links, @mentions or hashtags.`];
          if (/swipe up/i.test(`${a.primary_text} ${a.video_script.map((l) => `${l.spoken} ${l.on_screen}`).join(' ')}`)) return [`${at}: TikTok rejects ads that tell people to "swipe up"; say what to tap instead.`];
        }
        if (a.platform === 'youtube' && !a.youtube) return [`${at}: give the YouTube fields (format, headlines, long_headlines, descriptions, business_name).`];
        return [];
      });
      if (problems.length) throw new Refusal(problems.join(' '));
      // The compliance check runs on every ad. Flags are kept with the ad and shown to the owner.
      const checked = ads.map((a) => ({
        ...a,
        policy_flags: checkPolicy([a.primary_text, a.headline ?? '', ...a.video_script.map((l) => `${l.spoken} ${l.on_screen}`),
          ...(a.youtube ? [...a.youtube.headlines, ...a.youtube.long_headlines, ...a.youtube.descriptions] : [])].join('\n'), a.platform),
      }));
      await ctx.q.run('UPDATE campaigns SET copy_and_briefs = ?::jsonb WHERE id = ? AND client_id = ?', [JSON.stringify({ ads: checked }), campaign_id, ctx.caller.clientId]);
      return { ads_saved: ads.length, ads_with_policy_flags: checked.filter((a) => a.policy_flags.length).length, stage: c.tracking_plan ? 'complete' : 'tracking_plan', next_step: c.tracking_plan ? STAGE_NEXT.complete : STAGE_NEXT.tracking_plan };
    },
  }),

  defineTool({
    name: 'save_tracking_plan',
    group: 'campaign',
    changes: true,
    description:
      'Stores the tracking plan: how the owner will know which ad produced which customer. Replaces any earlier plan. Refused until the ad text is saved. Match it to how customers actually buy (get_business_profile) — a WhatsApp seller needs a different plan from a website checkout.',
    input: z.object({
      campaign_id: CAMPAIGN_ID,
      plan: z.object({
        converts_where: z.string().trim().max(40).describe('The main place this business converts, the one the ads send people to: whatsapp, instagram_dm, facebook_messenger, website, phone_call, walk_in or lead_form.'),
        conversion: z.string().trim().min(5).max(500).describe('What counts as a result for this campaign, e.g. "a WhatsApp conversation started".'),
        objective: z.string().trim().max(200).describe('The Ads Manager objective and conversion location to choose.'),
        steps: z.array(z.string().trim().min(3).max(500)).min(1).max(20).describe('What the owner must set up, in order, in plain language.'),
        link_tags: z.string().trim().max(500).optional().describe('The tags to add to ad links, if the business has a website.'),
        record_sales: z.string().trim().max(1500).describe('How the owner records which chats or visits became sales, e.g. a WhatsApp label per ad.'),
        how_to_read_results: z.string().trim().max(1500).describe('Which numbers to look at, after how many days, and what a good cost per customer is given the margin.'),
        other_platforms: z.array(z.object({
          platform: z.enum(['tiktok', 'youtube']),
          objective: z.string().trim().max(200).describe('The objective or campaign type to choose there.'),
          steps: z.array(z.string().trim().min(3).max(500)).min(1).max(15).describe('Tracking set-up on that platform, in order.'),
        })).max(2).optional().describe('Tracking on TikTok and YouTube, for owners who advertise there. The fields above are for Meta.'),
      }),
    }),
    async run(ctx, { campaign_id, plan }) {
      const c = await load(ctx, campaign_id);
      if (!c.copy_and_briefs) throw new Refusal(`The tracking plan cannot be saved yet: the ad text is not saved. The campaign is at the "${c.stage}" stage. ${c.next_step}`);
      await ctx.q.run('UPDATE campaigns SET tracking_plan = ?::jsonb WHERE id = ? AND client_id = ?', [JSON.stringify(plan), campaign_id, ctx.caller.clientId]);
      return { stage: 'complete', next_step: STAGE_NEXT.complete };
    },
  }),

  defineTool({
    name: 'get_campaign_package',
    group: 'campaign',
    changes: false,
    description:
      'Returns the assembled package for a finished campaign: the approved offer and angles, the starred hooks, the ad text and briefs, and the tracking plan. Refused, with the current stage, if the campaign is not finished — use get_campaign to see work in progress.',
    input: z.object({ campaign_id: CAMPAIGN_ID }),
    run: (ctx, { campaign_id }) => assemblePackage(ctx, campaign_id),
  }),

  defineTool({
    name: 'export_package_pdf',
    group: 'campaign',
    changes: true,
    description:
      'Produces a PDF of the finished campaign package and returns a link to it. Refused if the campaign is not finished. Use it when the owner wants a file to keep or share; to read the package yourself, use get_campaign_package.',
    input: z.object({ campaign_id: CAMPAIGN_ID }),
    async run(ctx, { campaign_id }) {
      const pkg = await assemblePackage(ctx, campaign_id);
      const dir = join(ctx.exportDir, ctx.caller.clientId);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${campaign_id}-${Date.now()}.pdf`);
      writeFileSync(file, textToPdf(packageToText(pkg)));
      return { link: pathToFileURL(file).href };
    },
  }),
];
