/** Renewing plans through Paystack subscriptions: renewals, cancelling, resuming, switching, and deleting safely. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelRenewal, handleWebhook, PaystackError, renewalFor, resumeRenewal, startCheckout, updateCardLink } from '../src/services/billing/paystack.ts';
import { queuePlanReminders } from '../src/services/billing/reminders.ts';
import { usageFor } from '../src/core/usage.ts';
import type { EmailMessage, EmailProvider } from '../src/core/email.ts';
import { setup } from './helpers.ts';

const p = await setup();
const { db, billingDb: bdb } = p;
/** Billing queues the reminders; core emails them. */
const sendPlanReminders = async (_db: unknown, o: { provider: EmailProvider; now?: Date }) => {
  await queuePlanReminders(bdb, { now: o.now });
  await p.pump({ provider: o.provider, now: o.now ? () => o.now! : undefined });
};
process.env.PAYSTACK_SECRET_KEY = 'sk_test_fake';

/** A stand-in for Paystack's API that records every call. */
function paystackStub(fail?: (path: string) => boolean) {
  const calls: { path: string; body: any }[] = [];
  let plans = 0;
  const f = (async (url: string, init: any) => {
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ path, body });
    if (fail?.(path)) return new Response(JSON.stringify({ status: false, message: 'Subscription not found' }), { status: 400 });
    if (path === '/plan') return Response.json({ status: true, data: { plan_code: `PLN_${++plans}` } });
    if (path === '/transaction/initialize') return Response.json({ status: true, data: { authorization_url: 'https://checkout.paystack.com/x' } });
    if (path.endsWith('/manage/link')) return Response.json({ status: true, data: { link: 'https://paystack.com/manage/subscriptions/abc' } });
    return Response.json({ status: true, message: 'Subscription disabled successfully' });
  }) as unknown as typeof fetch;
  return { f, calls };
}

async function subscribe(clientId: string, customer: string, sub: string, stub = paystackStub()) {
  await db.run('INSERT INTO businesses (id, name) VALUES (?, ?) ON CONFLICT DO NOTHING', [clientId, clientId]);
  const { reference } = await startCheckout(bdb, { clientId, email: `${clientId}@example.test`, planCode: 'starter', callbackUrl: 'http://x/back', fetchImpl: stub.f });
  // Paystack may send the subscription before or after the charge: here, before.
  assert.equal(await handleWebhook(bdb, { event: 'subscription.create', data: { subscription_code: sub, email_token: `tok_${sub}`, status: 'active', next_payment_date: '2027-01-16T08:00:00.000Z', plan: { plan_code: 'PLN_1' }, customer: { customer_code: customer } } }), 'subscription_recorded');
  assert.equal(await handleWebhook(bdb, { event: 'charge.success', data: { reference, amount: 1500000, currency: 'NGN', plan: { plan_code: 'PLN_1' }, customer: { customer_code: customer } } }), 'activated');
  return stub;
}

test('the first checkout starts a monthly subscription; Paystack renewals extend the plan, even at an older price', async () => {
  const stub = await subscribe('sub_a', 'CUS_a', 'SUB_a');
  assert.deepEqual(stub.calls[0], { path: '/plan', body: { name: 'Craft Starter', amount: 1500000, interval: 'monthly', currency: 'NGN' } });
  assert.equal(stub.calls[1].body.plan, 'PLN_1');
  const r = await renewalFor(bdb, 'sub_a');
  assert.equal(r?.renews, true);
  assert.equal(r?.next_payment_date?.slice(0, 10), '2027-01-16');

  // The second checkout reuses the Paystack plan.
  const again = paystackStub();
  await startCheckout(bdb, { clientId: 'sub_a', email: 'a@example.test', planCode: 'starter', callbackUrl: 'http://x', fetchImpl: again.f });
  assert.deepEqual(again.calls.map((c) => c.path), ['/transaction/initialize']);

  const before = (await usageFor(db, 'sub_a')).period_end!;
  // A renewal Paystack charged by itself, at ₦14,000 (the price when this owner subscribed): recorded as paid.
  assert.equal(await handleWebhook(bdb, { event: 'charge.success', data: { reference: 'renew_1', amount: 1400000, currency: 'NGN', plan: { plan_code: 'PLN_1' }, customer: { customer_code: 'CUS_a' } } }), 'activated');
  assert.ok(new Date((await usageFor(db, 'sub_a')).period_end!) > new Date(before));
  assert.equal((await bdb.one<{ a: number }>("SELECT amount_kobo AS a FROM payments WHERE reference = 'renew_1'"))!.a, 1400000);
});

