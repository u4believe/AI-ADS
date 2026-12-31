/** Connected Meta ad accounts: results per ad and creatives in, real winners and losers into the memory. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importKey, nameConversion } from '../src/core/adresults/import.ts';
import { creativeWords, discoverAccounts, insightToRow, labelAccount, MetaApiError, metaClient, syncAccount } from '../src/core/meta/marketing.ts';
import { setup } from './helpers.ts';

const p = await setup();
const db = p.learningDb;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const PARTYBOX = 'actions:offsite_conversion.custom.1833429981172705';

/** Insights for one ad and one day, in the Marketing API's shape. */
const day = (adId: string, ad: string, campaign: string, date: string, spend: number, actions: [string, number][], objective = 'OUTCOME_SALES') => ({
  ad_id: adId, ad_name: ad, adset_name: 'Lagos 25-45', campaign_name: campaign, objective, spend: String(spend), impressions: String(spend / 3), reach: String(spend / 4),
  inline_link_clicks: String(Math.round(spend / 100)), date_start: date, date_stop: date,
  actions: actions.map(([action_type, value]) => ({ action_type, value: String(value) })),
  video_thruplay_watched_actions: [{ action_type: 'video_view', value: '40' }],
});

let currentStatus = 'ACTIVE';
function fakeMeta(seen: string[]) {
  return (async (u: string) => {
    const url = new URL(String(u));
    seen.push(url.toString());
    if (url.hostname === 'scontent.example') return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { headers: { 'Content-Type': 'image/jpeg' } });
    if (url.pathname.endsWith('/me/adaccounts')) return json({ data: [{ id: 'act_111', name: 'Gadget Store Lagos', currency: 'NGN', account_status: 1 }] });
    if (url.pathname.endsWith('/act_111/insights')) {
      const range = JSON.parse(url.searchParams.get('time_range')!);
      if (range.since !== '2026-11-01') return json({ data: [] });
      return json({ data: [
        day('9001', 'Bass test video', 'PARTYBOX FINAL CBO', '2026-11-02', 6000, [['offsite_conversion.custom.1833429981172705', 3], ['video_view', 300]]),
        day('9001', 'Bass test video', 'PARTYBOX FINAL CBO', '2026-11-03', 6000, [['offsite_conversion.custom.1833429981172705', 2]]),
        day('9002', 'Price list picture', 'PARTYBOX FINAL CBO', '2026-11-02', 9000, []),
        day('9003', 'Course webinar', 'NEW ONE LAGOS', '2026-11-02', 4000, [['lead', 20]], 'OUTCOME_LEADS'),
      ] });
    }
    if (url.pathname.endsWith('/act_111/ads')) {
      return json({ data: [
        { id: '9001', name: 'Bass test video', effective_status: currentStatus, created_time: '2026-11-01T09:00:00+0100', campaign: { name: 'PARTYBOX FINAL CBO' },
          creative: { id: 'c1', body: 'Your party no go dull again. Original JBL, pay on delivery.', title: 'Free Lagos delivery', call_to_action_type: 'WHATSAPP_MESSAGE', video_id: 'v1', thumbnail_url: 'https://scontent.example/t1.jpg' } },
        { id: '9002', name: 'Price list picture', effective_status: 'PAUSED', created_time: '2026-11-01T09:00:00+0100', campaign: { name: 'PARTYBOX FINAL CBO' },
          creative: { id: 'c2', object_story_spec: { link_data: { message: 'All Partybox prices in one place.', name: 'See prices', call_to_action: { type: 'SHOP_NOW' } } }, image_url: 'https://scontent.example/i2.jpg' } },
      ], paging: {} });
    }
    return json({ error: { message: 'unexpected call', code: 100 } }, 400);
  }) as typeof fetch;
}

