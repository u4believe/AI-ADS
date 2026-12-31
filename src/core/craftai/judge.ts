/**
 * Craft's own judge, in silent mode: a small model that guesses whether an ad will win, from its words, format and type
 * of business. It runs here and costs nothing. Nothing it says is shown to owners or changes a campaign: its guesses
 * are written down before the result is known, and marked when it is.
 *
 * It learns only from ads with permission for training. One wording in five is never learned from (the test ads), and
 * ads that share an opening always fall on the same side, so repeating a text cannot make it look clever. When an ad's
 * permission is withdrawn, every version that learned from it is deleted.
 */
import { createHash } from 'node:crypto';
import type { Db, Q } from '../db.ts';
import { cleanAds } from '../library/client-details.ts';
import { outcomeOf, type Outcome, type Performance } from '../library/learn.ts';

export const FEATURES_VERSION = 'v1';
/** Fewer judged ads than this, or fewer of either kind, and there is nothing worth learning yet. */
export const MIN_ADS = 30;
export const MIN_EACH = 8;
/** Below this many test ads or settled guesses, a score is luck as much as skill. */
export const MIN_TO_TRUST = 50;

export interface JudgedText { ad_text: string | null; headline?: string | null; format?: string | null; business_type?: string | null }
export type Weights = Record<string, number>;

const TESTS: [string, (all: string, opening: string) => boolean][] = [
  ['opens_with_question', (_, o) => o.includes('?')],
  ['opens_on_problem', (_, o) => /\b(tired|stop|stress\w*|fake|scar\w*|mistake|pain\w*|stolen|theft|break-in|loss|los(e|ing)|worr\w*|nepa|no light|power goes|struggl\w*|problem)\b/i.test(o)],
  ['opens_on_moment', (_, o) => /\b(birthday|wedding|owambe|party|detty|christmas|exam\w*|salary|weekend|pregnan\w*|school|every time|when(ever)?)\b/i.test(o)],
  ['shows_price', (a) => /₦\s?\d|\bN\s?\d{1,3},\d{3}|\b\d{1,3},\d{3}\b|\b\d{2,3}k\b|naira/i.test(a)],
  ['discount', (a) => /price drop|discount|\bsave ₦|% off|slashed|promo/i.test(a)],
  ['free_delivery', (a) => /free (nationwide )?(delivery|shipping)/i.test(a)],
  ['pay_on_delivery', (a) => /pay(ment)? on delivery|pay when/i.test(a)],
  ['urgency', (a) => /limited|hurry|today only|few left|only \d+ (left|slots?|people|women)|order now|don.t miss/i.test(a)],
  ['proof', (a) => /testimonial|reviews?\b|customers|trusted|genuine|original|results?\b/i.test(a)],
  ['checklist', (a) => (a.match(/[✅✔☑•]/gu) ?? []).length >= 3],
  ['many_emoji', (a) => (a.match(/\p{Extended_Pictographic}/gu) ?? []).length >= 8],
  ['pidgin', (a) => /\b(dey|wey|una|abeg|no go|wahala|e don)\b/i.test(a)],
  ['short', (a) => a.length < 200],
  ['long', (a) => a.length > 700],
];

export function featuresOf(ad: JudgedText): string[] {
  const text = (ad.ad_text ?? '').trim();
  const opening = text.slice(0, 140);
  const f = TESTS.filter(([, t]) => t(text, opening)).map(([name]) => name);
  if (ad.format) f.push(`format:${ad.format}`);
  if (ad.business_type) f.push(`type:${ad.business_type}`);
  return f;
}

