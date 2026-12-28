/**
 * Which plans need a reminder. Owners whose plan will not renew (renewal cancelled, or paid before subscriptions
 * existed) are told before the period ends; anyone whose plan has ended, renewal failed included, is told once.
 * Billing knows the plans but not the owners' email addresses, so it sends events and core's notifications send the
 * emails. Each reminder has one key per plan period (a payment moves period_end, which makes a new key), and the event
 * id is that key, so running this every hour never sends a reminder twice.
 */
import type { Db } from '../../core/db.ts';
import { emit } from '../../platform/outbox.ts';

export const REMIND_DAYS_BEFORE = 3;
/** An ended plan is mentioned only if it ended recently: no surprise emails about a plan that lapsed months ago. */
const ENDED_WITHIN_DAYS = 3;

export async function queuePlanReminders(db: Db, o: { now?: Date } = {}): Promise<number> {
  const now = (o.now ?? new Date()).toISOString();
  const due = await db.all<{ client_id: string; plan_name: string; period_end: Date; ended: boolean }>(
    `SELECT s.client_id, p.name AS plan_name, s.period_end, s.period_end <= ?::timestamptz AS ended
       FROM subscriptions s JOIN plans p ON p.code = s.plan_code
      WHERE s.plan_code <> 'internal' AND p.price_kobo > 0
        -- A plan that renews by itself gets no reminder: Paystack charges the card. If that charge fails, Paystack
        -- marks the subscription for attention, the plan is past due, and its end is reported as usual.
        AND NOT EXISTS (SELECT 1 FROM paystack_subscriptions ps WHERE ps.customer_code = s.paystack_customer_code AND ps.status = 'active')
        AND s.period_end > ?::timestamptz - make_interval(days => ${ENDED_WITHIN_DAYS})
        AND s.period_end <= ?::timestamptz + make_interval(days => ${REMIND_DAYS_BEFORE})`,
    [now, now, now]);
  let queued = 0;
  for (const s of due) {
    const kind = s.ended ? 'plan_ended' : 'plan_ending';
    const key = `${kind}:${s.client_id}:${s.period_end.toISOString()}`;
    const data = { client_id: s.client_id, plan_name: s.plan_name, period_end: s.period_end.toISOString(), dedupe_key: key };
    const before = await db.one('SELECT 1 FROM outbox WHERE id = ?', [key]);
    if (before) continue;
    await emit(db, 'billing', s.ended ? 'plan.ended' : 'plan.ending_soon', data, key);
    queued++;
  }
  return queued;
}