test('results and creatives are read the way Meta keeps them', () => {
  const row = insightToRow(day('1', 'A', 'C', '2026-11-02', 5000, [['omni_purchase', 2], ['offsite_conversion.fb_pixel_purchase', 2], ['video_view', 100], ['landing_page_view', 30]]));
  assert.deepEqual([row.results, row.result_indicator, row.purchases, row.video_3s, row.landing_page_views, row.objective], [2, 'actions:offsite_conversion.fb_pixel_purchase', 2, 100, 30, 'Sales'], 'omni and pixel purchases are not counted twice');
  assert.equal(row.ad_name, 'A · 1', 'the ad id keeps ads with the same name apart');
  const lead = insightToRow(day('2', 'B', 'C', '2026-11-02', 1000, [['lead', 7]], 'OUTCOME_LEADS'));
  assert.deepEqual([lead.results, lead.result_indicator, lead.leads], [7, 'actions:offsite_conversion.fb_pixel_lead', 7]);
  // Ads Manager's own result wins over the guess from the objective, and names the goal on days with none.
  const easter = { ...day('3', 'E', 'C', '2026-11-02', 5000, [['onsite_conversion.messaging_conversation_started_7d', 1]], 'OUTCOME_ENGAGEMENT'), results: [{ indicator: 'profile_visit_view', values: [{ value: '75' }] }] };
  assert.deepEqual([insightToRow(easter).results, insightToRow(easter).result_indicator], [75, 'profile_visit_view']);
  const none = { ...day('4', 'N', 'C', '2026-11-02', 5000, []), results: [{ indicator: PARTYBOX }] };
  assert.deepEqual([insightToRow(none).results, insightToRow(none).result_indicator], [0, PARTYBOX]);
  assert.deepEqual(creativeWords({ asset_feed_spec: { bodies: [{ text: 'One' }, { text: 'Two' }], titles: [{ text: 'T' }], call_to_action_types: ['SEND_MESSAGE'] } }),
    { text: 'One\n\nTwo', headline: 'T', cta: 'Send message', format: 'dynamic' });
});

