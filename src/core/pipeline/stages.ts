/**
 * The campaign pipeline (build steps 7–11). Each stage asks a model through the gateway and saves
 * the result through the gated tools, under that agent's own role — so the Strategist cannot save
 * hooks and no agent can approve, here exactly as over MCP.
 *
 * Stages are resumable: each looks at what the campaign already has and does only what is missing,
 * so a retried job never duplicates work.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CapReached, ModelRefusal, OutputMismatch, type Gateway } from '../ai/gateway.ts';
import { Refusal, runTool, type Platform, type Role } from '../gate.ts';
import { TOOLS } from '../tools/index.ts';
import { AngleInput, BEST_HOOKS, OfferInput, PLATFORMS, TikTokExtras, YouTubeExtras } from '../tools/campaign.ts';
import { adPlatformsFor } from '../interview.ts';
import { expertAdvice, type AdviceStep } from '../craftai/expert.ts';
import { shadowCampaign } from '../craftai/judge.ts';
import { learning } from '../services.ts';
import * as P from './prompts.ts';

/** A failure the owner should see in plain words; not retried. */
export class StageFailure extends Error {}

export interface StageContext {
  platform: Platform;
  gateway: Gateway;
  clientId: string;
  campaignId: string;
}

const HOOKS_TO_WRITE = 30;

async function tool<T = any>(ctx: StageContext, role: Role, name: string, input: Record<string, unknown> = {}): Promise<T> {
  const changes = TOOLS.get(name)?.changes;
  const out = await runTool(ctx.platform, TOOLS, { clientId: ctx.clientId, role }, name, changes ? { request_id: randomUUID(), ...input } : input);
  if (!out.ok) throw out.cap ? new CapReached(out.message) : out.kind === 'refused' ? new Refusal(out.message) : new Error(out.message);
  return out.result as T;
}

type GenerateRequest = Parameters<Gateway['generate']>[0];

/** Failures that a stronger model may get past: an unusable answer, or a refusal. */
const climbable = (err: unknown) => err instanceof OutputMismatch || err instanceof ModelRefusal;

/**
 * Asks the task's own model; if its answer is unusable (wrong format) or it declines, climbs the escalation ladder
 * one step at a time (Claude Opus 5.5, then GPT-6.3 Astra) instead of failing the stage.
 */
async function generateEscalating<S extends z.ZodType>(gateway: Gateway, req: GenerateRequest & { schema: S }): Promise<z.infer<S>> {
  const top = gateway.escalationSteps(req.task);
  for (let level = Number(req.escalate ?? 0) || 0; ; level++) {
    try {
      return await gateway.generate({ ...req, escalate: level });
    } catch (err) {
      if (level >= top || !climbable(err)) throw err;
    }
  }
}

/**
 * Generates, then saves. An unusable answer or a refusal climbs the escalation ladder. If the save is refused
 * (a near-copy, a repeat, a wrong angle id), the reason goes back to the same model once so it can fix exactly that;
 * if it is refused again, the next try runs one step up the ladder, and so on to the top.
 */
async function generateAndSave<S extends z.ZodType>(
  ctx: StageContext,
  gen: { task: GenerateRequest['task']; promptVersion: string; system: string; user: string; schema: S; maxTokens?: number },
  save: (out: z.infer<S>) => Promise<unknown>,
): Promise<z.infer<S>> {
  const top = ctx.gateway.escalationSteps(gen.task);
  let user = gen.user;
  let level = 0;
  let refusedSaves = 0;
  for (;;) {
    let out: z.infer<S>;
    try {
      out = await ctx.gateway.generate({ ...gen, user, escalate: level, clientId: ctx.clientId, campaignId: ctx.campaignId });
    } catch (err) {
      if (level >= top || !climbable(err)) throw err;
      level++;
      continue;
    }
    try {
      await save(out);
      return out;
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      refusedSaves++;
      user = `${gen.user}\n\n${P.section('YOUR PREVIOUS ANSWER WAS REJECTED', `${err.message}\nFix exactly this and answer again in full.`)}`;
      // The same model gets one chance to fix what was refused; after that, each new try is one step up the ladder.
      if (refusedSaves === 1) continue;
      if (level >= top) throw err;
      level++;
    }
  }
}

