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

/** The business's plan and how much of this period's AI allowance is spent. Spend is read from the ledger. */
export async function usageFor(q: Q, clientId: string): Promise<Usage> {
  const sub = await q.one<{ plan_code: string; status: string; period_start: Date; period_end: Date; cap: number }>(
    'SELECT s.plan_code, s.status, s.period_start, s.period_end, p.ai_cap_usd_micro AS cap FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.client_id = ?',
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
    active: sub.status === 'active' && sub.period_end.getTime() > Date.now(),
    period_end: sub.period_end.toISOString(),
    ai_cap_usd_micro: sub.cap,
    ai_used_usd_micro: used,
    ai_left_usd_micro: Math.max(0, sub.cap - used),
  };
}