test('a connected account syncs: results per ad, creatives with pictures, and real winners and losers', async () => {
  const seen: string[] = [];
  const client = metaClient({ token: 'SYSTEM-TOKEN', fetchImpl: fakeMeta(seen) });
  const accounts = await discoverAccounts(db, client);
  assert.deepEqual(accounts.map((a) => [a.id, a.isNew]), [['act_111', true]]);
  await labelAccount(db, 'act_111', 'MY ACCONT');
  await importKey(db, { account: 'MY ACCONT', fileName: 'key.csv', table: [['campaign name', 'type of business', 'price', 'cost'], ['PARTYBOX FINAL CBO', 'GADGET', '265000', '200000'], ['NEW ONE LAGOS', 'DIGITAL PRODUCT', '', '']] });
  await nameConversion(db, { account: 'MY ACCONT', indicator: PARTYBOX, kind: 'purchase', label: 'Partybox order' });

  const r = await syncAccount(db, client, 'act_111', { since: '2026-11-01', fetchImpl: fakeMeta(seen) });
  assert.deepEqual([r.account, r.resultRows, r.ads, r.newAds, r.withWords], ['MY ACCONT', 4, 2, 2, 2]);
  assert.ok(seen.every((u) => !u.includes('SYSTEM-TOKEN') || u.includes('graph.facebook.com')), 'the token goes to Meta only');

  const rows = await db.all("SELECT ad_name, results::int AS results, result_indicator FROM ad_results WHERE account = 'MY ACCONT' AND level = 'ad' ORDER BY ad_name, period_start");
  assert.equal(rows.length, 4);
  assert.equal(rows[0].result_indicator, PARTYBOX, 'his named custom conversion is used, as in the exports');

  const ads = await db.all(`SELECT external_id, ad_text, headline, call_to_action, format, business_type, outcome, performance, screenshot IS NOT NULL AS has_image
                            FROM library_ads WHERE source = 'meta_account' ORDER BY external_id`);
  const [video, picture] = ads;
  assert.deepEqual([video.headline, video.call_to_action, video.format, video.business_type, video.has_image], ['Free Lagos delivery', 'WhatsApp message', 'video', 'gadgets_electronics', true]);
  assert.deepEqual([video.performance.results, video.performance.kind, video.performance.profit_ngn], [5, 'purchase', 5 * 65000 - 12000]);
  assert.equal(video.outcome, null, 'not broken down yet: the outcome is set once the AI has read it');
  assert.equal((await db.one("SELECT stopped_on FROM library_ads WHERE external_id = '9001'"))!.stopped_on, null, 'active ad: still running');
  assert.deepEqual([picture.ad_text, picture.headline, picture.call_to_action, picture.performance.results], ['All Partybox prices in one place.', 'See prices', 'Shop now', 0]);
  assert.ok((await db.one("SELECT stopped_on FROM library_ads WHERE external_id = '9002'"))!.stopped_on, 'paused ad: stopped on its last day with spend');

  // Once broken down, the memory judges by real results: profit for the video, ₦9,000 for nothing for the picture.
  const { analyzeLibraryAd, analyzePending } = await import('../src/core/library/analyze.ts');
  const { setAccountPermission } = await import('../src/core/library/permission.ts');
  const { createGateway } = await import('../src/core/ai/gateway.ts');
  const { fakeProvider } = await import('./helpers.ts');
  const g = createGateway(p.db, [fakeProvider()]);
  const ids = (await db.all<{ id: string }>("SELECT id FROM library_ads WHERE source = 'meta_account' ORDER BY external_id")).map((a) => a.id);
  await assert.rejects(analyzeLibraryAd(db, g, ids[0]!), /Nobody has said yet/, 'a connected account\'s ads wait for permission');
  assert.deepEqual(await analyzePending(db, g), { done: 0, failed: [] });
  assert.equal(await setAccountPermission(db, 'act_111', { permission: 'patterns', note: 'Agreed on WhatsApp', by: 'admin' }), 2);
  const { markChecked, uncheckedWordings } = await import('../src/core/library/client-details.ts');
  await markChecked(db, (await uncheckedWordings(db)).map((w) => w.key), 'admin');
  for (const id of ids) await analyzeLibraryAd(db, g, id);
  const outcomes = await db.all("SELECT external_id, outcome FROM library_ads WHERE source = 'meta_account' ORDER BY external_id");
  assert.deepEqual(outcomes.map((o) => [o.external_id, o.outcome]), [['9001', 'winner'], ['9002', 'loser']]);

  // A second sync updates rather than duplicates; a paused ad switched back on is running again.
  currentStatus = 'ACTIVE';
  await db.run("UPDATE library_ads SET stopped_on = '2026-11-03' WHERE external_id = '9001'");
  await syncAccount(db, client, 'act_111', { since: '2026-11-01', fetchImpl: fakeMeta(seen) });
  assert.equal((await db.one("SELECT COUNT(*)::int AS n FROM ad_results WHERE account = 'MY ACCONT' AND level = 'ad'"))!.n, 4);
  assert.equal((await db.one("SELECT COUNT(*)::int AS n FROM library_ads WHERE source = 'meta_account'"))!.n, 2);
  assert.equal((await db.one("SELECT stopped_on FROM library_ads WHERE external_id = '9001'"))!.stopped_on, null);
  assert.ok((await db.one("SELECT last_synced_at FROM meta_ad_accounts WHERE id = 'act_111'"))!.last_synced_at);
});

test('Meta errors are readable, never show the token, and rate limits are recognised', async () => {
  const limited = metaClient({ token: 'T0KEN', fetchImpl: (async () => json({ error: { message: 'User request limit reached', code: 17 } }, 400)) as typeof fetch });
  await assert.rejects(limited.get('me/adaccounts'), (e: any) => e instanceof MetaApiError && e.rateLimited && !e.message.includes('T0KEN'));
  const expired = metaClient({ token: 'T0KEN', fetchImpl: (async () => json({ error: { message: 'Error validating access token', code: 190 } }, 400)) as typeof fetch });
  await assert.rejects(expired.get('me/adaccounts'), /invalid or has expired/);
  assert.throws(() => metaClient({ token: '' }), /META_MARKETING_TOKEN/);
});
