/**
 * What billing offers the other services. BillingApi is the contract; LocalBilling runs it against billing's own
 * schema (inside the billing service, and in one-process mode on a developer's machine and in tests); HttpBilling
 * calls the billing service over the private network. Core only ever sees the contract.
 */
import type { Db } from '../../core/db.ts';
import { emit } from '../../platform/outbox.ts';
import { serviceClient } from '../../platform/internal.ts';
import { ACCOUNTS, post, trialBalance, type Currency } from './ledger.ts';
import { cancelRenewal, handleWebhook, listPlans, PaystackError, renewalFor, resumeRenewal, startCheckout, updateCardLink, verifySignature, type Plan, type Renewal, type WebhookResult } from './paystack.ts';
import { planLimit, usageFor, type Usage } from './usage.ts';
import { commonSlis, pct, sli, type Sli } from '../../platform/slo.ts';

export type { Plan, Renewal, Usage, WebhookResult };

export interface Payment { status: string; amount_kobo: number; paid_at: string | null; plan_code: string }
export interface BusinessBilling { client_id: string; plan_code: string | null; status: string | null; period_end: string | null; paid_kobo: number }

export interface BillingApi {
  usage(clientId: string): Promise<Usage>;
  planLimit(clientId: string): Promise<{ allowed: number; period_start: string } | null>;
  plans(): Promise<Plan[]>;
  startCheckout(o: { clientId: string; email: string; planCode: string; callbackUrl: string }): Promise<{ url: string; reference: string }>;
  payment(clientId: string, reference: string): Promise<Payment | null>;
  renewal(clientId: string): Promise<Renewal | null>;
  cancelRenewal(clientId: string): Promise<number>;
  resumeRenewal(clientId: string): Promise<boolean>;
  updateCardLink(clientId: string): Promise<string | null>;
  /** A Paystack webhook as it arrived (raw body and signature): billing checks the signature itself. */
  paystackWebhook(raw: string, signature: string | null): Promise<{ ok: boolean; result?: WebhookResult }>;
  /** Development and tests only: a paid-up plan without Paystack. Refused in production. */
  grantPlan(clientId: string, planCode: string, o?: { simulatePayment?: boolean }): Promise<{ reference: string }>;
  /** The back office: each business's plan and what it has paid. */
  overview(): Promise<BusinessBilling[]>;
  trialBalance(): Promise<{ account: string; currency: Currency; balance: number }[]>;
  /** Billing's own SLIs (src/platform/slo.ts). */
  slis(): Promise<Sli[]>;
}

/** Error codes the contract uses; the message is always one an owner can read. */
export class BillingRefusal extends Error {}

export class LocalBilling implements BillingApi {
  readonly db: Db;
  private fetchImpl?: typeof fetch;
  constructor(db: Db, o: { fetchImpl?: typeof fetch } = {}) { this.db = db; this.fetchImpl = o.fetchImpl; }

  usage(clientId: string) { return usageFor(this.db, clientId); }
  planLimit(clientId: string) { return planLimit(this.db, clientId); }
  plans() { return listPlans(this.db); }
  startCheckout(o: { clientId: string; email: string; planCode: string; callbackUrl: string }) { return startCheckout(this.db, { ...o, fetchImpl: this.fetchImpl }); }

  async payment(clientId: string, reference: string): Promise<Payment | null> {
    const r = await this.db.one<{ status: string; amount_kobo: number; paid_at: Date | null; plan_code: string }>(
      'SELECT status, amount_kobo, paid_at, plan_code FROM payments WHERE reference = ? AND client_id = ?', [reference, clientId]);
    return r ? { ...r, paid_at: r.paid_at?.toISOString() ?? null } : null;
  }

  renewal(clientId: string) { return renewalFor(this.db, clientId); }
  cancelRenewal(clientId: string) { return cancelRenewal(this.db, clientId, this.fetchImpl); }
  resumeRenewal(clientId: string) { return resumeRenewal(this.db, clientId, this.fetchImpl); }
  updateCardLink(clientId: string) { return updateCardLink(this.db, clientId, this.fetchImpl); }

