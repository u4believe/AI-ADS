/**
 * Subscriptions in naira through Paystack. The app never handles ad spend and never sees a card.
 * Secrets stay here on the server: PAYSTACK_SECRET_KEY is read from the environment and never returned.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Db, Q } from './db.ts';
import { ACCOUNTS, post } from './ledger.ts';

const PERIOD_DAYS = 30;

export interface Plan {
  code: string;
  name: string;
  price_kobo: number;
  ai_cap_usd_micro: number;
  campaigns_per_period: number;
  paystack_plan_code: string | null;
}

export const listPlans = (q: Q) => q.all<Plan>('SELECT code, name, price_kobo, ai_cap_usd_micro, campaigns_per_period, paystack_plan_code FROM plans WHERE active ORDER BY price_kobo');

function secret(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is not set');
  return key;
}

/** Starts a payment and returns the Paystack page to send the owner to. */
export async function startCheckout(db: Db, opts: { clientId: string; email: string; planCode: string; callbackUrl: string; fetchImpl?: typeof fetch }): Promise<{ url: string; reference: string }> {
  const plan = await db.one<Plan>('SELECT * FROM plans WHERE code = ? AND active', [opts.planCode]);
  if (!plan) throw new Error(`Unknown plan ${opts.planCode}`);
  const reference = `aiads_${randomUUID().replace(/-/g, '')}`;
  await db.run("INSERT INTO payments (reference, client_id, plan_code, amount_kobo, status) VALUES (?,?,?,?, 'pending')", [reference, opts.clientId, plan.code, plan.price_kobo]);

  const res = await (opts.fetchImpl ?? fetch)('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: opts.email,
      amount: plan.price_kobo,
      currency: 'NGN',
      reference,
      callback_url: opts.callbackUrl,
      // With a Paystack plan code the charge also starts a renewing subscription on Paystack's side.
      ...(plan.paystack_plan_code ? { plan: plan.paystack_plan_code } : {}),
      metadata: { client_id: opts.clientId, plan_code: plan.code },
    }),
  });
  const body = (await res.json()) as { status: boolean; message?: string; data?: { authorization_url: string } };
  if (!res.ok || !body.status || !body.data) throw new Error(`Paystack could not start the payment: ${body.message ?? res.status}`);
  return { url: body.data.authorization_url, reference };
}

/** Paystack signs each webhook body with HMAC-SHA512 of the secret key. Anything unsigned is not from Paystack. */
export function verifySignature(rawBody: string, signature: string | null | undefined, key: string = secret()): boolean {
  if (!signature) return false;
  const expected = Buffer.from(createHmac('sha512', key).update(rawBody).digest('hex'));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type WebhookResult = 'activated' | 'already_processed' | 'ignored' | 'marked_past_due' | 'cancelled';

/**
 * Handles a verified Paystack webhook. Sending the same event twice changes nothing:
 * the payment row is locked and checked, and the ledger refuses a repeated reference.
 */
export async function handleWebhook(db: Db, event: { event: string; data: any }): Promise<WebhookResult> {
  const d = event.data ?? {};
  if (event.event === 'charge.success') {
    return db.tx(async (q) => {
      const reference = String(d.reference ?? '');
      if (!reference) return 'ignored';
      let payment = await q.one<{ client_id: string; plan_code: string; amount_kobo: number; status: string }>(
        'SELECT client_id, plan_code, amount_kobo, status FROM payments WHERE reference = ? FOR UPDATE', [reference]);

      if (!payment) {
        // A renewal: Paystack charged the saved card itself, so there is no payment row yet. Match it by customer.
        const sub = await q.one<{ client_id: string; plan_code: string; price_kobo: number }>(
          'SELECT s.client_id, s.plan_code, p.price_kobo FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.paystack_customer_code = ?',
          [d.customer?.customer_code ?? '']);
        if (!sub) return 'ignored';
        const inserted = await q.run("INSERT INTO payments (reference, client_id, plan_code, amount_kobo, status) VALUES (?,?,?,?, 'pending') ON CONFLICT DO NOTHING",
          [reference, sub.client_id, sub.plan_code, sub.price_kobo]);
        if (!inserted) return 'already_processed';
        payment = { client_id: sub.client_id, plan_code: sub.plan_code, amount_kobo: sub.price_kobo, status: 'pending' };
      }
      if (payment.status === 'paid') return 'already_processed';
      // Never activate a plan on a payment of the wrong size or currency.
      if (Number(d.amount) !== payment.amount_kobo || (d.currency ?? 'NGN') !== 'NGN') return 'ignored';

      await q.run("UPDATE payments SET status = 'paid', paid_at = now() WHERE reference = ?", [reference]);
      await post(q, {
        kind: 'subscription_payment',
        clientId: payment.client_id,
        reference: `paystack:${reference}`,
        memo: `Subscription: ${payment.plan_code}`,
        entries: [
          { account: ACCOUNTS.cashPaystack, direction: 'debit', amount: payment.amount_kobo, currency: 'NGN_KOBO' },
          { account: ACCOUNTS.subscriptionRevenue, direction: 'credit', amount: payment.amount_kobo, currency: 'NGN_KOBO' },
        ],
      });
      // A renewal paid while still active extends from the current end; otherwise the period starts now.
      await q.run(
        `INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end, paystack_customer_code)
         VALUES (?, ?, 'active', now(), now() + make_interval(days => ${PERIOD_DAYS}), ?)
         ON CONFLICT (client_id) DO UPDATE SET
           plan_code = excluded.plan_code, status = 'active', updated_at = now(),
           paystack_customer_code = COALESCE(excluded.paystack_customer_code, subscriptions.paystack_customer_code),
           period_start = now(),
           period_end = GREATEST(subscriptions.period_end, now()) + make_interval(days => ${PERIOD_DAYS})`,
        [payment.client_id, payment.plan_code, d.customer?.customer_code ?? null]);
      return 'activated';
    });
  }
  if (event.event === 'invoice.payment_failed' || event.event === 'subscription.disable' || event.event === 'subscription.not_renew') {
    const status = event.event === 'invoice.payment_failed' ? 'past_due' : 'cancelled';
    const changed = await db.run('UPDATE subscriptions SET status = ?, updated_at = now() WHERE paystack_customer_code = ?', [status, d.customer?.customer_code ?? '']);
    return changed ? (status === 'past_due' ? 'marked_past_due' : 'cancelled') : 'ignored';
  }
  return 'ignored';
}
