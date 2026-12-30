/** Each service can run on a database of its own: its own migrations build every table it needs, from nothing. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { after, test } from 'node:test';
import pg from 'pg';
import { defaultDatabaseUrl, migrate, onCoreServer, openDb } from '../src/core/db.ts';
import { migrationsDir } from '../src/core/root.ts';
import { LocalBilling } from '../src/services/billing/api.ts';
import { billingHandlers } from '../src/services/billing/handlers.ts';
import { LocalConnections } from '../src/services/connections/api.ts';
import { LocalMedia } from '../src/services/media/api.ts';
import { placeholderPng } from '../src/core/ai/media.ts';

// A stand-in for three new, empty databases: schemas that core never touched (core's migrations never run here).
const base = `sep_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
const names = { core: `${base}_core_unused`, billing: `${base}_billing`, media: `${base}_media`, connections: `${base}_connections`, learning: `${base}_learning` };
const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
await admin.connect();
after(async () => { for (const n of Object.values(names)) await admin.query(`DROP SCHEMA IF EXISTS ${n} CASCADE`); await admin.end(); });
const open = async (svc: 'billing' | 'media' | 'connections' | 'learning') => {
  const db = openDb(defaultDatabaseUrl(), names[svc], { only: true });
  after(() => db.close());
  await migrate(db, { dir: join(migrationsDir(), svc), schema: names[svc], names });
  await migrate(db, { dir: join(migrationsDir(), svc), schema: names[svc], names });   // running again changes nothing
  return db;
};

test('billing builds its tables, plans, ledger guards and internal account on an empty database', async () => {
  const db = await open('billing');
  const b = new LocalBilling(db);
  assert.deepEqual((await b.plans()).map((p) => p.code), ['starter', 'growth']);
  assert.ok(await db.one("SELECT 1 FROM subscriptions WHERE client_id = 'craft_internal'"));
  await b.grantPlan('biz_new', 'starter');
  assert.equal((await b.usage('biz_new')).active, true);
  // A cost arriving as an event is posted; the ledger stays append-only and balanced.
  const h = billingHandlers(db)['ledger.post']!;
  await h({ id: 'e1', type: 'ledger.post', source: 'core', at: new Date().toISOString(), data: { kind: 'ai_cost', client_id: 'biz_new', reference: 'ai:1',
    entries: [{ account: 'expense:ai', direction: 'debit', amount: 10, currency: 'USD_MICRO' }, { account: 'payable:ai_providers', direction: 'credit', amount: 10, currency: 'USD_MICRO' }] } });
  assert.equal((await b.usage('biz_new')).ai_used_usd_micro, 10);
  await assert.rejects(db.run('DELETE FROM ledger_entries'), /append-only/);
  await assert.rejects(db.tx(async (q) => {
    const t = await q.one("INSERT INTO ledger_transactions (kind, client_id, reference) VALUES ('ai_cost', 'x', 'bad') RETURNING id");
    await q.run("INSERT INTO ledger_entries (transaction_id, account, direction, amount, currency) VALUES (?, 'a', 'debit', 5, 'NGN_KOBO')", [t!.id]);
  }), /does not balance/);
});

test('media and connections build their tables, with their logs and results already split by month', async () => {
  const mdb = await open('media');
  const m = new LocalMedia(mdb);
  const { id } = await m.addAsset('biz_new', { kind: 'logo', name: 'l.png', mime: 'image/png', data: placeholderPng('1:1') });
  assert.ok((await m.asset('biz_new', id))?.data.length);
  assert.equal((await mdb.one<{ k: string }>("SELECT c.relkind AS k FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = 'ai_requests' AND n.nspname = current_schema()"))!.k, 'p');
  await mdb.run("INSERT INTO ai_requests (client_id, task, prompt_version, input, status) VALUES ('biz_new', 'creative_image', 'media', '{}', 'ok')");

  const cdb = await open('connections');
  const c = new LocalConnections(cdb);
  assert.deepEqual(await c.list('biz_new'), []);
  assert.equal((await cdb.one<{ k: string }>("SELECT c.relkind AS k FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = 'connected_ad_results' AND n.nspname = current_schema()"))!.k, 'p');
  await cdb.run("INSERT INTO connected_ad_results (client_id, platform, account_id, ad_id, day) VALUES ('biz_new', 'meta', 'a', 'ad', current_date)");
});

test('a service knows whether it is on core\'s database server, whatever login it uses', () => {
  const core = 'postgresql://postgres:pw@db.example.com:5432/postgres';
  assert.equal(onCoreServer(undefined, core), true);
  assert.equal(onCoreServer('postgresql://craft_billing:pw2@db.example.com:5432/postgres', core), true, 'its own login on the same server');
  assert.equal(onCoreServer('postgresql://postgres:pw@billing.example.com:5432/postgres', core), false, 'a database of its own');
});