  async paystackWebhook(raw: string, signature: string | null) {
    let ok = false;
    try { ok = verifySignature(raw, signature); } catch { ok = false; }
    if (!ok) return { ok: false };
    return { ok: true, result: await handleWebhook(this.db, JSON.parse(raw)) };
  }

  async grantPlan(clientId: string, planCode: string, o: { simulatePayment?: boolean } = {}) {
    if (process.env.NODE_ENV === 'production') throw new BillingRefusal('Plans can only be granted on a developer\'s machine.');
    const plan = await this.db.one<{ price_kobo: number }>('SELECT price_kobo FROM plans WHERE code = ?', [planCode]);
    if (!plan) throw new BillingRefusal('Unknown plan.');
    const reference = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    if (o.simulatePayment) {
      // Simulates Paystack's checkout and webhooks, so the whole flow can be tried locally without keys.
      await this.db.run("INSERT INTO payments (reference, client_id, plan_code, amount_kobo, status) VALUES (?,?,?,?, 'pending')", [reference, clientId, planCode, plan.price_kobo]);
      await cancelRenewal(this.db, clientId);
      await handleWebhook(this.db, { event: 'charge.success', data: { reference, amount: plan.price_kobo, currency: 'NGN', customer: { customer_code: `dev_${clientId}` } } });
      await handleWebhook(this.db, { event: 'subscription.create', data: { subscription_code: `dev_sub_${reference}`, email_token: 'dev', status: 'active',
        next_payment_date: new Date(Date.now() + 30 * 86_400_000).toISOString(), customer: { customer_code: `dev_${clientId}` } } });
    } else {
      await this.db.run(
        `INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end) VALUES (?, ?, 'active', now(), now() + interval '30 days')
         ON CONFLICT (client_id) DO UPDATE SET plan_code = excluded.plan_code, status = 'active', period_start = now(), period_end = now() + interval '30 days', updated_at = now()`,
        [clientId, planCode]);
    }
    return { reference };
  }

  async overview(): Promise<BusinessBilling[]> {
    const rows = await this.db.all<{ client_id: string; plan_code: string | null; status: string | null; period_end: Date | null; paid_kobo: number }>(
      `SELECT c.client_id, s.plan_code, s.status, s.period_end,
              (SELECT COALESCE(SUM(amount_kobo), 0)::bigint FROM payments p WHERE p.client_id = c.client_id AND p.status = 'paid') AS paid_kobo
         FROM (SELECT client_id FROM subscriptions UNION SELECT client_id FROM payments) c LEFT JOIN subscriptions s ON s.client_id = c.client_id`);
    return rows.map((r) => ({ ...r, period_end: r.period_end?.toISOString() ?? null, paid_kobo: Number(r.paid_kobo) }));
  }

  trialBalance() { return trialBalance(this.db); }

  async slis(): Promise<Sli[]> {
    const p = await this.db.one<{ paid: number; fast: number }>(
      "SELECT COUNT(*)::int AS paid, COUNT(*) FILTER (WHERE paid_at - created_at <= interval '5 minutes')::int AS fast FROM payments WHERE status = 'paid' AND created_at > now() - interval '30 days' AND reference NOT LIKE 'dev_%'");
    const tb = await trialBalance(this.db);
    const unbalanced = [...new Set(tb.map((r) => r.currency))].filter((c) => tb.filter((r) => r.currency === c).reduce((n, r) => n + Number(r.balance), 0) !== 0).length;
    return [
      ...(await commonSlis(this.db, 'billing', { worker: 'billing' })),
      sli({ key: 'billing.activation', service: 'billing', name: 'Plans active within 5 minutes of paying', why: 'An owner pays and still cannot work.', value: pct(p!.fast, p!.paid), unit: '%', target: 99.9, kind: 'min', window: '30 days', sample: p!.paid }),
      sli({ key: 'billing.ledger_balanced', service: 'billing', name: 'Currencies where the ledger does not balance', why: 'The books are wrong.', value: unbalanced, unit: 'count', target: 0, kind: 'max', window: 'now', sample: null }),
    ];
  }
}