/** Patterns seen mostly in ads that were stopped within days, with what went wrong: shown so the model steers away. */
const avoidSection = (avoid: { name: string; summary: string; why_it_fails: string | null }[]) =>
  avoid.length ? [P.section('PATTERNS THAT DID NOT LAST (seen mostly in ads stopped within a week) — do not build on these', avoid.map((a) => ({ name: a.name, summary: a.summary, what_went_wrong: a.why_it_fails })))] : [];

/** What experienced ad creators told us about this step. Read here, not through a tool, so no agent or owner can list the answers. */
const adviceSection = async (step: AdviceStep) => {
  const advice = await expertAdvice(learning(), step);
  return advice.length ? [P.section(P.EXPERT_TITLE, advice)] : [];
};

/** Scope guard (build step 4): runs before the first expensive call of a campaign. */
export const ScopeVerdict = z.object({ in_scope: z.boolean(), reason: z.string().max(400) });

export async function checkScope(gateway: Gateway, clientId: string, text: string, campaignId?: string): Promise<z.infer<typeof ScopeVerdict>> {
  return generateEscalating(gateway, {
    clientId, campaignId, task: 'scope_guard', promptVersion: P.VERSIONS.scope_guard,
    system: P.SCOPE_GUARD_SYSTEM,
    user: `Is this request in scope?\n\n<request>\n${text.slice(0, 4000)}\n</request>`,
    schema: ScopeVerdict, maxTokens: 1000,
  });
}

export async function runOffers(ctx: StageContext): Promise<void> {
  const c = await tool(ctx, 'strategist', 'get_campaign', { campaign_id: ctx.campaignId });
  if (c.offers.length) return;
  const { profile } = await tool(ctx, 'strategist', 'get_business_profile');

  const scope = await checkScope(ctx.gateway, ctx.clientId, `Advertise: ${profile.what_they_sell}\nBusiness: ${profile.business_name} (${profile.business_type})\nGoal: ${c.goal ?? 'more sales'}`, ctx.campaignId);
  if (!scope.in_scope) throw new StageFailure(`This doesn't look like advertising for your business, so we stopped before writing anything: ${scope.reason}`);

  const margin = await tool(ctx, 'strategist', 'get_margin_check');
  const { patterns, avoid } = await tool(ctx, 'strategist', 'search_patterns', { business_type: profile.business_type, stage: 'offer' });
  await generateAndSave(ctx, {
    task: 'offers', promptVersion: P.VERSIONS.offers, system: P.strategistSystem(),
    user: [P.OFFERS_TASK, P.section('INTERVIEW', profile), P.section('MARGIN CHECK', margin), P.section('GOAL', c.goal ?? 'More sales'), P.section('PATTERNS', patterns), ...avoidSection(avoid), ...await adviceSection('offer')].join('\n\n'),
    schema: z.object({ offers: z.array(OfferInput).length(3) }),
  }, (out) => tool(ctx, 'strategist', 'save_offers', { campaign_id: ctx.campaignId, offers: out.offers }));
}

export async function runAngles(ctx: StageContext): Promise<void> {
  const c = await tool(ctx, 'strategist', 'get_campaign', { campaign_id: ctx.campaignId });
  if (c.angles.length) return;
  const offer = c.offers.find((o: any) => o.approved);
  if (!offer) throw new StageFailure('Choose an offer first.');
  const { profile } = await tool(ctx, 'strategist', 'get_business_profile');
  const { patterns, avoid } = await tool(ctx, 'strategist', 'search_patterns', { business_type: profile.business_type, stage: 'angle' });
  await generateAndSave(ctx, {
    task: 'angles', promptVersion: P.VERSIONS.angles, system: P.strategistSystem(),
    user: [P.ANGLES_TASK, P.section('INTERVIEW', profile), P.section('APPROVED OFFER', offer), P.section('PATTERNS', patterns), ...avoidSection(avoid), ...await adviceSection('angle')].join('\n\n'),
    schema: z.object({ angles: z.array(AngleInput).length(5) }),
  }, (out) => tool(ctx, 'strategist', 'save_angles', { campaign_id: ctx.campaignId, angles: out.angles }));
}

