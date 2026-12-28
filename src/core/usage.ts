/**
 * A business's plan and AI allowance, as billing reports it (src/services/billing/usage.ts), plus the checks core
 * makes with it. The first parameter is kept for the callers' convenience; billing answers from its own data.
 */
import type { Q } from './db.ts';
import { billing } from './services.ts';
import { plansEnabled, type Usage } from '../services/billing/usage.ts';

export { plansEnabled, type Usage };

export async function usageFor(_q: unknown, clientId: string): Promise<Usage> {
  return billing().usage(clientId);
}

/** Why this business cannot start a campaign right now, or null if it can. Shared by the web app and the mobile API. */
export async function campaignStartBlock(q: Q, clientId: string): Promise<string | null> {
  const usage = await usageFor(q, clientId);
  if (!usage.active) return 'Choose a plan first — campaigns are written once your plan is active.';
  // The campaigns-per-month limit belongs to paid plans; while plans are off (testing) there is none.
  const limit = await billing().planLimit(clientId);
  if (!limit) return null;
  const used = await q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM campaigns WHERE client_id = ? AND created_at >= ?', [clientId, limit.period_start]);
  if (used!.n >= limit.allowed) return `Your plan includes ${limit.allowed} campaigns per month and you have used them all. Upgrade your plan to start another.`;
  return null;
}
