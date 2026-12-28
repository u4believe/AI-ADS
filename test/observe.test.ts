/** Monitoring: request ids across services, request counts, errors to Sentry, SLIs against SLOs, and alerts. */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { serve, serviceClient } from '../src/platform/internal.ts';
import { captureError, flushStats, recordRequest, requestId, withRequest } from '../src/platform/observe.ts';
import { MIN_SAMPLE, sli } from '../src/platform/slo.ts';
import { allSlis, coreSlis } from '../src/core/sli.ts';
import { checkSlos } from '../src/core/alerts.ts';
import { setup } from './helpers.ts';

const p = await setup();

test('one request id follows a request from service to service', async () => {
  let seen: string | undefined;
  const server = serve(0, { 'GET /who': async () => { seen = requestId(); return { id: requestId() }; } });
  await new Promise((r) => server.once('listening', r));
  after(() => new Promise((r) => server.close(r)));
  const call = serviceClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'core');
  const out = await withRequest('req-abc-123', () => call<{ id: string }>('GET', '/who'));
  assert.equal(out.id, 'req-abc-123');
  assert.equal(seen, 'req-abc-123');
});

test('request counts are saved per minute, with server errors and slow answers counted apart', async () => {
  recordRequest('api_v1', 200, 40);
  recordRequest('api_v1', 500, 30);
  recordRequest('api_v1', 200, 5000);
  await flushStats(p.db);
  const r = await p.db.one<{ total: number; errors: number; slow: number }>("SELECT SUM(total)::int AS total, SUM(errors)::int AS errors, SUM(slow)::int AS slow FROM http_stats WHERE route = 'api_v1'");
  assert.deepEqual(r, { total: 3, errors: 1, slow: 1 });
});

test('an unexpected error goes to Sentry with its service and request id; nothing is sent without a DSN', async () => {
  const sent: { url: string; body: string; auth: string }[] = [];
  const f = (async (url: string, init: RequestInit) => { sent.push({ url, body: String(init.body), auth: String((init.headers as any)['X-Sentry-Auth']) }); return new Response('{}'); }) as typeof fetch;
  await captureError(new Error('no DSN'), {}, f);
  assert.equal(sent.length, 0);
  process.env.SENTRY_DSN = 'https://publickey@o1.ingest.sentry.io/42';
  try {
    await withRequest('req-sentry-1', () => captureError(new Error('boom'), { route: 'GET /x' }, f));
  } finally { delete process.env.SENTRY_DSN; }
  assert.equal(sent[0].url, 'https://o1.ingest.sentry.io/api/42/envelope/');
  assert.match(sent[0].auth, /sentry_key=publickey/);
  const event = JSON.parse(sent[0].body.trim().split('\n')[2]);
  assert.equal(event.exception.values[0].value, 'boom');
  assert.equal(event.tags.request_id, 'req-sentry-1');
});

test('an SLI with too few events is shown but never judged; enough events are judged against the target', () => {
  assert.equal(sli({ key: 'k', service: 's', name: 'n', why: 'w', value: 50, unit: '%', target: 99, kind: 'min', window: '7 days', sample: MIN_SAMPLE - 1 }).ok, null);
  assert.equal(sli({ key: 'k', service: 's', name: 'n', why: 'w', value: 50, unit: '%', target: 99, kind: 'min', window: '7 days', sample: 100 }).ok, false);
  assert.equal(sli({ key: 'k', service: 's', name: 'n', why: 'w', value: 30, unit: 's', target: 60, kind: 'max', window: 'now', sample: null }).ok, true);
});

test('campaign step SLIs come from the job queue; an owner-caused refusal is not counted as Craft failing', async () => {
  await p.db.run("INSERT INTO campaigns (id, client_id) VALUES ('cmp_sli', 'demo')");
  for (let i = 0; i < 24; i++) {
    await p.db.run("INSERT INTO jobs (client_id, campaign_id, stage, status, created_at, updated_at) VALUES ('demo', 'cmp_sli', 'offers', 'done', now() - interval '60 seconds', now())");
  }
  await p.db.run("INSERT INTO jobs (client_id, campaign_id, stage, status, error) VALUES ('demo', 'cmp_sli', 'hooks', 'failed', 'Error: provider down')");
  await p.db.run("INSERT INTO jobs (client_id, campaign_id, stage, status, error) VALUES ('demo', 'cmp_sli', 'hooks', 'failed', 'CapReached: allowance used up')");
  const s = await coreSlis(p.db);
  const ok = s.find((x) => x.key === 'core.steps_succeed')!;
  assert.equal(ok.sample, 25, 'the allowance refusal is left out');
  assert.equal(ok.value, 96);
  assert.equal(ok.ok, false);
  const p95 = s.find((x) => x.key === 'core.steps_p95')!;
  assert.ok(p95.value! >= 59 && p95.value! <= 61);
  assert.equal(p95.ok, true);
  // Billing's and media's SLIs arrive through their contracts.
  const all = await allSlis(p.db);
  assert.ok(all.some((x) => x.key === 'billing.ledger_balanced' && x.ok === true));
  assert.ok(all.some((x) => x.key === 'media.pictures'));
});

test('a missed SLO emails the admins once an hour, not every five minutes', async () => {
  await p.db.run("UPDATE users SET is_admin = true WHERE id = 'user_demo'");
  const missed = await checkSlos(p.db, { now: new Date('2027-01-05T10:05:00Z') });
  assert.ok(missed.some((s) => s.key === 'core.steps_succeed'));
  await checkSlos(p.db, { now: new Date('2027-01-05T10:40:00Z') });
  const n = await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM email_log WHERE kind = 'slo_alert' AND dedupe_key LIKE 'slo:core.steps_succeed:%'");
  assert.equal(n!.n, 1);
  await checkSlos(p.db, { now: new Date('2027-01-05T11:01:00Z') });
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM email_log WHERE kind = 'slo_alert' AND dedupe_key LIKE 'slo:core.steps_succeed:%'"))!.n, 2);
});
