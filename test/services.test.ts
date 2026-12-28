/** Billing as a separate service: its contract over signed HTTP, and events through Redis Streams. */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { createClient } from 'redis';
import { verifyRequest, serviceClient, ServiceError } from '../src/platform/internal.ts';
import { RedisBus, STREAM } from '../src/platform/bus.ts';
import { HttpBilling } from '../src/services/billing/api.ts';
import { startBillingServer } from '../src/services/billing/server.ts';
import { HttpMedia } from '../src/services/media/api.ts';
import { startMediaServer } from '../src/services/media/server.ts';
import { placeholderPng } from '../src/core/ai/media.ts';
import { deleteAccount } from '../src/core/auth.ts';
import { HttpConnections } from '../src/services/connections/api.ts';
import { startConnectionsServer } from '../src/services/connections/server.ts';
import { seal } from '../src/core/secrets.ts';
import { setup } from './helpers.ts';

const p = await setup();
const server = startBillingServer(p.billing, 0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => new Promise((r) => server.close(r)));
const mediaServer = startMediaServer(p.media, 0);
await new Promise((r) => mediaServer.once('listening', r));
const mediaBase = `http://127.0.0.1:${(mediaServer.address() as AddressInfo).port}`;
after(() => new Promise((r) => mediaServer.close(r)));

test('core reaches media over signed HTTP: uploads, files and refusals round-trip', async () => {
  const remote = new HttpMedia(mediaBase);
  const png = placeholderPng('1:1');
  const { id } = await remote.addAsset('demo', { kind: 'logo', name: 'logo.png', mime: 'image/png', data: png });
  assert.deepEqual((await remote.asset('demo', id))?.data, png, 'the bytes come back exactly');
  assert.equal(await remote.asset('rival', id), null, 'another business cannot read it');
  assert.deepEqual(await remote.logo('demo'), png);
  assert.ok((await remote.assets('demo')).some((a) => a.id === id && a.kind === 'logo'));
  await assert.rejects(remote.addAsset('demo', { kind: 'logo', name: 'x.gif', mime: 'image/gif', data: png }), (e: unknown) => e instanceof ServiceError && /PNG, JPEG or WebP/.test(e.message));
  await assert.rejects(remote.requestVideo('demo', 999999), (e: unknown) => e instanceof ServiceError && /finished picture/.test(e.message));
  assert.deepEqual(await remote.creatives('demo', { campaignId: 'none' }), []);
  await remote.deleteAsset('demo', id);
  assert.equal(await remote.asset('demo', id), null);
  assert.equal((await fetch(`${mediaBase}/assets/list`, { method: 'POST', body: '{"clientId":"demo"}' })).status, 401, 'unsigned calls are refused');
});

test('another service gets a fresh ad-account token only by a signed call, and every hand-out is recorded with who asked and why', async () => {
  process.env.AIADS_TOKEN_KEY = Buffer.alloc(32, 9).toString('base64');
  const srv = startConnectionsServer(p.connections, 0);
  await new Promise((r) => srv.once('listening', r));
  after(() => new Promise((r) => srv.close(r)));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  await p.connectionsDb.run(`INSERT INTO ad_connections (client_id, platform, status, token_box, accounts, account_id, account_name, currency) VALUES ('demo', 'tiktok', 'connected', ?, '[]', 'adv_1', 'Kemi', 'NGN')`,
    [seal({ access_token: 'tt_secret_token' })]);
  const remote = new HttpConnections(base, 'core');
  assert.deepEqual(await remote.accessToken('demo', 'tiktok', 'publishing cmp_1'), { access_token: 'tt_secret_token', account_id: 'adv_1', currency: 'NGN' });
  assert.equal(await remote.accessToken('rival', 'tiktok', 'publishing'), null, 'never another business\'s token');
  const log = await p.connectionsDb.one<{ caller: string; purpose: string }>("SELECT caller, purpose FROM token_handouts WHERE client_id = 'demo' ORDER BY id DESC LIMIT 1");
  assert.deepEqual(log, { caller: 'core', purpose: 'publishing cmp_1' });
  const list = await remote.list('demo');
  assert.equal(list[0].account_name, 'Kemi');
  assert.ok(!JSON.stringify(list).includes('tt_secret_token'), 'listing connections never includes a token');
  assert.equal((await fetch(`${base}/token`, { method: 'POST', body: '{"clientId":"demo","platform":"tiktok"}' })).status, 401, 'unsigned calls get nothing');
  await assert.rejects(remote.choose('demo', 'tiktok', 'not_mine'), (e: unknown) => e instanceof ServiceError && /not one this connection can read/.test(e.message));
  await p.connectionsDb.run("DELETE FROM ad_connections WHERE client_id = 'demo'");
});

test('"delete my data" reaches every service: core removes the account, billing the plan, media the files; the ledger stays', async () => {
  await p.db.run("INSERT INTO users (id, email) VALUES ('usr_gone', 'gone@example.test')");
  await p.db.run("INSERT INTO businesses (id, user_id, name) VALUES ('biz_gone', 'usr_gone', 'Gone')");
  await p.billing.grantPlan('biz_gone', 'starter', { simulatePayment: true });
  await p.media.addAsset('biz_gone', { kind: 'product', name: 'p.png', mime: 'image/png', data: placeholderPng('1:1') });
  await deleteAccount(p.db, 'usr_gone');
  await p.pump();
  assert.equal(await p.billingDb.one("SELECT 1 FROM subscriptions WHERE client_id = 'biz_gone'"), undefined);
  assert.equal(await p.mediaDb.one("SELECT 1 FROM brand_assets WHERE client_id = 'biz_gone'"), undefined);
  assert.ok(await p.billingDb.one("SELECT 1 FROM ledger_transactions WHERE client_id = 'biz_gone'"), 'the books keep the payment');
  assert.ok(await p.billingDb.one("SELECT 1 FROM payments WHERE client_id = 'biz_gone'"));
});

