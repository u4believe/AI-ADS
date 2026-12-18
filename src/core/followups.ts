/**
 * AI follow-up questions: after the standard interview, the AI reads a business's answers and asks up to three
 * questions specific to it (which product to lead with, warranties, instalments, licences, seasons…). The answers
 * join the business profile (profileOf → follow_ups), so offers, angles, hooks and ads all use them.
 *
 * The questions are paid for by Craft's internal account: owners answer them before they have a plan. A business can
 * ask for new questions at most MAX_ROUNDS times, so this cannot become a free AI tap.
 */
import { z } from 'zod';
import type { Gateway } from './ai/gateway.ts';
import type { Db, Q } from './db.ts';
import * as P from './pipeline/prompts.ts';
import { answerLabel, questionsFor } from './interview.ts';

export const MAX_ROUNDS = 3;
/** Craft's own account (as in src/core/library/analyze.ts): onboarding questions are on Craft. */
const INTERNAL_CLIENT = 'craft_internal';
/** A request older than this is treated as stuck (no worker running): the owner is offered to go on without it. */
const STUCK_MINUTES = 3;

export const FollowupOut = z.object({
  questions: z.array(z.object({ question: z.string(), why: z.string() })).max(3),
});

export interface Followup { id: number; question: string; why: string | null; answer: string | null; skipped: boolean }

/** Where a business stands: not asked yet, being prepared, questions to answer, or finished. */
export type FollowupState =
  | { status: 'none' }
  | { status: 'preparing'; stuck: boolean }
  | { status: 'ask'; next: Followup; done: number; total: number }
  | { status: 'finished' };

/** The latest round's questions, in order. */
export async function currentFollowups(q: Q, clientId: string): Promise<Followup[]> {
  return q.all<Followup>(
    `SELECT id, question, why, answer, skipped FROM interview_followups
      WHERE client_id = ? AND round = (SELECT MAX(round) FROM interview_followups WHERE client_id = ?) ORDER BY position`, [clientId, clientId]);
}

export async function followupState(db: Db, clientId: string): Promise<FollowupState> {
  const job = await db.one<{ status: string; stuck: boolean }>(
    `SELECT status, created_at < now() - make_interval(mins => ${STUCK_MINUTES}) AS stuck FROM jobs
      WHERE client_id = ? AND stage = 'interview_followup' ORDER BY id DESC LIMIT 1`, [clientId]);
  if (job && (job.status === 'queued' || job.status === 'running')) return { status: 'preparing', stuck: job.stuck };
  if (!job) return { status: 'none' };
  const list = await currentFollowups(db, clientId);
  const next = list.find((f) => f.answer === null && !f.skipped);
  if (next) return { status: 'ask', next, done: list.filter((f) => f.answer !== null || f.skipped).length, total: list.length };
  return { status: 'finished' };
}

/** Queues the questions for a business (once at a time, at most MAX_ROUNDS times). Returns false when no more are allowed. */
export async function requestFollowups(db: Db, clientId: string): Promise<boolean> {
  return db.tx(async (q) => {
    await q.one('SELECT id FROM businesses WHERE id = ? FOR UPDATE', [clientId]);
    if (await q.one("SELECT 1 FROM jobs WHERE client_id = ? AND stage = 'interview_followup' AND status IN ('queued', 'running')", [clientId])) return true;
    const rounds = await q.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM jobs WHERE client_id = ? AND stage = 'interview_followup'", [clientId]);
    if (rounds!.n >= MAX_ROUNDS) return false;
    await q.run("INSERT INTO jobs (client_id, campaign_id, stage, requested_by) VALUES (?, NULL, 'interview_followup', 'owner')", [clientId]);
    return true;
  });
}

/** The answers so far as the AI should read them: each question in its own words, with the answer. */
async function answersFor(q: Q, clientId: string): Promise<{ question: string; answer: string }[]> {
  const rows = await q.all<{ question: string; answer: string }>('SELECT question, answer FROM interview_answers WHERE client_id = ?', [clientId]);
  const byKey = new Map(rows.map((r) => [r.question, r.answer]));
  const type = byKey.get('business_type');
  return questionsFor(type).filter((x) => byKey.has(x.key)).map((x) => ({ question: x.ask, answer: answerLabel(x, byKey.get(x.key)) }));
}

/** Run by the worker: asks the AI for the questions and saves them as a new round. */
export async function generateFollowups(db: Db, gateway: Gateway, clientId: string): Promise<number> {
  const answers = await answersFor(db, clientId);
  const earlier = await db.all<{ question: string; answer: string | null }>('SELECT question, answer FROM interview_followups WHERE client_id = ? ORDER BY round, position', [clientId]);
  const out = await gateway.generate({
    clientId: INTERNAL_CLIENT, task: 'interview_followup', promptVersion: P.VERSIONS.interview_followup,
    system: P.followupSystem(),
    user: [P.FOLLOWUP_TASK, P.section('ANSWERS', answers), ...(earlier.length ? [P.section('ALREADY ASKED (do not repeat)', earlier)] : [])].join('\n\n'),
    schema: FollowupOut, maxTokens: 4000,
  });
  const questions = out.questions
    .map((x) => ({ question: x.question.trim().slice(0, 300), why: x.why.trim().slice(0, 300) }))
    // Never asks for secrets, whatever the model wrote.
    .filter((x) => x.question.length >= 8 && !/\b(password|pin|bvn|nin|card number|cvv|otp|account number)\b/i.test(x.question))
    .slice(0, 3);
  await db.tx(async (q) => {
    const round = (await q.one<{ r: number }>('SELECT COALESCE(MAX(round), 0) + 1 AS r FROM interview_followups WHERE client_id = ?', [clientId]))!.r;
    for (const [i, x] of questions.entries()) {
      await q.run('INSERT INTO interview_followups (client_id, round, position, question, why) VALUES (?,?,?,?,?)', [clientId, round, i + 1, x.question, x.why || null]);
    }
  });
  return questions.length;
}

/** Saves the owner's answer (or a skip) to one of their own follow-up questions. */
export async function answerFollowup(db: Db, clientId: string, id: number, answer: string | null): Promise<void> {
  const text = answer?.trim().slice(0, 2000) || null;
  const changed = await db.run(
    'UPDATE interview_followups SET answer = ?, skipped = ?, answered_at = now() WHERE id = ? AND client_id = ?', [text, text === null, id, clientId]);
  if (!changed) throw new Error('No such question for this business.');
}

/** Skips every question still open in the latest round. */
export async function skipRemaining(db: Db, clientId: string): Promise<void> {
  await db.run(`UPDATE interview_followups SET skipped = true, answered_at = now()
     WHERE client_id = ? AND answer IS NULL AND NOT skipped AND round = (SELECT MAX(round) FROM interview_followups WHERE client_id = ?)`, [clientId, clientId]);
  // A request still waiting (e.g. no worker running) is dropped, so the owner is not sent back to it.
  await db.run("UPDATE jobs SET status = 'done', owner_message = 'Skipped by the owner.', updated_at = now() WHERE client_id = ? AND stage = 'interview_followup' AND status = 'queued'", [clientId]);
}

/** Every answered follow-up, as one block of text for the business profile. */
export async function followupsText(q: Q, clientId: string): Promise<string | null> {
  const rows = await q.all<{ question: string; answer: string }>(
    'SELECT question, answer FROM interview_followups WHERE client_id = ? AND answer IS NOT NULL ORDER BY round, position', [clientId]);
  return rows.length ? rows.map((r) => `Q: ${r.question}\nA: ${r.answer}`).join('\n\n') : null;
}