// ---- Calling the billing service ------------------------------------------------------------------------------------

const enc = encodeURIComponent;

/**
 * How long a business's allowance answer is reused before asking billing again (BILLING_USAGE_CACHE_SECONDS, default 5).
 * Most AI calls then need no call to billing at all; the trade-off is that a business can go over its allowance by the
 * cost of the calls made in those few seconds. Plans change rarely, so their list is kept for a minute.
 */
const USAGE_TTL_MS = () => Math.max(0, Number(process.env.BILLING_USAGE_CACHE_SECONDS ?? 5)) * 1000;
const PLANS_TTL_MS = 60_000;

export class HttpBilling implements BillingApi {
  private call: ReturnType<typeof serviceClient>;
  private usageCache = new Map<string, { at: number; value: Promise<Usage> }>();
  private plansCache: { at: number; value: Promise<Plan[]> } | null = null;
  constructor(base: string, caller = 'core', fetchImpl?: typeof fetch) { this.call = serviceClient(base, caller, fetchImpl); }
  usage(clientId: string) {
    const hit = this.usageCache.get(clientId);
    if (hit && Date.now() - hit.at < USAGE_TTL_MS()) return hit.value;
    // Callers asking at the same moment share one request; a failed answer is never kept.
    const value = this.call<Usage>('GET', `/usage?client=${enc(clientId)}`);
    this.usageCache.set(clientId, { at: Date.now(), value });
    value.catch(() => this.usageCache.delete(clientId));
    if (this.usageCache.size > 20_000) this.usageCache.clear();
    return value;
  }
  /** A payment or a plan change makes the next allowance check ask billing again. */
  forget(clientId: string) { this.usageCache.delete(clientId); }
  async planLimit(clientId: string) { return (await this.call<{ limit: { allowed: number; period_start: string } | null }>('GET', `/plan-limit?client=${enc(clientId)}`)).limit; }
  plans() {
    if (this.plansCache && Date.now() - this.plansCache.at < PLANS_TTL_MS) return this.plansCache.value;
    const value = this.call<{ plans: Plan[] }>('GET', '/plans').then((r) => r.plans);
    this.plansCache = { at: Date.now(), value };
    value.catch(() => { this.plansCache = null; });
    return value;
  }
  startCheckout(o: { clientId: string; email: string; planCode: string; callbackUrl: string }) { return this.call<{ url: string; reference: string }>('POST', '/checkout', o); }
  async payment(clientId: string, reference: string) { return (await this.call<{ payment: Payment | null }>('GET', `/payment?client=${enc(clientId)}&reference=${enc(reference)}`)).payment; }
  async renewal(clientId: string) { return (await this.call<{ renewal: Renewal | null }>('GET', `/renewal?client=${enc(clientId)}`)).renewal; }
  async cancelRenewal(clientId: string) { this.forget(clientId); return (await this.call<{ stopped: number }>('POST', '/renewal/cancel', { clientId })).stopped; }
  async resumeRenewal(clientId: string) { return (await this.call<{ resumed: boolean }>('POST', '/renewal/resume', { clientId })).resumed; }
  async updateCardLink(clientId: string) { return (await this.call<{ link: string | null }>('POST', '/renewal/card-link', { clientId })).link; }
  paystackWebhook(raw: string, signature: string | null) { this.usageCache.clear(); return this.call<{ ok: boolean; result?: WebhookResult }>('POST', '/paystack/webhook', { raw, signature }); }
  grantPlan(clientId: string, planCode: string, o: { simulatePayment?: boolean } = {}) { this.forget(clientId); return this.call<{ reference: string }>('POST', '/dev/grant-plan', { clientId, planCode, ...o }); }
  async overview() { return (await this.call<{ businesses: BusinessBilling[] }>('GET', '/overview')).businesses; }
  async trialBalance() { return (await this.call<{ rows: { account: string; currency: Currency; balance: number }[] }>('GET', '/trial-balance')).rows; }
  async slis() { return (await this.call<{ slis: Sli[] }>('GET', '/slis')).slis; }
}

export { ACCOUNTS, PaystackError, emit, post };