test('core reaches billing over signed HTTP with the same answers as in one process', async () => {
  const remote = new HttpBilling(base);
  assert.deepEqual(await remote.usage('demo'), await p.billing.usage('demo'));
  assert.deepEqual((await remote.plans()).map((x) => x.code), (await p.billing.plans()).map((x) => x.code));
  assert.equal(await remote.planLimit('nobody'), null);
  assert.equal(await remote.renewal('demo'), null);
  const { reference } = await remote.grantPlan('rival', 'starter', { simulatePayment: true });
  assert.equal((await remote.payment('rival', reference))?.status, 'paid');
  assert.equal(await remote.payment('demo', reference), null, 'a payment is only visible to its own business');
  assert.ok((await remote.overview()).some((b) => b.client_id === 'rival' && b.paid_kobo > 0));
  const balance = await remote.trialBalance();
  for (const c of ['NGN_KOBO']) assert.equal(balance.filter((r) => r.currency === c).reduce((n, r) => n + r.balance, 0), 0);
  // An unsigned Paystack webhook is refused by billing itself.
  assert.deepEqual(await remote.paystackWebhook('{"event":"charge.success"}', 'forged'), { ok: false });
});

test('the allowance answer is reused for a few seconds, so most AI calls need no call to billing; a plan change asks again', async () => {
  let calls = 0;
  const counting = (async (url: string, init: RequestInit) => { if (String(url).includes('/usage')) calls++; return fetch(url, init); }) as typeof fetch;
  const remote = new HttpBilling(base, 'core', counting);
  await Promise.all([remote.usage('demo'), remote.usage('demo'), remote.usage('demo')]);
  await remote.usage('demo');
  assert.equal(calls, 1, 'four checks, one request');
  await remote.grantPlan('demo', 'starter');
  await remote.usage('demo');
  assert.equal(calls, 2, 'after a plan change the next check asks billing again');
  process.env.BILLING_USAGE_CACHE_SECONDS = '0';
  try { await remote.usage('demo'); await remote.usage('demo'); } finally { delete process.env.BILLING_USAGE_CACHE_SECONDS; }
  assert.equal(calls, 4, 'the cache can be switched off');
});

test('unsigned, forged or stale calls are refused; a refusal keeps its plain message', async () => {
  const plain = await fetch(`${base}/usage?client=demo`);
  assert.equal(plain.status, 401);
  const old = Date.now;
  Date.now = () => old() - 10 * 60_000;   // a request signed ten minutes ago
  const stale = serviceClient(base, 'core');
  const pending = stale('GET', '/usage?client=demo');
  Date.now = old;
  await assert.rejects(pending, (e: unknown) => e instanceof ServiceError && e.status === 401);
  assert.equal(verifyRequest('GET', '/usage?client=demo', '', { 'x-craft-caller': 'core', 'x-craft-ts': String(Date.now()), 'x-craft-sig': 'nope' }), null);
  await assert.rejects(new HttpBilling(base).grantPlan('demo', 'no_such_plan'), (e: unknown) => e instanceof ServiceError && e.message === 'Unknown plan.');
  const health = await fetch(`${base}/health`);
  assert.deepEqual(await health.json(), { ok: true, service: 'billing' });
});

const redisUrl = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380';
const redisUp = await (async () => {
  const c = createClient({ url: redisUrl, socket: { connectTimeout: 1000, reconnectStrategy: false } });
  c.on('error', () => {});
  try { await c.connect(); await c.ping(); await c.quit(); return true; } catch { return false; }
})();

test('events through Redis Streams: every service gets each event once; a failing handler leaves it waiting for a retry', { skip: !redisUp && 'Redis is not running (npm run db:up)' }, async () => {
  const bus = new RedisBus(redisUrl);
  const admin = createClient({ url: redisUrl });
  await admin.connect();
  await admin.del(STREAM);
  try {
    const id = `t_${Date.now()}`;
    await bus.publish({ id, type: 'business.deleted', source: 'core', at: new Date().toISOString(), data: { client_id: 'x' } });
    const seen: string[] = [];
    // Two services, each in its own group, both receive it.
    await bus.poll('svc_a', { 'business.deleted': async (e) => { seen.push(`a:${e.id}`); } }, 100);
    await bus.poll('svc_b', { 'business.deleted': async (e) => { seen.push(`b:${e.id}`); } }, 100);
    assert.deepEqual(seen.sort(), [`a:${id}`, `b:${id}`]);
    // Handled and acknowledged: not delivered again.
    assert.equal(await bus.poll('svc_a', { 'business.deleted': async () => { seen.push('again'); } }, 100), 0);
    // A failing handler leaves it pending for a retry.
    await bus.publish({ id: `${id}_2`, type: 'business.deleted', source: 'core', at: new Date().toISOString(), data: { client_id: 'y' } });
    await bus.poll('svc_c', { 'business.deleted': async () => { throw new Error('boom'); } }, 100);
    const pending = await admin.xPending(STREAM, 'svc_c');
    assert.equal(Number((pending as any).pending), 2);
  } finally {
    await admin.del(STREAM);
    await admin.quit();
    await bus.close();
  }
});