const HookOut = z.object({
  text: z.string(),
  angle_id: z.string(),
  language_style: z.enum(['english', 'pidgin', 'mixed']),
  hook_type: z.enum(['question', 'bold_claim', 'story', 'proof', 'demonstration', 'offer_first']),
  platform: z.enum(PLATFORMS),
  pattern_id: z.string().nullable(),
});
const hooksFor = (out: { hooks: z.infer<typeof HookOut>[] }) => out.hooks.map(({ pattern_id, ...h }) => (pattern_id ? { ...h, pattern_id } : h));

const CriticOut = z.object({
  scores: z.array(z.object({
    hook_id: z.string(), score: z.number(), cliche: z.number(), distinctness: z.number(), language_style: z.number(), three_second_fit: z.number(), reason: z.string(),
  })),
});

/** Hooks and Critic (build step 9): 30 hooks, scored; the bottom half is discarded and rewritten; the best ten are shown. */
export async function runHooks(ctx: StageContext): Promise<void> {
  let c = await tool(ctx, 'copywriter', 'get_campaign', { campaign_id: ctx.campaignId });
  const angles = c.angles.filter((a: any) => a.approved);
  if (!angles.length) throw new StageFailure('Choose three angles first.');
  const { profile } = await tool(ctx, 'copywriter', 'get_business_profile');
  const offer = c.offers.find((o: any) => o.approved);
  const brief = [P.section('INTERVIEW', profile), P.section('APPROVED OFFER', offer), P.section('APPROVED ANGLES', angles)];
  const { patterns, avoid } = await tool(ctx, 'copywriter', 'search_patterns', { business_type: profile.business_type, stage: 'hook', limit: 10 });
  const { removal_reasons: removals } = await tool(ctx, 'copywriter', 'get_policy_lessons', { limit: 10 });
  const lessons = [...avoidSection(avoid), ...(removals.length ? [P.section('WHY REAL ADS GET REMOVED (stay clear of these)', removals)] : [])];
  const advice = await adviceSection('hook');
  const schema = (n: number) => z.object({ hooks: z.array(HookOut).length(n) });

  // 1. First draft of 30, unless a previous attempt already saved them.
  if (!c.hooks.length) {
    await generateAndSave(ctx, {
      task: 'hooks', promptVersion: P.VERSIONS.hooks, system: P.copywriterSystem(),
      user: [P.HOOKS_TASK(HOOKS_TO_WRITE), ...brief, P.section('PATTERNS', patterns), ...lessons, ...advice].join('\n\n'), schema: schema(HOOKS_TO_WRITE),
    }, (out) => tool(ctx, 'copywriter', 'save_hooks', { campaign_id: ctx.campaignId, hooks: hooksFor(out) }));
  }

  // 2. The Critic scores everything unscored. On the first round it discards the bottom half.
  const score = async (firstRound: boolean) => {
    c = await tool(ctx, 'critic', 'get_campaign', { campaign_id: ctx.campaignId });
    const unscored = c.hooks.filter((h: any) => !h.discarded && h.critic_score === null);
    if (!unscored.length) return;
    const kept = c.hooks.filter((h: any) => !h.discarded && h.critic_score !== null).map((h: any) => h.text);
    const out = await generateEscalating(ctx.gateway, {
      clientId: ctx.clientId, campaignId: ctx.campaignId, task: 'critic', promptVersion: P.VERSIONS.critic, system: P.criticSystem(),
      user: [P.CRITIC_TASK, ...brief, P.section('HOOKS', unscored.map((h: any) => ({ id: h.id, text: h.text, angle_id: h.angle_id, language_style: h.language_style, hook_type: h.hook_type, platform: h.platform }))),
        kept.length ? P.section('ALREADY KEPT (for distinctness)', kept) : '',
        // What the library has learned: hooks built like proven ads score higher; hooks built like ads that were stopped early score lower.
        P.section('HOOK PATTERNS PROVEN IN REAL ADS', patterns.map((x: any) => ({ name: x.name, summary: x.summary, long_running_ads: x.proven_in_long_running_ads }))),
        ...lessons].join('\n\n'),
      schema: CriticOut,
    });
    const ids = new Set(unscored.map((h: any) => h.id));
    const scores = out.scores.filter((s) => ids.has(s.hook_id)).map((s) => ({ ...s, score: clamp(s.score), cliche: clamp(s.cliche), distinctness: clamp(s.distinctness), language_style: clamp(s.language_style), three_second_fit: clamp(s.three_second_fit), reason: s.reason.slice(0, 600) || 'No reason given.' }));
    if (scores.length < ids.size) throw new Error(`The Critic scored ${scores.length} of ${ids.size} hooks.`);
    // The bottom half is discarded by rule, not by the model's say-so.
    const cut = firstRound ? Math.floor(scores.length / 2) : 0;
    const bottom = new Set([...scores].sort((a, b) => a.score - b.score).slice(0, cut).map((s) => s.hook_id));
    await tool(ctx, 'critic', 'save_critic_scores', { campaign_id: ctx.campaignId, scores: scores.map((s) => ({ ...s, discard: bottom.has(s.hook_id) })) });
  };
  const discardedSoFar = () => c.hooks.filter((h: any) => h.discarded);
  await score(discardedSoFar().length === 0 && c.hooks.length <= HOOKS_TO_WRITE);

  // 3. Replace what was discarded, once, then score the replacements.
  c = await tool(ctx, 'copywriter', 'get_campaign', { campaign_id: ctx.campaignId });
  const discarded = discardedSoFar();
  const live = c.hooks.filter((h: any) => !h.discarded);
  if (discarded.length && live.length < HOOKS_TO_WRITE) {
    const n = HOOKS_TO_WRITE - live.length;
    await generateAndSave(ctx, {
      task: 'hooks', promptVersion: P.VERSIONS.hooks, system: P.copywriterSystem(),
      user: [P.REPLACEMENT_TASK(n), ...brief,
        P.section('DISCARDED', discarded.map((h: any) => ({ text: h.text, angle_id: h.angle_id, critic_reason: h.critic_reason }))),
        P.section('KEPT', live.map((h: any) => h.text)), P.section('PATTERNS', patterns), ...lessons, ...advice].join('\n\n'),
      schema: schema(n),
    }, (out) => tool(ctx, 'copywriter', 'save_hooks', { campaign_id: ctx.campaignId, hooks: hooksFor(out) }));
    await score(false);
  }
  c = await tool(ctx, 'copywriter', 'get_campaign', { campaign_id: ctx.campaignId });
  if (c.best_hook_ids.length < Math.min(BEST_HOOKS, 3)) throw new Error('Too few hooks survived the Critic.');
}

