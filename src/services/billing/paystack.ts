/**
 * Subscriptions in naira through Paystack. The app never handles ad spend and never sees a card.
 * Secrets stay here on the server: PAYSTACK_SECRET_KEY is read from the environment and never returned.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Db, Q } from '../../core/db.ts';
import { ACCOUNTS, post } from './ledger.ts';
import { emit } from '../../platform/outbox.ts';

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

/** One call to Paystack's API. Its message is passed on; the secret key never is. */
async function paystack<T>(path: string, init: { method?: string; body?: unknown } = {}, fetchImpl: typeof fetch = fetch): Promise<T> {
  const res = await fetchImpl(`https://api.paystack.co${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${secret()}`, 'Content-Type': 'application/json' },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
  if (!res.ok || !body.status) throw new PaystackError(`Paystack: ${body.message ?? `HTTP ${res.status}`}`);
  return body.data as T;
}
export class PaystackError extends Error {}

/**
 * The Paystack plan behind a Craft plan, created on first use: monthly, in naira, at the plan's price. If a plan's
 * price changes later, clear its paystack_plan_code so a new Paystack plan is made; existing subscribers keep renewing
 * at the old price until they switch.
 */
async function paystackPlanFor(db: Db, plan: Plan, fetchImpl?: typeof fetch): Promise<string> {
  if (plan.paystack_plan_code) return plan.paystack_plan_code;
  const created = await paystack<{ plan_code: string }>('/plan', {
    body: { name: `${process.env.NEXT_PUBLIC_APP_NAME ?? 'Craft'} ${plan.name}`, amount: plan.price_kobo, interval: 'monthly', currency: 'NGN' },
  }, fetchImpl);
  // Two checkouts racing may each create one; the first saved wins and the other Paystack plan is simply unused.
  await db.run('UPDATE plans SET paystack_plan_code = ? WHERE code = ? AND paystack_plan_code IS NULL', [created.plan_code, plan.code]);
  return (await db.one<{ c: string }>('SELECT paystack_plan_code AS c FROM plans WHERE code = ?', [plan.code]))!.c;
}

/** Starts a payment and returns the Paystack page to send the owner to. The payment also starts a monthly renewal. */
export async function startCheckout(db: Db, opts: { clientId: string; email: string; planCode: string; callbackUrl: string; fetchImpl?: typeof fetch }): Promise<{ url: string; reference: string }> {
  const plan = await db.one<Plan>('SELECT * FROM plans WHERE code = ? AND active', [opts.planCode]);
  if (!plan) throw new Error(`Unknown plan ${opts.planCode}`);
  const paystackPlan = await paystackPlanFor(db, plan, opts.fetchImpl);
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
      // The plan code makes this first charge start a monthly subscription on Paystack's side (it takes the plan's amount).
      plan: paystackPlan,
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

export type WebhookResult = 'activated' | 'already_processed' | 'ignored' | 'marked_past_due' | 'subscription_recorded' | 'renewal_stopped';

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
        // The plan renewed is the one whose Paystack plan code the charge names, else the business's current plan.
        const sub = await q.one<{ client_id: string; plan_code: string }>(
          `SELECT s.client_id, COALESCE((SELECT code FROM plans WHERE paystack_plan_code = ? LIMIT 1), s.plan_code) AS plan_code
             FROM subscriptions s WHERE s.paystack_customer_code = ?`,
          [d.plan?.plan_code ?? '', d.customer?.customer_code ?? '']);
        if (!sub) return 'ignored';
        // Paystack charges the subscribed plan's amount, which may be an older price: record what was actually paid.
        const charged = Number(d.amount);
        if (!Number.isSafeInteger(charged) || charged <= 0) return 'ignored';
        const inserted = await q.run("INSERT INTO payments (reference, client_id, plan_code, amount_kobo, status) VALUES (?,?,?,?, 'pending') ON CONFLICT DO NOTHING",
          [reference, sub.client_id, sub.plan_code, charged]);
        if (!inserted) return 'already_processed';
        payment = { client_id: sub.client_id, plan_code: sub.plan_code, amount_kobo: charged, status: 'pending' };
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
      const end = await q.one<{ e: Date }>('SELECT period_end AS e FROM subscriptions WHERE client_id = ?', [payment.client_id]);
      await emit(q, 'billing', 'plan.activated', { client_id: payment.client_id, plan_code: payment.plan_code, period_end: end!.e.toISOString() }, `plan.activated:${reference}`);
      return 'activated';
    });
  }
  if (event.event === 'subscription.create' || event.event === 'subscription.not_renew' || event.event === 'subscription.disable') {
    // Cancelling stops the renewal only: the business keeps its plan to the end of the month it paid for.
    const code = String(d.subscription_code ?? '');
    const customer = String(d.customer?.customer_code ?? '');
    if (!code || !customer) return 'ignored';
    const status = String(d.status ?? (event.event === 'subscription.create' ? 'active' : event.event === 'subscription.not_renew' ? 'non-renewing' : 'cancelled'));
    await db.run(
      `INSERT INTO paystack_subscriptions (subscription_code, customer_code, email_token, paystack_plan_code, status, next_payment_date)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT (subscription_code) DO UPDATE SET status = excluded.status, updated_at = now(),
         email_token = COALESCE(excluded.email_token, paystack_subscriptions.email_token),
         paystack_plan_code = COALESCE(excluded.paystack_plan_code, paystack_subscriptions.paystack_plan_code),
         next_payment_date = COALESCE(excluded.next_payment_date, paystack_subscriptions.next_payment_date)`,
      [code, customer, d.email_token ?? null, d.plan?.plan_code ?? null, status, d.next_payment_date ?? null]);
    return event.event === 'subscription.create' ? 'subscription_recorded' : 'renewal_stopped';
  }
  if (event.event === 'invoice.payment_failed') {
    // The renewal charge failed: the plan is paused until the owner pays (they are emailed when it ends).
    await db.run("UPDATE paystack_subscriptions SET status = 'attention', updated_at = now() WHERE subscription_code = ?", [d.subscription?.subscription_code ?? '']);
    const changed = await db.run("UPDATE subscriptions SET status = 'past_due', updated_at = now() WHERE paystack_customer_code = ?", [d.customer?.customer_code ?? '']);
    return changed ? 'marked_past_due' : 'ignored';
  }
  return 'ignored';
}

