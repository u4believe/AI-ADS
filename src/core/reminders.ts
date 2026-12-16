/**
 * Plan reminders. Owners whose plan will not renew (renewal cancelled, or paid before subscriptions existed) are told
 * before the period ends; anyone whose plan has ended, renewal failed included, is told once. Each email goes once per plan period: a payment moves period_end, which
 * makes a new key, so the next period gets its own reminders.
 */
import type { Db } from './db.ts';
import { EmailError, planEndedEmail, planEndingEmail, sendEmail, type EmailProvider } from './email.ts';

export const REMIND_DAYS_BEFORE = 3;
/** An ended plan is mentioned only if it ended recently: no surprise emails about a plan that lapsed months ago. */
const ENDED_WITHIN_DAYS = 3;

const payUrl = () => `${(process.env.AIADS_PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/plan`;

export async function sendPlanReminders(db: Db, o: { provider?: EmailProvider; now?: Date } = {}): Promise<{ sent: number; failed: number }> {
  const now = o.now ?? new Date();
  const due = await db.all<{ client_id: string; email: string; plan_name: string; period_end: string; ended: boolean }>(
    `SELECT s.client_id, u.email, p.name AS plan_name, s.period_end::text AS period_end, s.period_end <= ?::timestamptz AS ended
       FROM subscriptions s JOIN plans p ON p.code = s.plan_code JOIN businesses b ON b.id = s.client_id JOIN users u ON u.id = b.user_id
      WHERE s.plan_code <> 'internal' AND u.email IS NOT NULL AND p.price_kobo > 0
        -- A plan that renews by itself gets no reminder: Paystack charges the card. If that charge fails, Paystack
        -- marks the subscription for attention, the plan is past due, and its end is reported as usual.
        AND NOT EXISTS (SELECT 1 FROM paystack_subscriptions ps WHERE ps.customer_code = s.paystack_customer_code AND ps.status = 'active')
        AND s.period_end > ?::timestamptz - make_interval(days => ${ENDED_WITHIN_DAYS})
        AND s.period_end <= ?::timestamptz + make_interval(days => ${REMIND_DAYS_BEFORE})`,
    [now.toISOString(), now.toISOString(), now.toISOString()]);
  let sent = 0, failed = 0;
  for (const s of due) {
    const kind = s.ended ? 'plan_ended' : 'plan_ending';
    const end = new Date(s.period_end);
    const message = s.ended
      ? planEndedEmail(s.email, { planName: s.plan_name, periodEnd: s.period_end, payUrl: payUrl() })
      : planEndingEmail(s.email, { planName: s.plan_name, periodEnd: s.period_end, daysLeft: Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 86_400_000)), payUrl: payUrl() });
    try {
      const r = await sendEmail(db, message, { kind, clientId: s.client_id, dedupeKey: `${kind}:${s.client_id}:${end.toISOString()}`, provider: o.provider });
      if (r === 'sent') sent++;
    } catch (err) {
      failed++;
      // Not set up on this server: nothing else will go through either, so stop here. Others are retried next hour.
      if (err instanceof EmailError && /not set up/.test(err.message)) throw err;
    }
  }
  return { sent, failed };
}
