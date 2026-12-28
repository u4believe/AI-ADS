import type { Q } from './db.ts';

export interface Usage {
  plan: string | null;
  status: string | null;
  /** true when the plan is paid up and inside its billing period. */
  active: boolean;
  period_end: string | null;
  ai_cap_usd_micro: number;
  ai_used_usd_micro: number;
  ai_left_usd_micro: number;
}

const RENEWAL_GRACE_MS = 3 * 86_400_000;

/**
 * Paid plans are switched off while Craft is being tested (AIADS_PLANS=on brings them back). Every business then works
 * on a free "testing" plan, still with a monthly AI allowance (AIADS_TEST_AI_CAP_USD, default $20) so one runaway loop
 * or curious tester cannot run up a large AI bill.
 */
export const plansEnabled = () => process.env.AIADS_PLANS === 'on';
const testCapMicro = () => {
  const usd = Number(process.env.AIADS_TEST_AI_CAP_USD ?? 20);
  return Math.round((Number.isFinite(usd) && usd > 0 ? usd : 20) * 1_000_000);
};

/** The business's plan and how much of this period's AI allowance is spent. Spend is read from the ledger. */
export async function usageFor(q: Q, clientId: string): Promise<Usage> {
  if (!plansEnabled() && clientId !== 'craft_internal') return testingUsage(q, clientId);
  // renews: Paystack will charge again. Its monthly date can fall up to 3 days after the 30-day period, so a renewing
  // plan keeps working through that gap instead of lapsing the day before the card is charged.
  const sub = await q.one<{ plan_code: string; status: string; period_start: Date; period_end: Date; cap: number; renews: boolean }>(
    `SELECT s.plan_code, s.status, s.period_start, s.period_end, p.ai_cap_usd_micro AS cap,
            EXISTS (SELECT 1 FROM paystack_subscriptions ps WHERE ps.customer_code = s.paystack_customer_code AND ps.status = 'active') AS renews
       FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.client_id = ?`,
    [clientId],
  );
  if (!sub) return { plan: null, status: null, active: false, period_end: null, ai_cap_usd_micro: 0, ai_used_usd_micro: 0, ai_left_usd_micro: 0 };
  const spent = await q.one<{ used: number }>(
    "SELECT COALESCE(SUM(e.amount), 0)::bigint AS used FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id " +
    "WHERE t.client_id = ? AND t.kind = 'ai_cost' AND e.account = 'expense:ai' AND e.direction = 'debit' AND t.created_at >= ?",
    [clientId, sub.period_start],
  );
  const used = spent!.used;
  return {
    plan: sub.plan_code,
    status: sub.status,
    active: sub.status === 'active' && sub.period_end.getTime() + (sub.renews ? RENEWAL_GRACE_MS : 0) > Date.now(),
    period_end: sub.period_end.toISOString(),
    ai_cap_usd_micro: sub.cap,
    ai_used_usd_micro: used,
    ai_left_usd_micro: Math.max(0, sub.cap - used),
  };
}

/** Plans off: active for everyone, with the testing allowance counted per calendar month. */
async function testingUsage(q: Q, clientId: string): Promise<Usage> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const spent = await q.one<{ used: number }>(
    "SELECT COALESCE(SUM(e.amount), 0)::bigint AS used FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id " +
    "WHERE t.client_id = ? AND t.kind = 'ai_cost' AND e.account = 'expense:ai' AND e.direction = 'debit' AND t.created_at >= ?",
    [clientId, monthStart]);
  const cap = testCapMicro();
  const used = Number(spent!.used);
  return { plan: 'testing', status: 'active', active: true, period_end: monthEnd.toISOString(), ai_cap_usd_micro: cap, ai_used_usd_micro: used, ai_left_usd_micro: Math.max(0, cap - used) };
}

/** Why this business cannot start a campaign right now, or null if it can. Shared by the web app and the mobile API. */
export async function campaignStartBlock(q: Q, clientId: string): Promise<string | null> {
  const usage = await usageFor(q, clientId);
  if (!usage.active) return 'Choose a plan first — campaigns are written once your plan is active.';
  // The campaigns-per-month limit belongs to paid plans; while plans are off (testing) there is none.
  if (!plansEnabled()) return null;
  const limit = await q.one<{ allowed: number; used: number }>(
    `SELECT p.campaigns_per_period AS allowed, (SELECT COUNT(*)::int FROM campaigns c WHERE c.client_id = s.client_id AND c.created_at >= s.period_start) AS used
     FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.client_id = ?`, [clientId]);
  if (limit && limit.used >= limit.allowed) return `Your plan includes ${limit.allowed} campaigns per month and you have used them all. Upgrade your plan to start another.`;
  return null;
}