// ---- Renewal: see it, cancel it, resume it, update the card ------------------------------------------------------

/** Paystack statuses under which it will charge again. */
const RENEWING = ['active', 'attention'];

export interface Renewal { subscription_code: string; email_token: string | null; status: string; next_payment_date: string | null; renews: boolean }

/** The business's latest Paystack subscription, if any: whether it renews, and when. */
export async function renewalFor(q: Q, clientId: string): Promise<Renewal | null> {
  const r = await q.one<Omit<Renewal, 'renews'>>(
    `SELECT ps.subscription_code, ps.email_token, ps.status, ps.next_payment_date::text AS next_payment_date
       FROM paystack_subscriptions ps JOIN subscriptions s ON s.paystack_customer_code = ps.customer_code
      WHERE s.client_id = ? ORDER BY (ps.status IN ('active', 'attention')) DESC, ps.updated_at DESC LIMIT 1`, [clientId]);
  return r ? { ...r, renews: RENEWING.includes(r.status) } : null;
}

/** Locally simulated subscriptions (AIADS_DEV_FAKE_PAYMENTS) never reach Paystack. */
const simulated = (code: string) => code.startsWith('dev_');

/**
 * Stops every renewing subscription of the business. The plan stays active to the end of the paid month.
 * Returns how many were stopped. Throws PaystackError if Paystack refuses, so the owner is never told it worked when it did not.
 */
export async function cancelRenewal(db: Db, clientId: string, fetchImpl?: typeof fetch): Promise<number> {
  const subs = await db.all<{ subscription_code: string; email_token: string | null }>(
    `SELECT ps.subscription_code, ps.email_token FROM paystack_subscriptions ps JOIN subscriptions s ON s.paystack_customer_code = ps.customer_code
      WHERE s.client_id = ? AND ps.status IN ('active', 'attention')`, [clientId]);
  for (const sub of subs) {
    if (!sub.email_token) throw new PaystackError('Paystack has not sent this subscription\'s details yet. Try again in a few minutes.');
    if (!simulated(sub.subscription_code)) await paystack('/subscription/disable', { body: { code: sub.subscription_code, token: sub.email_token } }, fetchImpl);
    await db.run("UPDATE paystack_subscriptions SET status = 'non-renewing', updated_at = now() WHERE subscription_code = ?", [sub.subscription_code]);
  }
  return subs.length;
}

/** Turns a stopped renewal back on, while the paid month is still running. */
export async function resumeRenewal(db: Db, clientId: string, fetchImpl?: typeof fetch): Promise<boolean> {
  const r = await renewalFor(db, clientId);
  const usage = await db.one<{ live: boolean }>("SELECT status = 'active' AND period_end > now() AS live FROM subscriptions WHERE client_id = ?", [clientId]);
  if (!r || r.renews || !r.email_token || !usage?.live) return false;
  if (!simulated(r.subscription_code)) await paystack('/subscription/enable', { body: { code: r.subscription_code, token: r.email_token } }, fetchImpl);
  await db.run("UPDATE paystack_subscriptions SET status = 'active', updated_at = now() WHERE subscription_code = ?", [r.subscription_code]);
  return true;
}

/** Paystack's own page for changing the card a subscription is charged to. */
export async function updateCardLink(db: Db, clientId: string, fetchImpl?: typeof fetch): Promise<string | null> {
  const r = await renewalFor(db, clientId);
  if (!r?.renews || simulated(r.subscription_code)) return null;
  const data = await paystack<{ link?: string }>(`/subscription/${encodeURIComponent(r.subscription_code)}/manage/link`, {}, fetchImpl);
  return data?.link ?? null;
}
