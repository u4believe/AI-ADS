import { z } from 'zod';
import { defineTool, Refusal, type ToolContext } from '../gate.ts';
import { benchmarkForBusiness } from '../adresults/benchmarks.ts';
import { learning } from '../services.ts';
import { followupsText } from '../followups.ts';
import { marginCheck, missingRequired, NUMERIC, QUESTION_KEYS, questionsFor, QUESTIONS } from '../interview.ts';

export async function profileOf(ctx: Pick<ToolContext, 'q' | 'caller'>): Promise<Record<string, string | number>> {
  const rows = await ctx.q.all<{ question: string; answer: string }>('SELECT question, answer FROM interview_answers WHERE client_id = ?', [ctx.caller.clientId]);
  const profile: Record<string, string | number> = {};
  for (const r of rows) profile[r.question] = NUMERIC.has(r.question) ? Number(r.answer) : r.answer;
  // The AI's follow-up questions and the owner's answers, in their own words.
  const followUps = await followupsText(ctx.q, ctx.caller.clientId);
  if (followUps) profile.follow_ups = followUps;
  return profile;
}

export const businessTools = [
  defineTool({
    name: 'get_business_profile',
    group: 'business',
    changes: false,
    description:
      'Returns the business record for the business you are working for: what they sell, price, cost, where customers buy, what makes them hesitate, and which interview questions are still unanswered. Call this first, before proposing offers or writing anything. Takes no inputs — the business is identified from the login.',
    input: z.object({}),
    async run(ctx) {
      const profile = await profileOf(ctx);
      return {
        profile,
        unanswered: questionsFor(profile.business_type as string | undefined)
          .filter((q) => !(q.key in profile))
          .map((q) => ({ question: q.key, asks: q.ask, required: q.required })),
      };
    },
  }),

  defineTool({
    name: 'save_interview_answer',
    group: 'business',
    changes: true,
    description:
      'Saves one answer from the business interview, replacing any earlier answer to the same question. Use it only for something the owner actually said — never to store a guess. Money answers (price_ngn, cost_ngn, monthly_ad_budget_ngn) must be plain numbers in naira. converts_where takes every place customers buy, comma-separated (whatsapp, instagram_dm, facebook_messenger, tiktok, website, phone_call, walk_in, lead_form); ad_platforms every platform to advertise on (meta, tiktok, youtube).',
    input: z.object({
      question: z.enum(QUESTION_KEYS).describe('Which interview question this answers.'),
      answer: z.string().trim().min(1).max(2000).describe('The owner\'s answer. For money questions, digits only, e.g. "15000".'),
    }),
    async run(ctx, { question, answer }) {
      let value = answer;
      if (NUMERIC.has(question)) {
        const n = Number(answer.replace(/[,₦\s]/g, ''));
        if (!Number.isFinite(n) || n < 0) throw new Refusal(`${question} must be a number in naira, e.g. "15000". Got "${answer}".`);
        value = String(n);
      }
      const multi = QUESTIONS.find((x) => x.key === question && x.kind === 'multi_choice');
      if (multi) {
        const choices = multi.choices!.map((c) => c.value);
        const chosen = answer.toLowerCase().split(/[,;\n]+/).map((v) => v.trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')).filter(Boolean);
        const unknown = chosen.filter((v) => !choices.includes(v));
        if (!chosen.length) throw new Refusal('Choose at least one.');
        if (unknown.length) throw new Refusal(`Unknown choice${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Use: ${choices.join(', ')}.`);
        value = choices.filter((v) => chosen.includes(v)).join(',');
      } else if (question === 'business_type') {
        value = answer.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        if (!value) throw new Refusal(`${question} must be a short label such as fashion_retail.`);
      }
      await ctx.q.run(
        'INSERT INTO interview_answers (client_id, question, answer) VALUES (?,?,?) ON CONFLICT (client_id, question) DO UPDATE SET answer = excluded.answer, updated_at = now()',
        [ctx.caller.clientId, question, value]);
      if (question === 'business_name') await ctx.q.run('UPDATE businesses SET name = ? WHERE id = ?', [value, ctx.caller.clientId]);
      return { saved: { question, answer: NUMERIC.has(question) ? Number(value) : value } };
    },
  }),

  defineTool({
    name: 'get_margin_check',
    group: 'business',
    changes: false,
    description:
      'Returns the profit on one sale, the most the business can pay in ads to win one customer and still break even, a target that keeps half the margin, and a plain warning when ads are unlikely to pay. When enough real campaigns have been imported for this type of business, also returns what they actually paid per result (similar_businesses_paid). Use it before proposing offers, so no offer costs more per customer than the business earns. Needs price_ngn and cost_ngn answered first.',
    input: z.object({}),
    async run(ctx) {
      const p = await profileOf(ctx);
      const missing = ['price_ngn', 'cost_ngn'].filter((k) => typeof p[k] !== 'number');
      if (missing.length) throw new Refusal(`Cannot check margin yet. The interview is missing: ${missing.join(', ')}. Save those answers first.`);
      const m = marginCheck(p.price_ngn as number, p.cost_ngn as number);
      const b = await benchmarkForBusiness(learning(), p.business_type as string | undefined, p.converts_where as string | undefined);
      if (!b?.costPerResult) return { ...m, similar_businesses_paid: null };
      return {
        ...m,
        // Real results from ads run for businesses of the same type (imported from Ads Manager). Not this business's own.
        similar_businesses_paid: {
          per: b.kindLabel,
          typical_ngn: Math.round(b.costPerResult.median),
          range_ngn: [Math.round(b.costPerResult.low), Math.round(b.costPerResult.high)],
          campaigns: b.campaignsWithResults,
          period: `${b.from} to ${b.to}`,
          above_what_this_business_can_pay: b.costPerResult.median > m.max_cost_per_customer_ngn,
        },
      };
    },
  }),
];

export { missingRequired };
