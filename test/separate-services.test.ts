/** Billing, media and connections as real, separate programs, the way they run on Railway: started, called, stopped. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createClient } from 'redis';
import { deleteAccount } from '../src/core/auth.ts';
import { poolSize } from '../src/core/db.ts';
import { RedisBus } from '../src/platform/bus.ts';
import { relay } from '../src/platform/outbox.ts';
import { HttpBilling } from '../src/services/billing/api.ts';
import { HttpConnections } from '../src/services/connections/api.ts';
import { HttpMedia } from '../src/services/media/api.ts';
import { setup } from './helpers.ts';

// Its own numbered Redis database, so no other test or program sees these events.
const REDIS = 'redis://127.0.0.1:6380/3';
const p = await setup();
const cleaner = createClient({ url: REDIS });
await cleaner.connect();
await cleaner.flushDb();
const PORTS = { billing: 4911, media: 4912, connections: 4913 } as const;
const children: Record<string, ChildProcess> = {};
const base = (s: keyof typeof PORTS) => `http://127.0.0.1:${PORTS[s]}`;
after(async () => {
  for (const c of Object.values(children)) if (c.exitCode === null) c.kill('SIGKILL');
  await cleaner.flushDb();
  await cleaner.quit();
});

async function until<T>(what: string, f: () => Promise<T | false | undefined | null>): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const v = await f().catch(() => false as const);
    if (v) return v as T;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

test('each service starts as its own program and answers signed calls', async () => {
  const schema = (await p.db.one<{ s: string }>('SELECT current_schema() AS s'))!.s;
  for (const [name, port] of Object.entries(PORTS)) {
    children[name] = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `src/services/${name}/main.ts`], {
      stdio: 'ignore',
      env: { ...process.env, NODE_TEST_CONTEXT: '', PORT: String(port), AIADS_DB_SCHEMA: schema, REDIS_URL: REDIS, AIADS_DB_POOL: '3', AIADS_FAKE_AI: '1',
        BILLING_DATABASE_URL: '', MEDIA_DATABASE_URL: '', CONNECTIONS_DATABASE_URL: '', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SENTRY_DSN: '' },
    });
  }
  for (const name of Object.keys(PORTS) as (keyof typeof PORTS)[]) {
    const h = await until(`${name} to be healthy`, async () => { const r = await fetch(`${base(name)}/health`); return r.ok ? await r.json() as { service: string } : false; });
    assert.equal(h.service, name);
  }
  assert.ok((await new HttpBilling(base('billing')).plans()).length > 0);
  assert.deepEqual(await new HttpMedia(base('media')).creatives('demo', { campaignId: 'none' }), []);
  assert.deepEqual(await new HttpConnections(base('connections')).list('demo'), []);
  assert.equal((await fetch(`${base('billing')}/plans`)).status, 401, 'an unsigned call is refused');
});

test('"delete my data" crosses Redis to the separate programs', async () => {
  await p.db.run("INSERT INTO users (id, email) VALUES ('usr_split', 'split@example.test')");
  await p.db.run("INSERT INTO businesses (id, user_id, name) VALUES ('biz_split', 'usr_split', 'Split')");
  await p.mediaDb.run("INSERT INTO creative_profiles (client_id, notes) VALUES ('biz_split', 'likes daylight')");
  await p.connectionsDb.run("INSERT INTO ad_connections (client_id, platform, status, token_box) VALUES ('biz_split', 'meta', 'connected', 'sealed')");
  await deleteAccount(p.db, 'usr_split');
  const bus = new RedisBus(REDIS);
  while (await relay(p.db, bus));
  await until('media to forget the business', async () => !(await p.mediaDb.one("SELECT 1 FROM creative_profiles WHERE client_id = 'biz_split'")));
  await until('connections to forget the business', async () => !(await p.connectionsDb.one("SELECT 1 FROM ad_connections WHERE client_id = 'biz_split'")));
  await bus.close();
});

test('each service stops cleanly when the host asks, as on every deploy', async () => {
  await Promise.all(Object.entries(children).map(async ([name, c]) => {
    const code = new Promise((r) => c.once('exit', (exit, signal) => r(signal ?? exit)));
    c.kill('SIGTERM');
    assert.equal(await code, 0, `${name} exits by itself`);
  }));
});

test('the connection limit is set per program, and never below two', () => {
  assert.equal(poolSize('3'), 3);
  assert.equal(poolSize(undefined), 10);
  assert.equal(poolSize(''), 10);
  assert.equal(poolSize('1'), 10);
});

test('on Railway each program starts directly, so it is told to stop, and has time to finish', () => {
  for (const n of ['web', 'worker', 'billing', 'media', 'connections', 'mobile']) {
    const { deploy } = JSON.parse(readFileSync(new URL(`../deploy/railway.${n}.json`, import.meta.url), 'utf8'));
    assert.match(deploy.startCommand, /^node /, n);
    assert.ok(deploy.drainingSeconds >= 30, n);
  }
});
