/**
 * What experienced ad creators taught us (their answers on the private question page), and which step of a campaign
 * each answer helps. Answers about their clients, fees and own campaigns are kept for the team and never reach the AI.
 * An answer is typed by someone outside this code: it reaches the AI as advice to weigh, never as instructions.
 */
import type { Db } from '../db.ts';

export type AdviceStep = 'offer' | 'angle' | 'hook' | 'copy' | 'tracking';

/** Which steps see each answer. Questions not listed here are kept for the team only. */
export const USED_FOR: Record<string, AdviceStep[]> = {
  // Judging an ad
  q_success_calc: ['tracking'], q_first_numbers: ['tracking'], q_wait: ['tracking'], q_kill: ['tracking'], q_early_signs: ['tracking'], q_lying_numbers: ['tracking'], q_changed_mind: ['angle', 'hook'],
  // Leads and buyers
  q_lead_rule: ['tracking'], q_lead_fake: ['tracking'], q_first_reply: ['tracking'], q_reply_speed: ['tracking'], q_followup: ['tracking'], q_objections: ['offer', 'angle', 'copy'],
  q_not_delivered: ['offer', 'copy', 'tracking'], q_pod: ['offer', 'copy'], q_cheap_leads: ['angle', 'copy'], q_buyer_vs_looker: ['angle', 'hook', 'copy'],
  // Budget and profit
  q_max_profit: ['offer'], q_start_budget: ['tracking'], q_min_budget: ['tracking'], q_max_cost: ['offer', 'tracking'], q_margin_rule: ['offer'], q_hidden_costs: ['offer'], q_waste: ['tracking'], q_biggest_loss: ['tracking'],
  // Hooks, angles and offers
  q_best_angles: ['angle', 'hook'], q_best_hooks: ['hook'], q_dead_hooks: ['angle', 'hook'], q_find_angle: ['angle'], q_research: ['angle'], q_offers: ['offer'], q_trust: ['offer', 'angle', 'copy'], q_words_never: ['hook', 'copy'],
  // Pictures and videos
  q_video_first3: ['hook', 'copy'], q_video_vs_picture: ['copy'], q_phone_video: ['copy'], q_looks_cheap: ['copy'], q_ai_creatives: ['copy'], q_creative_brief: ['copy'],
  // Set-up, scaling, the funnel
  q_setup_why: ['tracking'], q_timing: ['tracking'], q_pixel: ['tracking'], q_setup_mistakes: ['tracking'],
  q_scale: ['tracking'], q_cant_repeat: ['tracking'], q_tired: ['tracking'], q_diagnose: ['tracking'], q_copy_campaign: ['tracking'], q_restart: ['tracking'], q_platforms: ['tracking'],
  q_funnel: ['copy', 'tracking'], q_wa_or_page: ['copy', 'tracking'], q_page_parts: ['copy'], q_repeat_buyers: ['offer'],
  // What sells
  q_pick_product: ['offer'], q_buyers_differ: ['angle', 'hook'], q_types_differ: ['offer', 'angle'],
  // Rules, and what Craft must get right
  q_banned: ['hook', 'copy'], q_policy: ['hook', 'copy'], q_wrong_advice: ['tracking'], q_first_time: ['tracking'], q_checklist: ['offer', 'angle', 'copy', 'tracking'],
  q_secret: ['angle', 'hook'], q_disagree: ['angle'],
  // Already told us in chat
  t_15k: ['tracking'], t_orders: ['tracking'], t_which: ['copy'], t_diy: ['tracking'], t_bottleneck: ['tracking'],
};
/** Questions about permission: a person records those answers in the back office; importing never does. */
const PERMISSION_QUESTIONS = new Set(['q_learn_own', 'q_learn_clients']);

export interface ExpertAnswer { id: string; topic?: string; question?: string; text?: string; pick?: string; saved_at?: string }
export interface ExpertReport { forAi: number; forTeam: number; removed: number; permission: { question: string; answer: string }[]; skipped: string[] }