/** Ads with the same opening count as one wording. */
export function wordingOf(ad: JudgedText): string {
  const s = (ad.ad_text || ad.headline || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return createHash('sha256').update(s).digest('hex').slice(0, 16);
}
/** One wording in five is a test wording, the same ones for ever. */
export const isTest = (wording: string) => parseInt(wording.slice(0, 8), 16) % 5 === 0;

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
export const chance = (w: Weights, features: string[]) => sigmoid(features.reduce((s, f) => s + (w[f] ?? 0), w._base ?? 0));

export interface Example { features: string[]; won: boolean; wording: string }

/** Logistic regression. Repeats of one wording share one vote, and weights are held small because the data is small. */
export function fit(examples: Example[], { ridge = 1, steps = 1500, rate = 0.3 } = {}): Weights {
  const repeats = new Map<string, number>();
  for (const e of examples) repeats.set(e.wording, (repeats.get(e.wording) ?? 0) + 1);
  const total = repeats.size || 1;
  const w: Weights = { _base: 0 };
  for (const e of examples) for (const f of e.features) w[f] = 0;
  for (let i = 0; i < steps; i++) {
    const g: Weights = {};
    for (const e of examples) {
      const err = (chance(w, e.features) - (e.won ? 1 : 0)) / repeats.get(e.wording)!;
      g._base = (g._base ?? 0) + err;
      for (const f of e.features) g[f] = (g[f] ?? 0) + err;
    }
    for (const f of Object.keys(w)) w[f]! -= (rate * ((g[f] ?? 0) + (f === '_base' ? 0 : ridge * w[f]!))) / total;
  }
  for (const f of Object.keys(w)) w[f] = Math.round(w[f]! * 10_000) / 10_000;
  return w;
}

export interface Score {
  ads: number;
  /** How many calls were right: the judge's, and the plain guess (always the commoner result). */
  right: number;
  plainRight: number;
  /** Average squared miss, lower is better: rewards being sure only when right. */
  miss: number | null;
  plainMiss: number | null;
}
export function scoreOf(guesses: { chance: number; usual: number; won: boolean }[]): Score {
  const n = guesses.length;
  const avg = (f: (g: (typeof guesses)[number]) => number) => (n ? Math.round((guesses.reduce((s, g) => s + f(g), 0) / n) * 1000) / 1000 : null);
  const hit = (p: number, won: boolean) => (p >= 0.5) === won;
  return {
    ads: n, right: guesses.filter((g) => hit(g.chance, g.won)).length, plainRight: guesses.filter((g) => hit(g.usual, g.won)).length,
    miss: avg((g) => (g.chance - (g.won ? 1 : 0)) ** 2), plainMiss: avg((g) => (g.usual - (g.won ? 1 : 0)) ** 2),
  };
}

interface AdRow extends JudgedText { id: string; permission: string; performance: Performance | null; started_on: string | null; last_seen_running: string | null; stopped_on: string | null }
interface JudgedAd extends AdRow { outcome: Outcome; wording: string }
export interface JudgeModel { id: string; weights: Weights; ad_ids: string[]; wordings: string[]; trained_on: number; test: Score; data_key: string }

/** Only ads with real results count: how long a public ad ran is a hint, not a result. Only their cleaned, checked words are read. */
async function realAds(db: Q): Promise<JudgedAd[]> {
  const rows = await db.all<AdRow>(
    `SELECT id, clean_text AS ad_text, clean_headline AS headline, format, business_type, permission, performance, to_char(started_on, 'YYYY-MM-DD') AS started_on,
            to_char(last_seen_running, 'YYYY-MM-DD') AS last_seen_running, to_char(stopped_on, 'YYYY-MM-DD') AS stopped_on
     FROM library_ads WHERE performance IS NOT NULL AND permission IN ('patterns', 'training') AND words_checked AND COALESCE(clean_text, clean_headline, '') <> '' ORDER BY id`);
  return rows.map((a) => ({ ...a, outcome: outcomeOf(a), wording: wordingOf(a) }));
}

export async function currentJudge(db: Q): Promise<JudgeModel | null> {
  return (await db.one<JudgeModel>('SELECT * FROM judge_models WHERE features = ? ORDER BY id DESC LIMIT 1', [FEATURES_VERSION])) ?? null;
}

export interface JudgeRun {
  model: JudgeModel | null;
  trained: boolean;
  /** Why there is no judge yet, or why it did not learn again. */
  note: string;
  usable: { ads: number; winners: number; losers: number };
  newGuesses: number;
  settled: number;
}

/**
 * One round, run daily: guess on ads the current version has not learned from, mark earlier guesses whose result is now
 * known, then learn again if the evidence changed. Guessing comes first, so a new ad is always a fair test.
 */
export async function runJudge(db: Db): Promise<JudgeRun> {
  await cleanAds(db);
  const ads = await realAds(db);
  let model = await currentJudge(db);
  let newGuesses = 0;
  let settled = 0;

  if (model) {
    const learned = new Set(model.ad_ids);
    const wordings = new Set(model.wordings);
    const usual = chance({ _base: model.weights._usual ?? 0 }, []);
    for (const a of ads) {
      if (learned.has(a.id) || isTest(a.wording)) continue; // the test ads have their own score
      if (a.outcome === 'unproven' && a.stopped_on) continue; // it stopped without a clear result, so there will be nothing to check
      newGuesses += await db.run(
        'INSERT INTO judge_predictions (ad_id, model_id, win_chance, usual_chance, seen_wording) VALUES (?,?,?,?,?) ON CONFLICT (ad_id) DO NOTHING',
        [a.id, model.id, chance(model.weights, featuresOf(a)), usual, wordings.has(a.wording)]);
    }
  }
  for (const a of ads) {
    // A verdict can still move while an ad runs, so the mark follows it.
    if (a.outcome === 'unproven') continue;
    settled += await db.run('UPDATE judge_predictions SET outcome = ?, settled_at = now() WHERE ad_id = ? AND outcome IS DISTINCT FROM ?', [a.outcome, a.id, a.outcome]);
  }

  const judged = ads.filter((a) => a.permission === 'training' && a.outcome !== 'unproven');
  const example = (a: JudgedAd): Example => ({ features: featuresOf(a), won: a.outcome === 'winner', wording: a.wording });
  const learn = judged.filter((a) => !isTest(a.wording));
  const winners = learn.filter((a) => a.outcome === 'winner').length;
  const usable = { ads: learn.length, winners, losers: learn.length - winners };
  if (usable.ads < MIN_ADS || Math.min(usable.winners, usable.losers) < MIN_EACH) {
    return { model, trained: false, usable, newGuesses, settled, note: `Not enough to learn from: it needs ${MIN_ADS} ads with a clear result and permission for training, at least ${MIN_EACH} of them winners and ${MIN_EACH} losers. There are ${usable.ads} (${usable.winners} winners, ${usable.losers} losers).` };
  }
  const key = createHash('sha256').update(FEATURES_VERSION + judged.map((a) => `${a.id}:${a.outcome}:${a.wording}:${a.format}:${a.business_type}`).join('|')).digest('hex');
  if (model?.data_key === key) return { model, trained: false, usable, newGuesses, settled, note: 'Nothing new to learn since the last version.' };

  const examples = learn.map(example);
  const weights = fit(examples);
  weights._usual = fit(examples.map((e) => ({ ...e, features: [] })))._base!; // the plain guess: how often ads win at all
  const usual = chance({ _base: weights._usual }, []);
  const test = scoreOf(judged.filter((a) => isTest(a.wording)).map((a) => ({ chance: chance(weights, featuresOf(a)), usual, won: a.outcome === 'winner' })));
  await db.run('INSERT INTO judge_models (features, weights, data_key, ad_ids, wordings, trained_on, test) VALUES (?,?::jsonb,?,?::jsonb,?::jsonb,?,?::jsonb)',
    [FEATURES_VERSION, JSON.stringify(weights), key, JSON.stringify(learn.map((a) => a.id)), JSON.stringify([...new Set(learn.map((a) => a.wording))]), learn.length, JSON.stringify(test)]);
  model = await currentJudge(db);
  return { model, trained: true, usable, newGuesses, settled, note: `Learned from ${learn.length} ads.` };
}

/** Every version that learned from these ads is deleted. The next daily run learns again without them. */
export async function forgetInJudge(q: Q, adIds: string[]): Promise<void> {
  for (const id of adIds) await q.run('DELETE FROM judge_models WHERE ad_ids @> ?::jsonb', [JSON.stringify([id])]);
}

/** How its guesses on ads it had never seen turned out. Ads that repeat a wording it learned are left out: too easy. */
export async function guessScore(db: Q): Promise<Score & { waiting: number }> {
  const rows = await db.all<{ win_chance: number; usual_chance: number; outcome: string | null; seen_wording: boolean }>('SELECT win_chance, usual_chance, outcome, seen_wording FROM judge_predictions');
  const done = rows.filter((r) => r.outcome && !r.seen_wording);
  return { ...scoreOf(done.map((r) => ({ chance: r.win_chance, usual: r.usual_chance, won: r.outcome === 'winner' }))), waiting: rows.filter((r) => !r.outcome).length };
}

/** Its silent opinion on a finished campaign's ads, beside the Critic's score of the same hooks. */
export async function shadowCampaign(core: Db, learningDb: Q, campaignId: string, businessType: string | null, ads: { hook_id: string; platform: string; primary_text: string; headline: string; video_script?: unknown[] }[]): Promise<number> {
  const model = await currentJudge(learningDb);
  if (!model) return 0;
  let n = 0;
  for (const a of ads) {
    const c = chance(model.weights, featuresOf({ ad_text: a.primary_text, headline: a.headline, format: a.video_script?.length ? 'video' : null, business_type: businessType }));
    n += await core.run(
      `INSERT INTO judge_shadow (hook_id, campaign_id, platform, win_chance, critic_score, model_id)
       SELECT h.id, h.campaign_id, ?, ?, h.critic_score, ? FROM hooks h WHERE h.id = ? AND h.campaign_id = ? ON CONFLICT (hook_id, platform) DO NOTHING`,
      [a.platform, c, model.id, a.hook_id, campaignId]);
  }
  return n;
}
