/** The ad library: Nigerian ads saved by hand, AI breakdowns, patterns, and the three official reference sources. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createGateway } from '../src/core/ai/gateway.ts';
import { daysRunning, LibraryError, markStillRunning, parseAdLink, saveLibraryAd } from '../src/core/library/ads.ts';
import { analyzeLibraryAd, INTERNAL_CLIENT } from '../src/core/library/analyze.ts';
import { bigQuery, googleCredentials, importGoogleNigerianAdvertisers, importGoogleRemovalReasons, importMetaAds, importTikTokAds } from '../src/core/library/sources.ts';
import { checkSimilarity } from '../src/core/similarity.ts';
import { fakeProvider, setup } from './helpers.ts';

const p = await setup();
const db = p.learningDb;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('library links are read for platform and ad id', () => {
  assert.deepEqual(parseAdLink('https://www.facebook.com/ads/library/?id=1234567890&country=NG'), { platform: 'meta', externalId: '1234567890', url: 'https://www.facebook.com/ads/library/?id=1234567890&country=NG' });
  assert.equal(parseAdLink('https://library.tiktok.com/ads/detail/?ad_id=7412345678901234').externalId, '7412345678901234');
  assert.equal(parseAdLink('https://ads.tiktok.com/business/creativecenter/topads/7300000000000000/pc/en').platform, 'tiktok');
  assert.deepEqual([parseAdLink('https://adstransparency.google.com/advertiser/AR123/creative/CR456?region=NG').platform, parseAdLink('https://adstransparency.google.com/advertiser/AR123/creative/CR456?region=NG').externalId], ['google', 'CR456']);
  assert.equal(parseAdLink('https://youtu.be/abc123').externalId, 'abc123');
  assert.equal(parseAdLink('https://www.instagram.com/reel/Cx9_abc/').externalId, 'Cx9_abc');
  assert.throws(() => parseAdLink('not a link'), LibraryError);
});

test('a Nigerian ad is saved, updated without losing what was typed, and its screenshot kept intact', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 0, 255]);
  const first = await saveLibraryAd(db, {
    source: 'manual', platform: 'meta', externalId: '111', url: 'https://www.facebook.com/ads/library/?id=111', market: 'NG',
    advertiser: 'SoundHub Lagos', adText: 'Abeg, your party no go dull again. JBL PartyBox, original with receipt.', headline: 'Pay on delivery in Lagos',
    startedOn: '2026-10-01', lastSeenRunning: '2026-11-15', screenshot: { data: png, type: 'image/png' },
  });
  assert.equal(first.created, true);
  const again = await saveLibraryAd(db, { source: 'manual', platform: 'meta', externalId: '111', market: 'NG', advertiser: '', notes: 'Comments full of "how much?"' });
  assert.deepEqual(again, { id: first.id, created: false });
  const row = await db.one('SELECT advertiser, ad_text, notes, screenshot FROM library_ads WHERE id = ?', [first.id]);
  assert.equal(row!.advertiser, 'SoundHub Lagos', 'an empty field does not blank the saved one');
  assert.equal(row!.notes, 'Comments full of "how much?"');
  assert.ok(Buffer.compare(row!.screenshot, png) === 0, 'the screenshot bytes come back exactly');
  await assert.rejects(saveLibraryAd(db, { source: 'manual', platform: 'meta', market: 'NG', screenshot: { data: png, type: 'application/pdf' } }), /PNG, JPEG/);
  assert.equal(daysRunning({ started_on: '2026-10-01', last_seen_running: '2026-11-15', stopped_on: null }), 45);
});

test('the breakdown runs as Craft’s internal business, feeds the near-copy check, and is learned as patterns', async () => {
  const { id } = await saveLibraryAd(db, {
    source: 'manual', platform: 'tiktok', externalId: '7400', market: 'NG', advertiser: 'Glow Lagos',
    adText: 'If Lagos sun don turn your face two colours, stop scrolling.\nOrder on WhatsApp.', startedOn: '2026-09-01', lastSeenRunning: '2026-10-20',
  });
  const fake = fakeProvider();
  const out = await analyzeLibraryAd(db, createGateway(p.db, [fake]), id);
  assert.equal(out.hook, 'If Lagos sun don turn your face two colours, stop scrolling.');
  assert.equal(out.language_style, 'pidgin');
  assert.equal(fake.calls[0].task, 'ad_breakdown');
  const log = await p.db.one("SELECT client_id, task, cost_usd_micro FROM ai_requests WHERE task = 'ad_breakdown' ORDER BY id DESC LIMIT 1");
  assert.deepEqual([log!.client_id, log!.task], [INTERNAL_CLIENT, 'ad_breakdown']);
  assert.ok(log!.cost_usd_micro > 0, 'costed to the ledger like every other AI call');

  // A client's draft hook that copies the saved ad's hook is caught.
  const sim = await checkSimilarity(p.db, 'demo', 'If Lagos sun don turn your face two colours, stop scrolling');
  assert.deepEqual([sim.verdict, sim.closest_source], ['near_copy', 'swipe_ad']);

  // Learned automatically: hook and angle patterns (the ad makes no offer), with the ad as evidence. It ran 49 days: a likely winner.
  const learned = await db.all("SELECT p.stage, p.winners, p.strength, p.template, p.source_ad_id FROM patterns p JOIN pattern_evidence e ON e.pattern_id = p.id WHERE e.ad_id = ? ORDER BY p.stage", [id]);
  assert.deepEqual(learned.map((x) => [x.stage, x.winners]), [['angle', 1], ['hook', 1]]);
  assert.ok(learned.every((x) => Math.abs(x.strength - 2 / 3) < 0.001 && x.source_ad_id === id && x.template.includes('[')));
  assert.equal((await db.one('SELECT outcome FROM library_ads WHERE id = ?', [id]))!.outcome, 'winner');

  await markStillRunning(db, id, false);
  assert.ok((await db.one('SELECT stopped_on FROM library_ads WHERE id = ?', [id]))!.stopped_on);
  const noWords = await saveLibraryAd(db, { source: 'manual', platform: 'youtube', market: 'NG', url: 'https://youtu.be/xyz' });
  await assert.rejects(analyzeLibraryAd(db, createGateway(p.db, [fake]), noWords.id), /no words/);
});

test('Meta Ad Library import: pages through results and never stores the token', async () => {
  const urls: string[] = [];
  const page1 = { data: [
    { id: '901', page_name: 'Lekki Homes', ad_creative_bodies: ['Own land in Lekki from London. Inspection video calls every Saturday.'], ad_creative_link_titles: ['Book a virtual inspection'], ad_delivery_start_time: '2026-08-01T10:00:00+0000', publisher_platforms: ['facebook', 'instagram'], eu_total_reach: 52000 },
  ], paging: { next: 'https://graph.facebook.com/v27.0/ads_archive?after=abc&access_token=SECRET' } };
  const page2 = { data: [{ id: '902', page_name: 'Naija Bites UK', ad_creative_bodies: ['Jollof in Peckham.'], ad_delivery_start_time: '2026-09-01', ad_delivery_stop_time: '2026-10-01', publisher_platforms: ['instagram'] }] };
  const r = await importMetaAds(db, {
    token: 'SECRET', terms: ['Lekki'], countries: ['GB', 'IE'],
    fetchImpl: (async (u: string) => { urls.push(String(u)); return json(urls.length === 1 ? page1 : page2); }) as typeof fetch,
  });
  assert.deepEqual([r.saved, r.updated], [2, 0]);
  assert.match(urls[0], /ad_reached_countries=%5B%22GB%22%2C%22IE%22%5D/);
  const rows = await db.all("SELECT external_id, platform, url, market, headline, reach, stopped_on::text AS stopped, raw::text AS raw FROM library_ads WHERE source = 'meta_api' ORDER BY external_id");
  assert.deepEqual(rows.map((x) => [x.external_id, x.platform, x.market]), [['901', 'meta', 'GB,IE'], ['902', 'instagram', 'GB,IE']]);
  assert.equal(rows[0].url, 'https://www.facebook.com/ads/library/?id=901');
  assert.ok(rows.every((x) => !JSON.stringify(x).includes('SECRET')), 'the access token is stored nowhere');
  assert.equal(rows[1].stopped, '2026-10-01');
  await assert.rejects(importMetaAds(db, { token: 'bad', terms: ['x'], countries: ['GB'], fetchImpl: (async () => json({ error: { message: 'Invalid OAuth access token', code: 190 } }, 400)) as typeof fetch }), /invalid or expired/);
});

test('TikTok import: client token, ten at a time, follows search_id', async () => {
  const bodies: any[] = [];
  const fetchImpl = (async (u: string, init: RequestInit) => {
    if (String(u).includes('/oauth/token/')) {
      assert.match(String(init.body), /grant_type=client_credentials/);
      return json({ access_token: 'tok', expires_in: 7200, token_type: 'Bearer' });
    }
    assert.match(String(u), /fields=ad\.id,ad\.first_shown_date/);
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer tok');
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    const ad = (id: number, status: string) => ({ ad: { id, first_shown_date: '20260901', last_shown_date: '20261101', status, videos: [{ url: `https://v.tiktok/${id}.mp4` }], reach: { unique_users_seen: '11K' } }, advertiser: { business_name: 'Naija Wigs EU' } });
    return json(bodies.length === 1
      ? { data: { ads: [ad(1, 'active'), ad(2, 'inactive')], has_more: 'true', search_id: 's1' }, error: { code: 'ok' } }
      : { data: { ads: [ad(3, 'active')], has_more: false, search_id: 's2' }, error: { code: 'ok' } });
  }) as typeof fetch;
  const r = await importTikTokAds(db, { clientKey: 'k', clientSecret: 's', terms: ['Nigeria'], countries: ['GB', 'FR'], since: '2026-06-01', fetchImpl });
  assert.equal(r.saved, 3);
  assert.deepEqual(bodies[0].filters, { ad_published_date_range: { min: '20260601', max: bodies[0].filters.ad_published_date_range.max }, country_code_list: ['GB', 'FR'] });
  assert.equal(bodies[0].max_count, 10);
  assert.equal(bodies[1].search_id, 's1');
  const two = await db.one("SELECT format, reach, stopped_on::text AS stopped, last_seen_running, media FROM library_ads WHERE source = 'tiktok_api' AND external_id = '2'");
  assert.deepEqual([two!.format, two!.reach, two!.stopped, two!.last_seen_running], ['video', '11K', '2026-11-01', null]);
});

test('Google BigQuery: signs in with a service account, caps the bytes scanned, reads Nigerian advertisers and removal reasons', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = JSON.stringify({ client_email: 'craft@proj.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), project_id: 'proj' });
  const queries: any[] = [];
  const fetchImpl = (async (u: string, init?: RequestInit) => {
    const url = String(u);
    if (url.includes('oauth2.googleapis.com')) {
      const assertion = new URLSearchParams(String(init!.body)).get('assertion')!;
      assert.equal(assertion.split('.').length, 3, 'a signed JWT');
      assert.equal(JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString()).iss, 'craft@proj.iam.gserviceaccount.com');
      return json({ access_token: 'gtok' });
    }
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      queries.push(body);
      if (body.query.includes('removed_creative_stats')) {
        return json({ jobComplete: true, jobReference: { jobId: 'j2' }, schema: { fields: [{ name: 'd' }, { name: 'n' }] }, rows: [
          { f: [{ v: '[{"violation_category":"Misrepresentation","removal_reason":"Unreliable claims"}]' }, { v: '40' }] },
          { f: [{ v: '{"violation_category":"Misrepresentation","removal_reason":["Unreliable claims","Dishonest pricing"]}' }, { v: '10' }] },
        ] });
      }
      // The first answer says the job is still running; the poll returns the rows.
      return json({ jobComplete: false, jobReference: { jobId: 'j1', location: 'US' } });
    }
    assert.match(url, /queries\/j1\?.*location=US/);
    return json({ jobComplete: true, jobReference: { jobId: 'j1' }, schema: { fields: ['advertiser_disclosed_name', 'advertiser_id', 'creative_id', 'creative_page_url', 'ad_format_type', 'topic', 'first_shown', 'last_shown', 'shown_low', 'shown_high', 'regions'].map((name) => ({ name })) },
      rows: [{ f: ['Lagos Realty Ltd', 'AR1', 'CR9', 'https://adstransparency.google.com/advertiser/AR1/creative/CR9', 'VIDEO', 'Real estate', '2026-05-01', '2026-09-30', '10000', '15000', 'DE,EEA,GB'].map((v) => ({ v })) }] });
  }) as typeof fetch;

  const creds = await googleCredentials({ serviceAccountJson: key, fetchImpl });
  assert.deepEqual(creds, { projectId: 'proj', token: 'gtok' });
  const r = await importGoogleNigerianAdvertisers(db, creds, { limit: 50, maxGb: 25, fetchImpl });
  assert.equal(r.saved, 1);
  assert.equal(queries[0].maximumBytesBilled, '25000000000', 'BigQuery refuses rather than bills past the cap');
  assert.match(queries[0].query, /advertiser_location = 'NG'/);
  const ad = await db.one("SELECT platform, format, advertiser_location, topic, started_on::text AS started, reach FROM library_ads WHERE source = 'google_bq'");
  assert.deepEqual([ad!.platform, ad!.format, ad!.advertiser_location, ad!.topic, ad!.started], ['youtube', 'video', 'NG', 'Real estate', '2026-05-01']);

  assert.equal(await importGoogleRemovalReasons(db, creds, { maxGb: 25, fetchImpl }), 2);
  const reasons = (await db.one("SELECT data FROM library_stats WHERE name = 'removal_reasons'"))!.data;
  assert.deepEqual(reasons[0], { category: 'Misrepresentation', reason: 'Unreliable claims', ads: 50 }, 'records and lists are both read');

  await assert.rejects(bigQuery(creds, 'SELECT 1', { maxGb: 1, fetchImpl: (async () => json({ error: { message: 'Query exceeded limit for bytes billed: 1000000000.' } }, 400)) as typeof fetch }), /more than 1 GB/);
});
