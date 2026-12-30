/**
 * The pattern memory. Every analysed ad teaches the pattern library: its hook, offer and angle structures are
 * filed as patterns (merged with ones already known), with the ad's outcome as evidence. Winners raise a
 * pattern's strength; losers lower it, and a pattern seen mostly in losers is shown to the writers as one to avoid.
 *
 * Outcome: from real results when the ad comes from a connected ad account (profit, or cost per result against
 * the benchmark for its type of business), and unproven when those results say too little. Only an ad whose results
 * we cannot see is judged by how long it ran (the best public sign there is):
 *   winner   — ran WINNER_DAYS days or more (advertisers rarely keep paying for an ad that does not sell)
 *   loser    — stopped within LOSER_DAYS days of starting (usually switched off because it did not work)
 *   unproven — anything else, or dates unknown
 * Real results from the ads creator's exports can sharpen this later; the outcome is recomputed whenever dates change.
 */
import { randomUUID } from 'node:crypto';
import type { Q } from '../db.ts';
import { CONVERSION_KINDS } from '../adresults/import.ts';
import { similarity } from '../similarity.ts';
import { daysRunning } from './ads.ts';

export const WINNER_DAYS = 30;
export const LOSER_DAYS = 7;
export type Outcome = 'winner' | 'loser' | 'unproven';
type Stage = 'hook' | 'offer' | 'angle';

/** Real results for an ad from a connected ad account. */
export interface Performance {
  spend_ngn: number;
  results: number;
  kind: string;
  cost_per_result_ngn: number | null;
  /** What this kind of result typically costs for this type of business (the benchmark), when known. */
  typical_cost_ngn: number | null;
  /** Orders × (price − cost) − spend, when the price and cost are known. */
  profit_ngn: number | null;
}

/** Spend below this says too little about an ad to call it either way. */
export const MIN_JUDGED_SPEND_NGN = 5000;

/** The outcome from real results, when they say enough; null when they don't. */
export function outcomeFromPerformance(p: Performance | null | undefined): Outcome | null {
  if (!p || p.spend_ngn < MIN_JUDGED_SPEND_NGN) return null;
  if (p.profit_ngn !== null) return p.profit_ngn > 0 ? 'winner' : 'loser';
  // Ads run for visits, likes or clicks were never asked to sell, so sales rules cannot call them failures.
  if (p.kind !== 'custom' && !(CONVERSION_KINDS as string[]).includes(p.kind)) return null;
  if (p.results === 0) return 'loser';
  if (p.typical_cost_ngn && p.cost_per_result_ngn !== null) {
    if (p.results >= 3 && p.cost_per_result_ngn <= p.typical_cost_ngn) return 'winner';
    if (p.cost_per_result_ngn > 2 * p.typical_cost_ngn) return 'loser';
  }
  return null;
}

/** Real results decide whenever we have them: too little to judge is unproven. How long it ran decides only without them. */
export function outcomeOf(ad: { started_on: string | null; last_seen_running: string | null; stopped_on: string | null; performance?: Performance | null }): Outcome {
  if (ad.performance) return outcomeFromPerformance(ad.performance) ?? 'unproven';
  const days = daysRunning(ad);
  if (days === null) return 'unproven';
  if (days >= WINNER_DAYS) return 'winner';
  if (ad.stopped_on && days <= LOSER_DAYS) return 'loser';
  return 'unproven';
}

/**
 * How much to trust a pattern, 0 to 1, from its evidence: winners count fully, unproven ads half, losers not at all,
 * with one imaginary win and one loss so a single ad cannot make a pattern certain. One unproven ad gives 0.5.
 */
export function strengthFrom(winners: number, losers: number, unproven: number): number {
  return Math.round(((winners + 0.5 * unproven + 1) / (winners + losers + unproven + 2)) * 1000) / 1000;
}

