/** Usage measured apart for the web app and the mobile app, kept small and private, and erased with the account. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { deleteAccount } from '../src/core/auth.ts';
import { flushActivity, parseClient, pruneActivity, recordActivity, screenName, usageReport } from '../src/core/activity.ts';
import { localCoreOps } from '../src/core/ownerops.ts';
import { coreSlis } from '../src/core/sli.ts';
import { handleMobile } from '../src/services/mobile/router.ts';
import { setup } from './helpers.ts';

const p = await setup();

test('clients and screens are recognised; ids never reach a screen name', () => {
  assert.deepEqual(parseClient('android/0.1.0'), { client: 'android', version: '0.1.0' });
  assert.deepEqual(parseClient('Web'), { client: 'web', version: null });
  assert.deepEqual(parseClient('curl/8.0'), { client: 'unknown', version: null });
  assert.equal(screenName('/campaigns/cmp_1a2b3c4d5e/studio?x=1'), '/campaigns/:id/studio');
  assert.equal(screenName('/api/creative/media/123'), '/api/creative/media/:id');
  assert.equal(screenName('GET /campaigns/{id}'), 'GET /campaigns/:id');
});

test('the app\'s calls are counted for the Android app with the owner and version; the web app\'s pages apart', async () => {
  const email = 'usage.owner@example.com';
  await p.db.run("INSERT INTO login_codes (identifier, code_hash, expires_at) VALUES (?, ?, now() + interval '10 minutes')", [email, createHash('sha256').update(`${email}:111222`).digest('hex')]);
  const core = localCoreOps(p);
  const ask = (method: string, path: string, body = '', token?: string) => handleMobile(core, { method, path, body, headers: { 'x-craft-client': 'android/0.1.0', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  const tokens = (await ask('POST', '/api/v1/auth/token', JSON.stringify({ email, code: '111222' }))).body as { access_token: string };
  await ask('GET', '/api/v1/me', '', tokens.access_token);
  await ask('GET', '/api/v1/campaigns/cmp_nope', '', tokens.access_token);
  await ask('POST', '/api/v1/usage/screens', JSON.stringify({ screen: 'Home' }), tokens.access_token);
  await ask('POST', '/api/v1/usage/screens', JSON.stringify({ screen: 'Home' }), tokens.access_token);
  recordActivity({ client: 'web', screen: '/dashboard', status: 200, ms: 800, userId: 'user_demo', businessId: 'demo' });
  recordActivity({ client: 'web', screen: '/campaigns/cmp_abcdef123/studio', status: 200, ms: 2500, userId: 'user_demo', businessId: 'demo' });
  recordActivity({ client: 'web', screen: '/campaigns/cmp_zzzzzz999/studio', status: 500, ms: 10 });
  await flushActivity(p.db);

  const r = await usageReport(p.db);
  const android = r.clients.find((c) => c.client === 'android')!;
  const web = r.clients.find((c) => c.client === 'web')!;
  assert.equal(android.dau, 1);
  assert.deepEqual(android.top_screens, [{ screen: 'Home', views: 2, avg_ms: android.top_screens[0].avg_ms }]);
  assert.ok(android.top_endpoints.some((e) => e.screen === 'GET /me'));
  assert.deepEqual(android.versions, [{ version: '0.1.0', users: 1 }]);
  assert.equal(web.dau, 1);
  assert.deepEqual(web.top_screens.map((s) => [s.screen, s.views]), [['/campaigns/:id/studio', 2], ['/dashboard', 1]]);
  assert.equal(web.error_pct, 33.3);
  assert.ok(r.businesses.some((b) => b.business_id === 'demo'));
  // No IP addresses or devices anywhere.
  const cols = await p.db.all<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name IN ('usage_hourly', 'usage_daily', 'usage_monthly')");
  assert.ok(!cols.some((c) => /ip|agent|device/i.test(c.column_name)));
  // Each app has its own availability and speed SLIs.
  const slis = await coreSlis(p.db);
  assert.ok(slis.some((s) => s.key === 'web.availability') && slis.some((s) => s.key === 'android.availability'));
});

test('daily detail older than 13 months becomes monthly totals; "delete my data" erases an owner\'s usage', async () => {
  await p.db.run("INSERT INTO usage_daily (day, client, user_id, business_id, views) VALUES (current_date - 420, 'web', 'user_demo', 'demo', 5), (current_date - 421, 'web', 'user_demo', 'demo', 3)");
  await pruneActivity(p.db);
  assert.equal(await p.db.one("SELECT 1 FROM usage_daily WHERE day < current_date - 400"), undefined);
  const m = await p.db.one<{ active_days: number; views: number }>("SELECT SUM(active_days)::int AS active_days, SUM(views)::int AS views FROM usage_monthly WHERE business_id = 'demo'");
  assert.deepEqual(m, { active_days: 2, views: 8 });

  const u = (await p.db.one<{ id: string }>("SELECT id FROM users WHERE email = 'usage.owner@example.com'"))!.id;
  assert.ok(await p.db.one('SELECT 1 FROM usage_daily WHERE user_id = ?', [u]));
  await deleteAccount(p.db, u);
  assert.equal(await p.db.one('SELECT 1 FROM usage_daily WHERE user_id = ?', [u]), undefined);
});
