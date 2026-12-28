/** The mobile API service against its written contract: every answer the app reads has the agreed shape. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import type { z } from 'zod';
import { createGateway } from '../src/core/ai/gateway.ts';
import { localCoreOps } from '../src/core/ownerops.ts';
import { runNextJob } from '../src/core/pipeline/jobs.ts';
import * as C from '../src/services/mobile/contract.ts';
import { startMobileServer } from '../src/services/mobile/main.ts';
import { ROUTE_LIST } from '../src/services/mobile/router.ts';
import { fakeProvider, setup } from './helpers.ts';

const p = await setup();
const server = startMobileServer(localCoreOps(p), 0);
await new Promise((r) => server.once('listening', r));
after(() => new Promise((r) => server.close(r)));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
let token = '';

async function call<T extends z.ZodTypeAny>(method: string, path: string, schema: T, body?: unknown, status = 200): Promise<z.infer<T>> {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await res.json();
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(json)}`);
  const parsed = schema.safeParse(json);
  assert.ok(parsed.success, `${method} ${path} does not match the contract: ${parsed.success ? '' : parsed.error.message}`);
  return parsed.data;
}
const work = () => runNextJob(p, createGateway(p.db, [fakeProvider()]));

test('the written contract covers every route the mobile API serves, and nothing else', () => {
  assert.deepEqual(C.ROUTES.map((r) => `${r.method} ${r.path}`).sort(), [...ROUTE_LIST].sort());
  const spec = C.openApi();
  assert.equal(Object.values(spec.paths).reduce((n, ops) => n + Object.keys(ops).length, 0), ROUTE_LIST.length);
});

test('an owner signs in on the app and runs a whole campaign; every answer matches the contract', async () => {
  const email = 'contract.owner@example.com';
  await p.db.run("INSERT INTO login_codes (identifier, code_hash, expires_at) VALUES (?, ?, now() + interval '10 minutes')", [email, createHash('sha256').update(`${email}:424242`).digest('hex')]);
  token = (await call('POST', '/api/v1/auth/token', C.TokenPair, { email, code: '424242', device: 'contract test' })).access_token;
  await call('GET', '/api/v1/me', C.Me);
  await call('GET', '/api/v1/interview', C.Interview);
  for (const [question, answer] of Object.entries({ business_name: 'Kemi Leather', business_type: 'fashion_retail', what_they_sell: 'Leather totes', price_ngn: 35000, cost_ngn: 19000,
    converts_where: ['whatsapp'], how_customers_buy: 'WhatsApp, transfer, delivery in Lagos', target_customer: 'Women in Lagos offices', location: 'Lagos', objections: 'Is leather worth it?', monthly_ad_budget_ngn: 150000 })) {
    await call('POST', '/api/v1/interview/answers', C.Saved, { question, answer });
  }
  const me = await call('GET', '/api/v1/me', C.Me);
  assert.deepEqual(me.interview.missing_required, []);
  await p.billing.grantPlan(me.business.id, 'starter');
  const { campaign_id: id } = await call('POST', '/api/v1/campaigns', C.Created, {}, 201);
  await call('GET', '/api/v1/campaigns', C.CampaignList);
  assert.equal((await call('GET', `/api/v1/campaigns/${id}`, C.Campaign)).owner_action, 'wait');
  await work();
  const offers = await call('GET', `/api/v1/campaigns/${id}`, C.Campaign);
  await fetch(`${base}/api/v1/campaigns/${id}/offer`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ offer_id: offers.offers[0].id }) });
  await work();
  const angles = await call('GET', `/api/v1/campaigns/${id}`, C.Campaign);
  assert.equal(angles.stage, 'angle_approval');
  await fetch(`${base}/api/v1/campaigns/${id}/angles`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ angle_ids: angles.angles.slice(0, 3).map((a) => a.id) }) });
  await work();
  const hooks = await call('GET', `/api/v1/campaigns/${id}`, C.Campaign);
  await fetch(`${base}/api/v1/campaigns/${id}/hooks/${hooks.hooks[0].id}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"selected":true}' });
  await fetch(`${base}/api/v1/campaigns/${id}/ads`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  await work();
  assert.equal((await call('GET', `/api/v1/campaigns/${id}`, C.Campaign)).owner_action, 'done');
  const pkg = await call('GET', `/api/v1/campaigns/${id}/package`, C.Package);
  assert.ok(pkg.sections.length >= 3);
  await call('GET', '/api/v1/results', C.Results);
});

test('refusals and errors have the agreed shape and plain messages; sign-in is rate limited per address', async () => {
  const saved = token;
  token = '';
  const unauth = await call('GET', '/api/v1/me', C.ErrorBody, undefined, 401);
  assert.equal(unauth.error.message, 'Please sign in again.');
  token = saved;
  await call('GET', '/api/v1/nowhere', C.ErrorBody, undefined, 404);
  await call('GET', '/api/v1/campaigns/cmp_nope', C.ErrorBody, undefined, 404);
  await call('POST', '/api/v1/interview/answers', C.ErrorBody, { question: 'price_ngn', answer: '' }, 400);
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await fetch(`${base}/api/v1/auth/refresh`, { method: 'POST', body: '{"refresh_token":"crt_x"}' })).status;
  assert.equal(last, 429);
});
