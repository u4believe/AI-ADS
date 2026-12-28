/** Build steps 1–3: login, ledger and billing, AI gateway. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { AuthError, deleteAccount, requestCode, sessionFor, verifyCode } from '../src/core/auth.ts';
import { handleWebhook, startCheckout, verifySignature } from '../src/services/billing/paystack.ts';
import { post as postNow, trialBalance } from '../src/services/billing/ledger.ts';
import { CapReached, createGateway } from '../src/core/ai/gateway.ts';
import { post } from '../src/core/ledger.ts';
import { usageFor } from '../src/core/usage.ts';
import { checkScope } from '../src/core/pipeline/stages.ts';
import { z } from 'zod';
import { fakeProvider, setup } from './helpers.ts';

const p = await setup();
const { db, billingDb: bdb, pump } = p;

test('login by one-time code creates the user and one business; delete my data removes them', async () => {
  let sent = '';
  await requestCode(db, 'Owner@Example.com ', async (_to, code) => { sent = code; });
  await assert.rejects(verifyCode(db, 'owner@example.com', sent === '000000' ? '111111' : '000000'), AuthError);
  const { token, userId, clientId } = await verifyCode(db, 'owner@example.com', sent);
  await assert.rejects(verifyCode(db, 'owner@example.com', sent), /expired/, 'a code works once');
  const session = await sessionFor(db, token);
  assert.equal(session!.clientId, clientId);

  // Logging in again reaches the same business.
  await requestCode(db, 'owner@example.com', async (_to, code) => { sent = code; });
  assert.equal((await verifyCode(db, 'owner@example.com', sent)).clientId, clientId);

  await deleteAccount(db, userId);
  assert.equal(await sessionFor(db, token), null);
  assert.equal(await db.one('SELECT 1 FROM businesses WHERE id = ?', [clientId]), undefined);
});

test('the ledger refuses unbalanced or repeated transactions and cannot be edited', async () => {
  const entries = [
    { account: 'a', direction: 'debit' as const, amount: 100, currency: 'NGN_KOBO' as const },
    { account: 'b', direction: 'credit' as const, amount: 100, currency: 'NGN_KOBO' as const },
  ];
  assert.equal(await bdb.tx((q) => postNow(q, { kind: 'ai_cost', clientId: 'demo', reference: 'test:1', entries })), true);
  assert.equal(await bdb.tx((q) => postNow(q, { kind: 'ai_cost', clientId: 'demo', reference: 'test:1', entries })), false);
  await assert.rejects(bdb.tx((q) => postNow(q, { kind: 'ai_cost', clientId: 'demo', reference: 'test:2', entries: [entries[0], { ...entries[1], amount: 99 }] })), /does not balance/);
  // Core refuses an unbalanced posting before it is even queued.
  await assert.rejects(db.tx((q) => post(q, { kind: 'ai_cost', clientId: 'demo', reference: 'test:2b', entries: [entries[0], { ...entries[1], amount: 99 }] })), /does not balance/);
  // Even bypassing post(), the database itself refuses an unbalanced transaction at commit.
  await assert.rejects(bdb.tx(async (q) => {
    const t = await q.one("INSERT INTO ledger_transactions (kind, client_id, reference) VALUES ('ai_cost', 'demo', 'test:3') RETURNING id");
    await q.run("INSERT INTO ledger_entries (transaction_id, account, direction, amount, currency) VALUES (?, 'a', 'debit', 5, 'NGN_KOBO')", [t!.id]);
  }), /does not balance/);
  await assert.rejects(bdb.run('UPDATE ledger_entries SET amount = 1'), /append-only/);
  await assert.rejects(bdb.run('DELETE FROM ledger_transactions'), /append-only/);
  // Core cannot see billing's tables at all, and billing cannot see core's.
  const own = (d: typeof db, t: string) => d.one("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ?", [t]);
  assert.equal(await own(db, 'ledger_entries'), undefined, 'the ledger moved out of core');
  await assert.rejects(bdb.one('SELECT 1 FROM businesses'), /does not exist/);
});

test('a cost queued by core reaches billing\'s ledger exactly once, even if the event is delivered again', async () => {
  const entries = [
    { account: 'expense:ai', direction: 'debit' as const, amount: 42, currency: 'USD_MICRO' as const },
    { account: 'payable:ai_providers', direction: 'credit' as const, amount: 42, currency: 'USD_MICRO' as const },
  ];
  assert.equal(await db.tx((q) => post(q, { kind: 'ai_cost', clientId: 'demo', reference: 'test:evt', entries })), true);
  assert.equal(await db.tx((q) => post(q, { kind: 'ai_cost', clientId: 'demo', reference: 'test:evt', entries })), false, 'queued once');
  await pump();
  const posted = () => bdb.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM ledger_transactions WHERE reference = 'test:evt'");
  assert.equal((await posted())!.n, 1);
  // The bus may deliver an event twice: billing's inbox makes the repeat do nothing.
  const e = p.bus.events.find((x) => x.data && (x.data as any).reference === 'test:evt')!;
  await p.bus.publish({ ...e });
  await pump();
  assert.equal((await posted())!.n, 1);
  assert.equal(p.bus.dead.length, 0);
});

test('a test payment activates a plan; the same webhook twice changes nothing; debits equal credits', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_fake';
  let sentBody: any;
  const fakeFetch = (async (url: string, init: any) => {
    // The first checkout of a plan creates its monthly Paystack plan.
    if (url.endsWith('/plan')) return new Response(JSON.stringify({ status: true, data: { plan_code: 'PLN_starter' } }), { status: 200 });
    sentBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ status: true, data: { authorization_url: 'https://checkout.paystack.com/x' } }), { status: 200 });
  }) as typeof fetch;
  const { url, reference } = await startCheckout(bdb, { clientId: 'rival', email: 'r@example.test', planCode: 'starter', callbackUrl: 'http://localhost/back', fetchImpl: fakeFetch });
  assert.equal(url, 'https://checkout.paystack.com/x');
  assert.deepEqual([sentBody.amount, sentBody.currency, sentBody.reference, sentBody.plan], [1500000, 'NGN', reference, 'PLN_starter']);
  assert.equal((await usageFor(db, 'rival')).active, false);

  const event = { event: 'charge.success', data: { reference, amount: 1500000, currency: 'NGN', customer: { customer_code: 'CUS_rival' } } };
  const raw = JSON.stringify(event);
  assert.ok(verifySignature(raw, createHmac('sha512', 'sk_test_fake').update(raw).digest('hex')));
  assert.ok(!verifySignature(raw, 'forged'));

  assert.equal(await handleWebhook(bdb, event), 'activated');
  assert.equal(await handleWebhook(bdb, event), 'already_processed');
  const [a, b] = await Promise.all([handleWebhook(bdb, event), handleWebhook(bdb, event)]);
  assert.deepEqual([a, b], ['already_processed', 'already_processed']);
  const usage = await usageFor(db, 'rival');
  assert.equal(usage.active, true);
  const credited = await bdb.one("SELECT COUNT(*)::int AS n FROM ledger_transactions WHERE client_id = 'rival' AND kind = 'subscription_payment'");
  assert.equal(credited!.n, 1);

  // A payment of the wrong amount never activates anything.
  assert.equal(await handleWebhook(bdb, { event: 'charge.success', data: { reference: 'unknown_ref', amount: 1, customer: { customer_code: 'nobody' } } }), 'ignored');
  for (const currency of ['NGN_KOBO', 'USD_MICRO']) {
    const total = (await trialBalance(bdb)).filter((r) => r.currency === currency).reduce((s, r) => s + r.balance, 0);
    assert.equal(total, 0, `${currency} debits equal credits`);
  }
});

test('the AI gateway logs each request with its cost, charges the ledger, and refuses over the cap', async () => {
  const fake = fakeProvider();
  const gateway = createGateway(db, [fake]);
  const out = await gateway.generate({ clientId: 'demo', task: 'smoke_test', promptVersion: 'smoke.v1', system: 's', user: 'u', schema: z.object({}) });
  assert.deepEqual(out, {});
  const row = await db.one("SELECT model, cost_usd_micro, status, prompt_version FROM ai_requests WHERE client_id = 'demo' ORDER BY id DESC LIMIT 1");
  // Haiku 5.5: 1000 × $0.10/M + 500 × $0.50/M = $0.00035 = 350 micro-dollars.
  assert.deepEqual([row!.model, row!.cost_usd_micro, row!.status, row!.prompt_version], ['claude-haiku-5-5', 350, 'ok', 'smoke.v1']);
  await pump();   // the cost reaches billing's ledger as an event
  assert.equal((await usageFor(db, 'demo')).ai_used_usd_micro >= 350, true);

  await bdb.run("UPDATE plans SET ai_cap_usd_micro = 1 WHERE code = 'starter'");
  await assert.rejects(gateway.generate({ clientId: 'demo', task: 'smoke_test', promptVersion: 'smoke.v1', system: 's', user: 'u', schema: z.object({}) }), CapReached);
  assert.equal((await db.one("SELECT status FROM ai_requests ORDER BY id DESC LIMIT 1"))!.status, 'refused_cap');
  await bdb.run("UPDATE plans SET ai_cap_usd_micro = 5000000 WHERE code = 'starter'");
});

test('the gateway fails over to the backup provider during an outage, not on a bad answer', async () => {
  const down = fakeProvider({ fail: () => Object.assign(new Error('overloaded'), { status: 529 }) });
  const backup = fakeProvider();
  const out = await createGateway(db, [down, backup]).generate({ clientId: 'demo', task: 'smoke_test', promptVersion: 'v', system: 's', user: 'u', schema: z.object({}) });
  assert.deepEqual(out, {});
  assert.equal(backup.calls.length, 1);

  const broken = fakeProvider({ fail: () => Object.assign(new Error('bad request'), { status: 400 }) });
  const unused = fakeProvider();
  await assert.rejects(createGateway(db, [broken, unused]).generate({ clientId: 'demo', task: 'smoke_test', promptVersion: 'v', system: 's', user: 'u', schema: z.object({}) }), /bad request/);
  assert.equal(unused.calls.length, 0);
});

test('the scope guard runs through the gateway, on the everyday model', async () => {
  const fake = fakeProvider();
  const gateway = createGateway(db, [fake]);
  assert.equal((await checkScope(gateway, 'demo', 'Write my school assignment')).in_scope, false);
  assert.equal((await checkScope(gateway, 'demo', 'Write an ad for my shoe shop')).in_scope, true);
  assert.equal(fake.calls[0].model, 'qwen/qwen4-max');
});

test('plans off (testing): every business can work, still within a monthly AI allowance', async () => {
  process.env.AIADS_PLANS = 'off';
  process.env.AIADS_TEST_AI_CAP_USD = '0.000001';
  try {
    const u = await usageFor(db, 'rival');
    assert.deepEqual([u.plan, u.active], ['testing', true], 'no plan needed');
    // The allowance still applies: a business over it is refused.
    await db.tx((q) => post(q, { kind: 'ai_cost', clientId: 'rival', reference: 'test:over-cap', memo: 'test',
      entries: [{ account: 'expense:ai', direction: 'debit', amount: 5, currency: 'USD_MICRO' }, { account: 'payable:ai_providers', direction: 'credit', amount: 5, currency: 'USD_MICRO' }] }));
    await pump();
    assert.equal((await usageFor(db, 'rival')).ai_left_usd_micro, 0);
    await assert.rejects(createGateway(db, [fakeProvider()]).generate({ clientId: 'rival', task: 'offers', promptVersion: 't', system: 's', user: 'u', schema: z.object({}) }), CapReached);
  } finally {
    process.env.AIADS_PLANS = 'on';
    delete process.env.AIADS_TEST_AI_CAP_USD;
  }
});