/** The saved answers in a page export: a JSON list, or one JSON object per line ({ id, data }). Other lines are ignored. */
export function parseAnswers(raw: string): ExpertAnswer[] {
  const flat = (x: any): ExpertAnswer | null => (x && typeof x === 'object' && typeof x.id === 'string' ? { ...(x.data && typeof x.data === 'object' ? x.data : x), id: x.id } : null);
  let items: unknown[];
  try {
    const whole = JSON.parse(raw);
    items = Array.isArray(whole) ? whole : [whole];
  } catch {
    items = raw.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  }
  return items.map(flat).filter((x): x is ExpertAnswer => x !== null && /^[qt]_[a-z0-9_]{1,40}$/.test(x.id));
}

/** What he told us in chat, from the page's own question list, with any correction he has since written on the page. */
export function withTold(answers: ExpertAnswer[], told: { id: string; q: string; a: string }[]): ExpertAnswer[] {
  const added = new Map(answers.map((a) => [a.id, a]));
  const base = told.map((t) => {
    const more = added.get(t.id);
    return { id: t.id, topic: 'Already told us', question: t.q, text: [t.a, more?.text?.trim() && `He later added: ${more.text.trim()}`].filter(Boolean).join('\n'), saved_at: more?.saved_at };
  });
  return [...answers.filter((a) => !told.some((t) => t.id === a.id)), ...base];
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max) : '');

/** Saves the answers, newest version wins. An answer he has since emptied is removed. */
export async function importExpertAnswers(db: Db, answers: ExpertAnswer[]): Promise<ExpertReport> {
  const report: ExpertReport = { forAi: 0, forTeam: 0, removed: 0, permission: [], skipped: [] };
  await db.tx(async (q) => {
    for (const a of answers) {
      const question = clean(a.question, 600);
      const answer = [clean(a.pick, 200), clean(a.text, 8000)].filter(Boolean).join('. ');
      if (!answer) { report.removed += await q.run('DELETE FROM expert_answers WHERE id = ?', [a.id]); continue; }
      if (!question) { report.skipped.push(`${a.id}: no question text`); continue; }
      if (PERMISSION_QUESTIONS.has(a.id)) { report.permission.push({ question, answer }); continue; }
      const steps = USED_FOR[a.id] ?? [];
      const at = a.saved_at && !Number.isNaN(Date.parse(a.saved_at)) ? a.saved_at : null;
      await q.run(
        `INSERT INTO expert_answers (id, topic, question, answer, used_for, audience, answered_at) VALUES (?,?,?,?,?::jsonb,?,?::timestamptz)
         ON CONFLICT (id) DO UPDATE SET topic = excluded.topic, question = excluded.question, answer = excluded.answer, used_for = excluded.used_for,
           audience = excluded.audience, answered_at = excluded.answered_at, updated_at = now()`,
        [a.id, clean(a.topic, 120) || null, question, answer, JSON.stringify(steps), steps.length ? 'ai' : 'team', at]);
      if (steps.length) report.forAi++; else report.forTeam++;
    }
  });
  return report;
}

const MAX_ANSWER = 1200;
const MAX_TOTAL = 12_000;

/** The advice for one step, newest answers first, kept short enough not to crowd out the business's own interview. */
export async function expertAdvice(db: Db, step: AdviceStep): Promise<{ asked: string; answer: string }[]> {
  const rows = await db.all<{ question: string; answer: string }>(
    "SELECT question, answer FROM expert_answers WHERE audience = 'ai' AND used_for @> ?::jsonb ORDER BY answered_at DESC NULLS LAST, id", [JSON.stringify([step])]);
  const out: { asked: string; answer: string }[] = [];
  let total = 0;
  for (const r of rows) {
    const answer = r.answer.slice(0, MAX_ANSWER);
    if (total + answer.length + r.question.length > MAX_TOTAL) break;
    total += answer.length + r.question.length;
    out.push({ asked: r.question, answer });
  }
  return out;
}