test('cancelling stops the renewal on Paystack but keeps the plan to the end of the paid month; it can be turned back on', async () => {
  const stub = paystackStub();
  await subscribe('sub_b', 'CUS_b', 'SUB_b');
  assert.equal(await cancelRenewal(bdb, 'sub_b', stub.f), 1);
  assert.deepEqual(stub.calls.at(-1), { path: '/subscription/disable', body: { code: 'SUB_b', token: 'tok_SUB_b' } });
  assert.equal((await renewalFor(bdb, 'sub_b'))?.renews, false);
  assert.equal((await usageFor(db, 'sub_b')).active, true, 'still paid up');
  // Paystack's own confirmation changes nothing more, and never cuts access early.
  assert.equal(await handleWebhook(bdb, { event: 'subscription.not_renew', data: { subscription_code: 'SUB_b', status: 'non-renewing', customer: { customer_code: 'CUS_b' } } }), 'renewal_stopped');
  assert.equal((await usageFor(db, 'sub_b')).active, true);
  assert.equal(await cancelRenewal(bdb, 'sub_b', stub.f), 0, 'nothing left to cancel');

  assert.equal(await resumeRenewal(bdb, 'sub_b', stub.f), true);
  assert.deepEqual(stub.calls.at(-1), { path: '/subscription/enable', body: { code: 'SUB_b', token: 'tok_SUB_b' } });
  assert.equal((await renewalFor(bdb, 'sub_b'))?.renews, true);
  assert.equal(await updateCardLink(bdb, 'sub_b', stub.f), 'https://paystack.com/manage/subscriptions/abc');
  assert.equal(stub.calls.at(-1)!.path, '/subscription/SUB_b/manage/link');
});

test('if Paystack refuses the cancel, nothing is marked cancelled', async () => {
  await subscribe('sub_c', 'CUS_c', 'SUB_c');
  await assert.rejects(cancelRenewal(bdb, 'sub_c', paystackStub((path) => path === '/subscription/disable').f), PaystackError);
  assert.equal((await renewalFor(bdb, 'sub_c'))?.renews, true);
});

test('a failed renewal pauses the plan; a renewing plan gets no reminders and keeps working through Paystack\'s monthly date', async () => {
  await subscribe('sub_d', 'CUS_d', 'SUB_d');
  // The 30-day period ended yesterday, but Paystack's monthly charge falls today: still working, no "ended" email.
  await bdb.run("UPDATE subscriptions SET period_end = now() - interval '1 day' WHERE client_id = 'sub_d'");
  await db.run("INSERT INTO users (id, email) VALUES ('usr_d', 'd@example.test')");
  await db.run("UPDATE businesses SET user_id = 'usr_d' WHERE id = 'sub_d'");
  assert.equal((await usageFor(db, 'sub_d')).active, true);
  const sent: EmailMessage[] = [];
  const mail: EmailProvider = { name: 'test', async send(m) { sent.push(m); return { provider: 'test', id: null }; } };
  await sendPlanReminders(db, { provider: mail });
  assert.equal(sent.filter((m) => m.to === 'd@example.test').length, 0);

  // The renewal charge fails: the plan pauses, and the owner hears that it ended.
  assert.equal(await handleWebhook(bdb, { event: 'invoice.payment_failed', data: { subscription: { subscription_code: 'SUB_d' }, customer: { customer_code: 'CUS_d' } } }), 'marked_past_due');
  assert.equal((await usageFor(db, 'sub_d')).active, false);
  await sendPlanReminders(db, { provider: mail });
  assert.match(sent.find((m) => m.to === 'd@example.test')!.subject, /has ended/);
});
