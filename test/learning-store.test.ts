/** The learning store: apart from owners' data, learned from only with permission, pictures in a bucket of their own. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { after, test } from 'node:test';
import pg from 'pg';
import { createGateway } from '../src/core/ai/gateway.ts';
import { generateImage, imageModel, placeholderPng } from '../src/core/ai/media.ts';
import { defaultDatabaseUrl, migrate, openDb, serviceSchemaNames } from '../src/core/db.ts';
import { saveLibraryAd } from '../src/core/library/ads.ts';
import { markChecked, uncheckedWordings } from '../src/core/library/client-details.ts';
import { analyzeLibraryAd, analyzePending } from '../src/core/library/analyze.ts';
import { movePicturesToStorage } from '../src/core/library/move-files.ts';
import { setAccountPermission, setAdPermission } from '../src/core/library/permission.ts';
import { learningStore } from '../src/core/library/store.ts';
import { migrationsDir } from '../src/core/root.ts';
import { benchmarksFrom, campaignSummaries } from '../src/core/adresults/benchmarks.ts';
import { as, fakeProvider, ok, refused, setup } from './helpers.ts';

const p = await setup();
const db = p.learningDb;
const gateway = createGateway(p.db, [fakeProvider()]);
const by = 'admin@example.com';
await db.run("INSERT INTO meta_ad_accounts (id, name, account_label, currency) VALUES ('act_1', 'Clients', 'CLIENTS', 'NGN')");
const ad = (n: number, o: object = {}) => saveLibraryAd(db, {
  source: 'meta_account', platform: 'meta', externalId: `c${n}`, accountId: 'act_1', market: 'NG', advertiser: 'CLIENTS', businessType: 'skincare',
  adText: 'Dark spots after pimples? Pay on delivery in Lagos.', startedOn: '2026-09-01', stoppedOn: '2026-09-20', ...o });
const evidence = async (id: string) => (await db.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM pattern_evidence WHERE ad_id = ?', [id]))!.n;
const permission = async (id: string) => (await db.one<{ p: string }>('SELECT permission AS p FROM library_ads WHERE id = ?', [id]))!.p;

test('the learning store sees none of core\'s tables, and core\'s schema holds none of its', async () => {
  await assert.rejects(db.one('SELECT 1 FROM businesses'), /does not exist/);
  assert.equal(await p.db.one("SELECT 1 FROM information_schema.tables WHERE table_schema = ? AND table_name IN ('library_ads', 'patterns', 'ad_results', 'meta_ad_accounts')", [p.schema]), undefined);
});

test('ads are learned from only with permission; withdrawing it takes them out of the memory', async () => {
  const one = (await ad(1)).id;
  const two = (await ad(2)).id;
  assert.equal(await permission(one), 'pending');
  assert.deepEqual(await analyzePending(db, gateway), { done: 0, failed: [] });

  assert.equal(await setAccountPermission(db, 'act_1', { permission: 'patterns', note: 'Agreed', by }), 2);
  await markChecked(db, (await uncheckedWordings(db)).map((w) => w.key), by);
  await analyzeLibraryAd(db, gateway, one);
  await analyzeLibraryAd(db, gateway, two);
  assert.ok(await evidence(one) > 0);
  const three = (await ad(3)).id;
  assert.equal(await permission(three), 'patterns', 'an ad that arrives later follows its account');

  // One client says no: their ad goes, the other ad's evidence stays, and the account's answer no longer changes it.
  await setAdPermission(db, one, { permission: 'refused', note: 'Client said no', by });
  assert.equal(await evidence(one), 0);
  assert.ok(await evidence(two) > 0);
  await assert.rejects(analyzeLibraryAd(db, gateway, one), /was refused/);
  await setAccountPermission(db, 'act_1', { permission: 'training', note: 'Agreed to training', by });
  assert.deepEqual([await permission(one), await permission(two)], ['refused', 'training']);
  await ad(1, { headline: 'New headline' });
  assert.equal(await permission(one), 'refused', 'a later sync does not undo the answer');

  // Everyone says no: the patterns that came only from these ads are gone too. Agreeing again brings them back.
  await setAccountPermission(db, 'act_1', { permission: 'refused', note: null, by });
  assert.equal(await db.one("SELECT 1 FROM patterns WHERE business_type = 'skincare'"), undefined);
  await setAccountPermission(db, 'act_1', { permission: 'patterns', note: 'Agreed again', by });
  assert.ok(await evidence(two) > 0);
  assert.equal(await evidence(one), 0);
});

test('ads anyone can see in a public library may be studied, not trained on; a refused account leaves the benchmarks', async () => {
  const { id } = await saveLibraryAd(db, { source: 'manual', platform: 'meta', externalId: 'pub1', market: 'NG', adText: 'Hello Lagos' });
  assert.equal(await permission(id), 'patterns');
  const imp = await db.one<{ id: number }>("INSERT INTO ad_imports (account, source, level, currency, rows_read, rows_saved, file_sha256) VALUES ('CLIENTS', 'cli', 'campaign', 'NGN', 1, 1, 'x') RETURNING id");
  await db.run("INSERT INTO ad_campaign_map (account, campaign_key, campaign_label, business_type, source) VALUES ('CLIENTS', 'soap', 'soap', 'skincare', 'back_office')");
  await db.run("INSERT INTO ad_results (account, level, campaign_name, period_start, period_end, objective, currency, spend_minor, results, result_indicator, raw, import_id) VALUES ('CLIENTS', 'campaign', 'soap', '2026-09-01', '2026-09-01', 'Leads', 'NGN', 900000, 10, 'actions:offsite_conversion.fb_pixel_lead', '{}', ?)", [imp!.id]);
  assert.equal(benchmarksFrom(await campaignSummaries(db)).length, 1);
  await setAccountPermission(db, 'act_1', { permission: 'refused', note: null, by });
  assert.equal(benchmarksFrom(await campaignSummaries(db)).length, 0);
  assert.equal((await campaignSummaries(db)).length, 1, 'still listed in the back office');
});

test('a hook still has to name a real pattern, and adding a pattern twice keeps one', async () => {
  const pattern = { name: 'Same pattern', business_type: 'general', stage: 'hook', language_style: 'english', strength: 0.5, summary: 'A summary long enough.', template: '[Thing] for [person]', why_it_works: 'Because it is clear.' };
  const a = await ok(p, as('admin'), 'add_pattern', pattern);
  assert.equal((await ok(p, as('admin'), 'add_pattern', pattern)).pattern_id, a.pattern_id);
  assert.match(await refused(p, as('copywriter'), 'get_pattern', { pattern_id: 'pat_none' }), /No pattern/);
});

test('pictures go to the learning bucket, never the owners\' one, and older ones can be moved', async () => {
  const png = placeholderPng('1:1');
  const { id } = await saveLibraryAd(db, { source: 'manual', platform: 'meta', externalId: 'pic1', market: 'NG', screenshot: { data: png, type: 'image/png' } });
  Object.assign(process.env, { SUPABASE_URL: 'https://x.example', SUPABASE_SERVICE_ROLE_KEY: 'k' });
  try {
    const files = new Map<string, Buffer>();
    const f = (async (url: any, init: any = {}) => {
      const u = String(url);
      if (u.includes('/storage/v1/bucket')) return new Response('{"public":false}');
      const key = u.split('/object/')[1]!.replace('authenticated/', '');
      if (init.method === 'POST') { files.set(key, Buffer.from(init.body)); return new Response('{}'); }
      return files.has(key) ? new Response(new Uint8Array(files.get(key)!)) : new Response('', { status: 404 });
    }) as typeof fetch;
    assert.equal(await movePicturesToStorage(db, f), 1);
    assert.equal(await movePicturesToStorage(db, f), 0);
    assert.ok([...files.keys()].every((k) => k.startsWith('craft-learning/')));
    const row = await db.one<any>('SELECT screenshot, blob_key FROM library_ads WHERE id = ?', [id]);
    assert.equal(row.screenshot, null);
    assert.deepEqual(await learningStore.loadBytes({ blob_key: row.blob_key }, f), png);
    process.env.LEARNING_BUCKET = 'craft-media';
    assert.throws(() => learningStore.objectStorage(), /must be different/);
  } finally {
    for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'LEARNING_BUCKET']) delete process.env[k];
  }
});

test('the store builds itself on an empty database of its own, and migrating moves existing rows untouched', async () => {
  const base = `sep_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const names = serviceSchemaNames(base);
  const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
  await admin.connect();
  const own = openDb(defaultDatabaseUrl(), names.learning, { only: true });
  after(async () => { await own.close(); await admin.query(`DROP SCHEMA IF EXISTS ${names.learning} CASCADE`); await admin.end(); });
  for (let i = 0; i < 2; i++) await migrate(own, { dir: join(migrationsDir(), 'learning'), schema: names.learning, names });
  const columns = (schema: string) => admin.query(`SELECT table_name, column_name, data_type, is_nullable, column_default IS NOT NULL AS d FROM information_schema.columns
    WHERE table_schema = $1 AND table_name <> 'schema_migrations' ORDER BY 1, 2`, [schema]).then((r) => r.rows);
  assert.deepEqual(await columns(names.learning), await columns(serviceSchemaNames(p.schema).learning), 'built fresh or moved from core, the tables are the same');
});

test('picture requests carry the no-collection rule, and a blank model setting means the default', async () => {
  const kept = { m: process.env.AIADS_IMAGE_MODEL, k: process.env.OPENROUTER_API_KEY };
  process.env.AIADS_IMAGE_MODEL = ''; process.env.OPENROUTER_API_KEY = 'k';
  try {
    assert.equal(imageModel(), 'openai/gpt-image-2.5-sunburst');
    let body: any;
    await generateImage({ prompt: 'x', aspectRatio: '1:1', references: [] }, (async (_u: any, init: any) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ data: [{ b64_json: 'AA==' }] })); }) as typeof fetch);
    assert.deepEqual(body.provider, { data_collection: 'deny' });
  } finally {
    if (kept.m === undefined) delete process.env.AIADS_IMAGE_MODEL; else process.env.AIADS_IMAGE_MODEL = kept.m;
    if (kept.k === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = kept.k;
  }
});

test('a new bucket is private and leaves the size limit to the project', async () => {
  const { objectStore } = await import('../src/platform/objectstore.ts');
  const sent: any[] = [];
  const store = objectStore(() => ({ url: 'https://x.test', key: 'k', bucket: 'b' }));
  const fake = (async (_u: string, i: any) => { if (i.method === 'POST') { sent.push(JSON.parse(i.body)); return new Response('{}'); } return new Response('{}', { status: 400 }); }) as unknown as typeof fetch;
  assert.equal(await store.ensureBucket(fake), true);
  assert.deepEqual(sent, [{ id: 'b', name: 'b', public: false }]);
});
