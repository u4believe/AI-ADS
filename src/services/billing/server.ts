/** Billing's internal API: the BillingApi contract over signed HTTP (src/platform/internal.ts). */
import type { Server } from 'node:http';
import { serve, ServiceError, type Routes } from '../../platform/internal.ts';
import { BillingRefusal, LocalBilling } from './api.ts';
import { PaystackError } from './paystack.ts';

const client = (q: URLSearchParams | Record<string, unknown>) => {
  const v = q instanceof URLSearchParams ? q.get('client') : (q.clientId as string | undefined);
  if (!v || typeof v !== 'string') throw new ServiceError(400, 'invalid', 'Which business?');
  return v;
};

/** Paystack's and billing's own refusals keep their plain message; anything else is a 500. */
const plain = async <T>(fn: () => Promise<T>): Promise<T> => {
  try { return await fn(); } catch (err) {
    if (err instanceof PaystackError) throw new ServiceError(502, 'paystack', err.message);
    if (err instanceof BillingRefusal) throw new ServiceError(409, 'refused', err.message);
    throw err;
  }
};

export function billingRoutes(b: LocalBilling): Routes {
  return {
    'GET /usage': (_b, q) => b.usage(client(q)),
    'GET /plan-limit': async (_b, q) => ({ limit: await b.planLimit(client(q)) }),
    'GET /plans': async () => ({ plans: await b.plans() }),
    'POST /checkout': (body) => plain(() => b.startCheckout({ clientId: client(body), email: String(body.email ?? ''), planCode: String(body.planCode ?? ''), callbackUrl: String(body.callbackUrl ?? '') })),
    'GET /payment': async (_b, q) => ({ payment: await b.payment(client(q), String(q.get('reference') ?? '')) }),
    'GET /renewal': async (_b, q) => ({ renewal: await b.renewal(client(q)) }),
    'POST /renewal/cancel': async (body) => ({ stopped: await plain(() => b.cancelRenewal(client(body))) }),
    'POST /renewal/resume': async (body) => ({ resumed: await plain(() => b.resumeRenewal(client(body))) }),
    'POST /renewal/card-link': async (body) => ({ link: await plain(() => b.updateCardLink(client(body))) }),
    'POST /paystack/webhook': (body) => b.paystackWebhook(String(body.raw ?? ''), body.signature ? String(body.signature) : null),
    'POST /dev/grant-plan': (body) => plain(() => b.grantPlan(client(body), String(body.planCode ?? ''), { simulatePayment: body.simulatePayment === true })),
    'GET /overview': async () => ({ businesses: await b.overview() }),
    'GET /trial-balance': async () => ({ rows: await b.trialBalance() }),
    'GET /slis': async () => ({ slis: await b.slis() }),
  };
}

export const startBillingServer = (b: LocalBilling, port: number): Server =>
  serve(port, billingRoutes(b), { 'GET /health': async () => {
    const up = await b.db.one('SELECT 1 AS ok').then(() => true, () => false);
    return { status: up ? 200 : 503, body: { ok: up, service: 'billing' } };
  } });
