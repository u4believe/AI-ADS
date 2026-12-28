/** Month-split tables: the migration keeps every existing row, upkeep adds months ahead and drops expired ones. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import pg from 'pg';
import { defaultDatabaseUrl, openDb } from '../src/core/db.ts';
import { dropExpiredPartitions, ensurePartitions } from '../src/platform/partitions.ts';
import { moveFilesToStorage } from '../src/services/media/move-files.ts';
import { setup } from './helpers.ts';

const p = await setup();

test('the migration splits a table that already holds months of rows, keeping every row, its ids and the next id', async () => {
  const schema = `tp_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
  const db = openDb(defaultDatabaseUrl(), schema, { only: true });
  after(() => db.close());
  // The table as it is before the migration: one plain table with its primary key and two indexes.
  await db.exec(`CREATE TABLE ai_requests (id BIGSERIAL PRIMARY KEY, client_id TEXT NOT NULL, model TEXT, cost_usd_micro BIGINT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE INDEX ai_requests_client ON ai_requests (client_id, created_at); CREATE INDEX ai_requests_model ON ai_requests (model, created_at);
    INSERT INTO ai_requests (client_id, model, created_at) VALUES ('a', 'm', now() - interval '7 months'), ('a', 'm', now() - interval '2 months'), ('b', 'm', now());`);
  await db.exec(readFileSync(new URL('../migrations/026_partition_ai_log.sql', import.meta.url), 'utf8'));
  const rows = await db.all<{ id: number; client_id: string }>('SELECT id, client_id FROM ai_requests ORDER BY id');
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3]);
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent WHERE p.relname = 'ai_requests'"))!.n >= 11, true, 'a partition per month from the oldest row to three months ahead, plus the default');
  assert.equal((await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM ai_requests_p_default'))!.n, 0, 'no row fell into the default partition');
  const next = await db.one<{ id: number }>("INSERT INTO ai_requests (client_id) VALUES ('c') RETURNING id");
  assert.equal(next!.id, 4, 'new rows carry on from the old ids');
  // Expired months go in one step; recent ones stay.
  const dropped = await dropExpiredPartitions(db, 'ai_requests', 6);
  assert.ok(dropped.length >= 2);
  assert.deepEqual((await db.all<{ id: number }>('SELECT id FROM ai_requests ORDER BY id')).map((r) => r.id), [2, 3, 4]);
});

test('upkeep makes the months ahead once, and leaves partitioned tables in every service working', async () => {
  const future = new Date(Date.now() + 120 * 86_400_000);
  assert.ok(await ensurePartitions(p.db, 'ai_requests', 3, future) >= 1);
  assert.equal(await ensurePartitions(p.db, 'ai_requests', 3, future), 0, 'running it again changes nothing');
  await ensurePartitions(p.connectionsDb, 'connected_ad_results');
  await ensurePartitions(p.mediaDb, 'ai_requests');
  await p.connectionsDb.run("INSERT INTO connected_ad_results (client_id, platform, account_id, ad_id, day, spend_micro) VALUES ('demo', 'meta', 'a', 'ad1', current_date, 5) ON CONFLICT (client_id, platform, account_id, ad_id, day) DO UPDATE SET spend_micro = 9");
  await p.connectionsDb.run("INSERT INTO connected_ad_results (client_id, platform, account_id, ad_id, day, spend_micro) VALUES ('demo', 'meta', 'a', 'ad1', current_date, 5) ON CONFLICT (client_id, platform, account_id, ad_id, day) DO UPDATE SET spend_micro = 9");
  assert.equal((await p.connectionsDb.one<{ s: number }>("SELECT spend_micro AS s FROM connected_ad_results WHERE ad_id = 'ad1'"))!.s, 9, 'upserts still work on the split table');
});

test('files still in the database move to object storage, and the move can be run again safely', async () => {
  const stored = new Map<string, Buffer>();
  const f = (async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/storage/v1/bucket/craft-media')) return new Response(JSON.stringify({ id: 'craft-media', public: false }));
    const m = /\/storage\/v1\/object\/(?:authenticated\/)?craft-media\/(.+)$/.exec(url);
    if (m && init.method === 'POST') { stored.set(m[1], Buffer.from(init.body as Uint8Array)); return new Response('{}'); }
    if (m) return stored.has(m[1]) ? new Response(new Uint8Array(stored.get(m[1])!)) : new Response('', { status: 404 });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  await p.mediaDb.run("INSERT INTO brand_assets (client_id, kind, name, mime, data) VALUES ('demo', 'logo', 'l.png', 'image/png', ?)", [Buffer.from('logo-bytes')]);
  await assert.rejects(moveFilesToStorage(p.mediaDb, { fetchImpl: f }), /SUPABASE_URL/);
  Object.assign(process.env, { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key' });
  try {
    assert.equal(await moveFilesToStorage(p.mediaDb, { fetchImpl: f }), 1);
    const row = await p.mediaDb.one<{ data: Buffer | null; blob_key: string }>("SELECT data, blob_key FROM brand_assets WHERE name = 'l.png'");
    assert.equal(row!.data, null, 'the database copy is emptied');
    assert.equal(stored.get(row!.blob_key)!.toString(), 'logo-bytes');
    assert.equal(await moveFilesToStorage(p.mediaDb, { fetchImpl: f }), 0, 'nothing is moved twice');
  } finally {
    delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
});
