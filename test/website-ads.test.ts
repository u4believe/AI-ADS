/** Website ads made easy: plain next step, message to the site, banners, Google Ads on chosen sites, simple weekly check. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { createGateway } from '../src/core/ai/gateway.ts';
import { placeholderPng } from '../src/core/ai/media.ts';
import { BANNER_SIZES, composeBanner, googlePictures, requestBanners, runBanners, TARGET_BYTES } from '../src/services/media/banners.ts';
import { judge, pullWeek, recordResults, requestDisplay, runDisplay, siteCode, siteLink } from '../src/core/openweb/display.ts';
import { nextStep, publisherMessage, ROUTE_PLAIN } from '../src/core/openweb/plain.ts';
import { ROUTES } from '../src/core/openweb/data.ts';
import { seal } from '../src/core/secrets.ts';
import { fakeProvider, setup } from './helpers.ts';

const p = await setup();
process.env.AIADS_TOKEN_KEY = Buffer.alloc(32, 6).toString('base64');
process.env.OPENROUTER_API_KEY = 'sk-or-test';
delete process.env.AIADS_FAKE_AI;

test('one plain next step per site, every way of buying in a sentence, and a ready message to the website', () => {
  const route = (...ids: string[]) => ids.map((id) => ({ id }));
  assert.match(nextStep({ verdict: 'buy_recommended', availableRoutes: route('google_ads_placement', 'dsp_open_exchange'), killListHits: [] }, 'punchng.com').title, /through Google Ads/);
  assert.match(nextStep({ verdict: 'direct_only_verify_first', availableRoutes: route('direct_small'), killListHits: [] }, 'thecable.ng').title, /Contact the website/);
  assert.match(nextStep({ verdict: 'avoid', availableRoutes: route('google_ads_placement'), killListHits: ['x'] }, 'bad.ng').title, /Do not spend/);
  assert.match(nextStep({ verdict: 'cannot_buy', availableRoutes: [], killListHits: [] }, 'none.ng').title, /does not sell/);
  for (const id of Object.keys(ROUTES)) assert.ok(ROUTE_PLAIN[id], `a plain sentence for ${id}`);
  const m = publisherMessage({ domain: 'thecable.ng', businessName: 'Kemi Leather', whatTheySell: 'leather totes' });
  for (const ask of [/rates/i, /Google Analytics/, /CAC registration \(RC\) number/, /tracking link/]) assert.match(m.whatsapp, ask);
  assert.match(m.email, /one-week test/);
});

test('banners: every size from one photo, words drawn by Craft, each under the mobile target; Google\'s two pictures', async () => {
  const photo = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#a0602f' } }).png().toBuffer();
  for (const size of BANNER_SIZES) {
    const b = await composeBanner(photo, size, 'Handmade leather totes for the office, ₦35,000', 'Chat on WhatsApp', placeholderPng('1:1'));
    const m = await sharp(b).metadata();
    assert.equal(`${m.width}x${m.height}`, size);
    assert.ok(b.length <= TARGET_BYTES, `${size} is ${b.length} bytes`);
  }
  const g = await googlePictures(photo);
  assert.deepEqual([(await sharp(g.google_landscape).metadata()).width, (await sharp(g.google_landscape).metadata()).height], [1200, 628], '1.91:1 for Google');
  assert.equal((await sharp(g.google_square).metadata()).width, 1200);
});

test('a banner set is made by the worker: photo directed and checked, cut into every size', async () => {
  const media = (async () => Response.json({ data: [{ b64_json: (await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#3a5' } }).png().toBuffer()).toString('base64'), media_type: 'image/png' }], usage: { cost: 0.05 } })) as unknown as typeof fetch;
  const id = await requestBanners(p.mediaDb, 'demo', { briefId: null, headline: 'Office totes, ₦35,000', cta: 'Chat now' });
  await runBanners(p.mediaDb, createGateway(p.mediaDb, [fakeProvider()]), 'demo', id, media);
  const sizes = (await p.mediaDb.all<{ size: string }>('SELECT size FROM banners WHERE set_id = ? ORDER BY size', [id])).map((r) => r.size);
  assert.deepEqual(sizes.sort(), [...BANNER_SIZES, 'google_landscape', 'google_square'].sort());
  assert.equal((await p.mediaDb.one<{ s: string }>('SELECT status AS s FROM banner_sets WHERE id = ?', [id]))!.s, 'ready');
});

test('each site gets its own code and link, so chats can be counted per site from WhatsApp alone', () => {
  const taken = new Set<string>();
  assert.deepEqual([siteCode('punchng.com', taken), siteCode('punch.ng', taken), siteCode('www.thecable.ng', taken)], ['PUNCHN', 'PUNCH', 'THECAB']);
  const link = siteLink({ sites: [], banner_set_id: 1, daily_budget: 1, start_date: '2026-12-22', destination: 'whatsapp', whatsapp_number: '+234 803 000 0000' }, 'punchng.com', 'PUNCHN', 'Kemi');
  assert.equal(link, `https://wa.me/2348030000000?text=${encodeURIComponent('Hi Kemi, I saw your ad (ref PUNCHN)')}`);
  const web = new URL(siteLink({ sites: [], banner_set_id: 1, daily_budget: 1, start_date: 'x', destination: 'website', website_url: 'https://kemi.ng/totes' }, 'punchng.com', 'PUNCHN', 'Kemi'));
  assert.deepEqual([web.searchParams.get('utm_source'), web.searchParams.get('utm_content')], ['punchng.com', 'punchn']);
});

test('Google Ads on chosen sites: one paused Display campaign, one ad group per site targeting it, its own link; then the week per site', async () => {
  await p.connectionsDb.run(`INSERT INTO ad_connections (client_id, platform, status, token_box, accounts, account_id, account_name, currency) VALUES ('demo', 'google_ads', 'connected', ?, '[]', '1234567890', 'Kemi', 'NGN')`,
    [seal({ access_token: 'g', refresh_token: 'r', expires_at: Date.now() + 3_600_000 })]);
  for (const [domain, routes] of [['punchng.com', [{ id: 'google_ads_placement' }]], ['thecable.ng', [{ id: 'google_ads_placement' }]], ['direct.ng', [{ id: 'direct_small' }]]] as const) {
    await p.db.run("INSERT INTO site_reports (client_id, domain, bucket, verdict, quality_score, report) VALUES ('demo', ?, 'open_programmatic', 'buy_recommended', 80, ?::jsonb)", [domain, JSON.stringify({ domain, assessment: { availableRoutes: routes } })]);
  }
  const set = (await p.mediaDb.one<{ id: number }>("SELECT id FROM banner_sets WHERE client_id = 'demo' AND status = 'ready' LIMIT 1"))!.id;
  const base = { banner_set_id: set, daily_budget: 4000, start_date: '2026-12-22', destination: 'whatsapp' as const, whatsapp_number: '+2348030000000' };
  await assert.rejects(requestDisplay(p.db, 'demo', { ...base, sites: ['direct.ng'] }), /cannot be bought through Google Ads/);
  const id = await requestDisplay(p.db, 'demo', { ...base, sites: ['punchng.com', 'thecable.ng'] });

  const calls: { url: string; body: any }[] = [];
  const google = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.endsWith('googleAds:search')) {
      if (body.query.includes('geo_target_constant')) return Response.json({ results: [{ geoTargetConstant: { resourceName: 'geoTargetConstants/2566' } }] });
      if (body.query.includes('FROM ad_group')) return Response.json({ results: [
        { adGroup: { name: 'punchng.com (PUNCHN)' }, metrics: { impressions: '20000', clicks: '60', costMicros: '9000000000', conversions: 0 } },
        { adGroup: { name: 'thecable.ng (THECAB)' }, metrics: { impressions: '15000', clicks: '900', costMicros: '4000000000' } }] });
      if (body.query.includes('FROM campaign')) return Response.json({ results: [{ metrics: { invalidClickRate: 0.04 } }] });
    }
    if (url.endsWith('googleAds:mutate')) return Response.json({ mutateOperationResponses: [{ campaignResult: { resourceName: 'customers/1234567890/campaigns/777' } }] });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  await runDisplay(p.db, 'demo', id, google);
  const ops = calls.find((c) => c.url.endsWith('googleAds:mutate'))!.body.mutateOperations;
  const campaign = ops.find((o: any) => o.campaignOperation).campaignOperation.create;
  assert.deepEqual([campaign.advertisingChannelType, campaign.status, campaign.networkSettings.targetContentNetwork], ['DISPLAY', 'PAUSED', true]);
  const groups = ops.filter((o: any) => o.adGroupOperation).map((o: any) => o.adGroupOperation.create.name);
  assert.deepEqual(groups, ['punchng.com (PUNCHN)', 'thecable.ng (THECAB)'], 'one ad group per site');
  assert.deepEqual(ops.filter((o: any) => o.adGroupCriterionOperation).map((o: any) => o.adGroupCriterionOperation.create.placement.url), ['punchng.com', 'thecable.ng']);
  const ads = ops.filter((o: any) => o.adGroupAdOperation).map((o: any) => o.adGroupAdOperation.create);
  assert.ok(ads.every((a: any) => a.status === 'PAUSED'));
  assert.match(ads[0].ad.finalUrls[0], /ref%20PUNCHN/, 'each site\'s ad has its own coded WhatsApp link');
  assert.ok(ads[0].ad.responsiveDisplayAd.headlines.every((h: any) => h.text.length <= 30));

  await pullWeek(p.db, 'demo', id, google);
  await recordResults(p.db, 'demo', id, 'punchng.com', 6);
  const w = await p.db.one<any>("SELECT impressions, clicks, cost_micro, results, invalid_rate FROM site_weeks WHERE web_campaign_id = ? AND domain = 'punchng.com'", [id]);
  assert.deepEqual([Number(w.impressions), Number(w.clicks), Number(w.results)], [20000, 60, 6]);
  assert.equal(judge({ impressions: 20000, clicks: 60, costMicro: 9e9, results: 6, invalidRate: 0.04 }, 16000).verdict, 'keep', '₦1,500 per chat, under ₦16,000');
  assert.equal(judge({ impressions: 15000, clicks: 900, costMicro: 4e9, results: null, invalidRate: 0.04 }, 16000).verdict, 'stop', '6% clicked: not real people');
  assert.equal(judge({ impressions: 20000, clicks: 60, costMicro: 9e9, results: 0, invalidRate: 0 }, 16000).verdict, 'stop', 'clicks and no chats');
  assert.equal(judge({ impressions: 300, clicks: 1, costMicro: 1e8, results: null, invalidRate: 0 }, null).verdict, 'watch', 'too early');
});