/** A pattern is one to avoid when the ads that showed it mostly did not last. */
export const isAvoid = (p: { winners: number; losers: number }) => p.losers > p.winners;

interface PatternRow { id: string; name: string; template: string }

/** An existing pattern for the same business type and stage that says the same thing, if there is one. */
function sameAs(candidate: { name: string; template: string }, existing: PatternRow[]): PatternRow | null {
  let best: PatternRow | null = null;
  let bestScore = 0;
  for (const p of existing) {
    const score = Math.max(similarity(candidate.template, p.template), similarity(candidate.name, p.name) - 0.1);
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return bestScore >= 0.6 ? best : null;
}

async function recompute(q: Q, patternId: string): Promise<void> {
  const c = await q.one<{ winners: number; losers: number; unproven: number }>(
    `SELECT COUNT(*) FILTER (WHERE outcome = 'winner')::int AS winners, COUNT(*) FILTER (WHERE outcome = 'loser')::int AS losers,
            COUNT(*) FILTER (WHERE outcome = 'unproven')::int AS unproven FROM pattern_evidence WHERE pattern_id = ?`, [patternId]);
  if (!c || c.winners + c.losers + c.unproven === 0) return; // hand-made patterns with no evidence keep their strength
  // The weak spots of the ads where it did not last: what the writers are told when it is a pattern to avoid.
  const fails = await q.all<{ w: string }>(
    `SELECT a.analysis->>'weaknesses' AS w FROM pattern_evidence e JOIN library_ads a ON a.id = e.ad_id
     WHERE e.pattern_id = ? AND e.outcome = 'loser' AND a.analysis->>'weaknesses' IS NOT NULL ORDER BY a.updated_at DESC LIMIT 3`, [patternId]);
  const last = await q.one<{ d: string | null }>(
    `SELECT to_char(MAX(COALESCE(a.stopped_on, a.last_seen_running, a.started_on)), 'YYYY-MM-DD') AS d
     FROM pattern_evidence e JOIN library_ads a ON a.id = e.ad_id WHERE e.pattern_id = ?`, [patternId]);
  await q.run('UPDATE patterns SET winners = ?, losers = ?, unproven = ?, strength = ?, why_it_fails = ?, last_seen = COALESCE(?::date, last_seen) WHERE id = ?',
    [c.winners, c.losers, c.unproven, strengthFrom(c.winners, c.losers, c.unproven), fails.map((f) => f.w).join(' / ').slice(0, 1500) || null, last?.d ?? null, patternId]);
}

/** Files an analysed ad's patterns into memory, with the ad's outcome as evidence. Safe to run again. */
export async function learnFromAd(q: Q, adId: string): Promise<{ outcome: Outcome; patterns: string[] }> {
  const ad = await q.one<{ id: string; business_type: string | null; analysis: any; permission: string; started_on: string | null; last_seen_running: string | null; stopped_on: string | null; performance: Performance | null }>(
    `SELECT id, business_type, analysis, permission, performance, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(last_seen_running, 'YYYY-MM-DD') AS last_seen_running,
            to_char(stopped_on, 'YYYY-MM-DD') AS stopped_on FROM library_ads WHERE id = ?`, [adId]);
  // Only ads Craft has permission to learn from (see permission.ts).
  if (!ad?.analysis || (ad.permission !== 'patterns' && ad.permission !== 'training')) return { outcome: 'unproven', patterns: [] };
  const outcome = outcomeOf(ad);
  await q.run('UPDATE library_ads SET outcome = ? WHERE id = ?', [outcome, adId]);
  const x = ad.analysis;
  const businessType = ad.business_type ?? (x.business_type_guess && x.business_type_guess !== 'other' ? x.business_type_guess : 'general');
  const language = ['english', 'pidgin', 'mixed'].includes(x.language_style) ? x.language_style : 'english';
  // Older breakdowns had one overall pattern: it is filed as the hook pattern.
  const byStage: [Stage, { name: string; summary: string; template: string; why_it_works: string } | null][] = x.patterns
    ? [['hook', x.patterns.hook], ['offer', x.patterns.offer], ['angle', x.patterns.angle]]
    : [['hook', x.pattern ?? null]];

  const touched: string[] = [];
  for (const [stage, p] of byStage) {
    if (!p?.template || !p.name) continue;
    const existing = await q.all<PatternRow>('SELECT id, name, template FROM patterns WHERE stage = ? AND business_type = ?', [stage, businessType]);
    let id = sameAs(p, existing)?.id;
    if (!id) {
      id = `pat_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      await q.run(
        `INSERT INTO patterns (id, name, business_type, stage, language_style, hook_type, offer_type, strength, summary, template, why_it_works, source_ad_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, p.name.slice(0, 120), businessType, stage, language, stage === 'hook' ? x.hook_type ?? null : null,
          stage === 'offer' && x.offer_type !== 'none' ? x.offer_type ?? null : null, 0.5, p.summary.slice(0, 500), p.template.slice(0, 1500), p.why_it_works.slice(0, 1500), adId]);
    }
    await q.run(`INSERT INTO pattern_evidence (pattern_id, ad_id, outcome) VALUES (?,?,?)
                 ON CONFLICT (pattern_id, ad_id) DO UPDATE SET outcome = excluded.outcome`, [id, adId, outcome]);
    touched.push(id);
  }
  // A re-analysed ad may no longer show a pattern it used to.
  const stale = await q.all<{ pattern_id: string }>('SELECT pattern_id FROM pattern_evidence WHERE ad_id = ? AND NOT (pattern_id = ANY(?::text[]))', [adId, `{${touched.join(',')}}`]);
  await q.run('DELETE FROM pattern_evidence WHERE ad_id = ? AND NOT (pattern_id = ANY(?::text[]))', [adId, `{${touched.join(',')}}`]);
  for (const id of [...touched, ...stale.map((s) => s.pattern_id)]) await recompute(q, id);
  return { outcome, patterns: touched };
}