const clamp = (n: number) => Math.max(0, Math.min(10, Number.isFinite(n) ? n : 0));

const AdOut = z.object({
  hook_id: z.string(),
  platform: z.enum(PLATFORMS),
  primary_text: z.string(),
  headline: z.string(),
  call_to_action: z.string(),
  video_script: z.array(z.object({ time: z.string(), spoken: z.string(), on_screen: z.string() })),
  shot_list: z.array(z.string()),
  tiktok: TikTokExtras.nullable(),
  youtube: YouTubeExtras.nullable(),
});

const OtherPlatformPlan = z.object({ platform: z.enum(['tiktok', 'youtube']), objective: z.string(), steps: z.array(z.string()) });
const TrackingOut = z.object({
  converts_where: z.string(), conversion: z.string(), objective: z.string(), steps: z.array(z.string()),
  link_tags: z.string().nullable(), record_sales: z.string(), how_to_read_results: z.string(),
  other_platforms: z.array(OtherPlatformPlan),
});

/** Copy and briefs (step 10) then the tracking plan (step 11). */
export async function runCopy(ctx: StageContext): Promise<void> {
  let c = await tool(ctx, 'copywriter', 'get_campaign', { campaign_id: ctx.campaignId });
  const starred = c.hooks.filter((h: any) => h.selected);
  if (!starred.length) throw new StageFailure('Star at least one hook first.');
  const { profile } = await tool(ctx, 'copywriter', 'get_business_profile');
  const offer = c.offers.find((o: any) => o.approved);
  const angles = c.angles.filter((a: any) => a.approved);
  // Only the platforms the owner chose (all of them when unanswered).
  const platforms = adPlatformsFor(profile.ad_platforms);

  if (!c.copy_and_briefs) {
    await generateAndSave(ctx, {
      task: 'copy', promptVersion: P.VERSIONS.copy, system: P.copywriterSystem(),
      user: [P.COPY_TASK, P.section('PLATFORMS TO WRITE FOR', platforms), P.section('INTERVIEW', profile), P.section('APPROVED OFFER', offer), P.section('APPROVED ANGLES', angles),
        P.section('STARRED HOOKS', starred.map((h: any) => ({ hook_id: h.id, text: h.text, angle_id: h.angle_id, language_style: h.language_style }))), ...await adviceSection('copy')].join('\n\n'),
      schema: z.object({ ads: z.array(AdOut).length(starred.length * platforms.length) }),
      maxTokens: 64000,
    }, (out) => tool(ctx, 'copywriter', 'save_copy_and_briefs', {
      campaign_id: ctx.campaignId,
      // Each platform's own fields only where they belong.
      ads: out.ads.map(({ tiktok, youtube, ...a }) => ({ ...a, headline: a.headline.slice(0, 200), call_to_action: a.call_to_action.slice(0, 80),
        ...(a.platform === 'tiktok' && tiktok ? { tiktok } : {}), ...(a.platform === 'youtube' && youtube ? { youtube } : {}) })),
    }));
    c = await tool(ctx, 'copywriter', 'get_campaign', { campaign_id: ctx.campaignId });
    // Craft's own judge writes down its opinion, silently. Nothing here may slow or stop a campaign.
    await shadowCampaign(ctx.platform.db, learning(), ctx.campaignId, profile.business_type, c.copy_and_briefs.ads)
      .catch((err) => console.error('craft judge: could not record its opinion:', err instanceof Error ? err.message : err));
  }

  if (!c.tracking_plan) {
    const margin = await tool(ctx, 'strategist', 'get_margin_check');
    await generateAndSave(ctx, {
      task: 'tracking_plan', promptVersion: P.VERSIONS.tracking_plan, system: P.trackingSystem(),
      user: [P.TRACKING_TASK, P.section('INTERVIEW', profile), P.section('MARGIN CHECK', margin), P.section('APPROVED OFFER', offer),
        P.section('PLATFORMS', platforms),
        P.section('ADS', c.copy_and_briefs.ads.map((a: any) => ({ hook_id: a.hook_id, platform: a.platform, call_to_action: a.call_to_action }))), ...await adviceSection('tracking')].join('\n\n'),
      schema: TrackingOut,
    }, ({ link_tags, other_platforms, ...plan }) => tool(ctx, 'copywriter', 'save_tracking_plan', {
      campaign_id: ctx.campaignId,
      plan: { ...plan, ...(link_tags ? { link_tags } : {}), ...(other_platforms.length ? { other_platforms: other_platforms.filter((o) => (platforms as string[]).includes(o.platform)) } : {}) },
    }));
  }
}

export const STAGES = { offers: runOffers, angles: runAngles, hooks: runHooks, copy: runCopy } as const;
export type StageName = keyof typeof STAGES;