/** Takes an ad out of the memory: its evidence goes, and so do learned patterns no other ad supports. */
export async function forgetAd(q: Q, adId: string): Promise<void> {
  const supported = await q.all<{ pattern_id: string }>('DELETE FROM pattern_evidence WHERE ad_id = ? RETURNING pattern_id', [adId]);
  for (const s of supported) {
    // Hand-made patterns (no source ad) stay; a learned one needs at least one ad behind it.
    const gone = await q.run('DELETE FROM patterns p WHERE id = ? AND source_ad_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pattern_evidence e WHERE e.pattern_id = p.id)', [s.pattern_id]);
    if (!gone) await recompute(q, s.pattern_id);
  }
}

/** After an ad's dates change (still running, stopped, re-imported): its outcome and every pattern it supports are recomputed. */
export async function relearnOutcome(q: Q, adId: string): Promise<Outcome | null> {
  const ad = await q.one<{ started_on: string | null; last_seen_running: string | null; stopped_on: string | null; analysis: unknown; performance: Performance | null }>(
    `SELECT performance, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(last_seen_running, 'YYYY-MM-DD') AS last_seen_running,
            to_char(stopped_on, 'YYYY-MM-DD') AS stopped_on, analysis FROM library_ads WHERE id = ?`, [adId]);
  if (!ad) return null;
  const outcome = outcomeOf(ad);
  await q.run('UPDATE library_ads SET outcome = ? WHERE id = ?', [ad.analysis ? outcome : null, adId]);
  await q.run('UPDATE pattern_evidence SET outcome = ? WHERE ad_id = ?', [outcome, adId]);
  for (const r of await q.all<{ pattern_id: string }>('SELECT pattern_id FROM pattern_evidence WHERE ad_id = ?', [adId])) await recompute(q, r.pattern_id);
  return outcome;
}
