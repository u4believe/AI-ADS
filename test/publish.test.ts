/** Publishing to the owner's own ad account: always paused, never twice, only with media the owner kept. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeholderPng } from '../src/core/ai/media.ts';
import { requestPublish, runPublish, type PublishSettings } from '../src/core/publish.ts';
import { seal } from '../src/core/secrets.ts';
import { setup } from './helpers.ts';

const p = await setup();
process.env.AIADS_TOKEN_KEY = Buffer.alloc(32, 4).toString('base64');
const CAMPAIGN = 'cmp_publish_test';
await p.db.run(`INSERT INTO campaigns (id, client_id, goal, copy_and_briefs) VALUES (?, 'demo', 'Office totes', ?::jsonb)`, [CAMPAIGN, JSON.stringify({ ads: [
  { hook_id: 'hk_1', platform: 'facebook', primary_text: 'Handmade totes. Send us a WhatsApp message.', headline: 'Built for the office', call_to_action: 'Send WhatsApp message', shot_list: ['x'], video_script: [] },
  { hook_id: 'hk_1', platform: 'tiktok', primary_text: 'Handmade totes. Tap to message us.', tiktok: { display_name: 'Kemi Leather' }, shot_list: ['x'], video_script: [] },
  { hook_id: 'hk_1', platform: 'youtube', primary_text: 'Handmade totes.', youtube: { headlines: ['Totes for work', 'Handmade', 'Lagos'], long_headlines: ['a', 'b', 'c'], descriptions: ['d', 'e', 'f'], business_name: 'Kemi Leather' }, shot_list: ['x'], video_script: [] },
] })]);
const insert = async (kind: string, decision: string | null, source?: number) => (await p.mediaDb.one<{ id: number }>(
  `INSERT INTO creatives (client_id, campaign_id, hook_id, platform, kind, status, mime, data, decision, source_creative_id) VALUES ('demo', ?, 'hk_1', 'facebook', ?, 'ready', ?, ?, ?, ?) RETURNING id`,
  [CAMPAIGN, kind, kind === 'video' ? 'video/mp4' : 'image/png', kind === 'video' ? Buffer.from([0, 1, 2]) : placeholderPng('4:5'), decision, source ?? null]))!.id;
const picture = await insert('image', 'accepted');
const notKept = await insert('image', null);
const video = await insert('video', 'accepted', picture);
for (const platform of ['meta', 'tiktok', 'google_ads']) {
  await p.connectionsDb.run(`INSERT INTO ad_connections (client_id, platform, status, token_box, accounts, account_id, account_name, currency) VALUES ('demo', ?, 'connected', ?, '[]', ?, 'Kemi', 'NGN')`,
    [platform, seal({ access_token: `${platform}_tok`, refresh_token: 'r', expires_at: Date.now() + 3_600_000 }), platform === 'meta' ? 'act_9' : platform === 'tiktok' ? '7001' : '1234567890']);
}
const base: PublishSettings = { daily_budget: 5000, start_date: '2026-12-22', age_min: 22, age_max: 45, destination: 'whatsapp', whatsapp_number: '+234 803 000 0000', page_id: 'pg_1', ads: [{ hook_id: 'hk_1', creative_id: picture }] };

/** Stand-ins for the three platforms; records every call. failOn makes one call fail once. */
function platforms(failOn?: RegExp) {
  const calls: { url: string; method: string; body: any }[] = [];
  let failed = false;
  const f = (async (url: string, init: RequestInit = {}) => {
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '<file>'])) : init.body && typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method ?? 'GET', body });
    if (failOn && !failed && failOn.test(url)) { failed = true; return Response.json({ error: { message: 'Temporary problem' } }, { status: 500 }); }
    const u = new URL(url);
    if (u.host === 'graph.facebook.com') {
      const path = u.pathname.replace('/v27.0/', '');
      const ids: Record<string, unknown> = { 'act_9/campaigns': { id: 'c1' }, 'act_9/adsets': { id: 's1' }, 'act_9/adimages': { images: { bytes: { hash: 'h1' } } }, 'act_9/advideos': { id: 'v1' }, 'act_9/adcreatives': { id: 'cr1' }, 'act_9/ads': { id: 'a1' } };
      return Response.json(ids[path] ?? {});
    }
    if (u.host === 'business-api.tiktok.com') {
      const ok = (data: unknown) => Response.json({ code: 0, message: 'OK', data });
      if (u.pathname.endsWith('/campaign/create/')) return ok({ campaign_id: 'tc1' });
      if (u.pathname.endsWith('/tool/region/')) return ok({ region_info: [{ location_id: '2328926', name: 'Nigeria' }] });
      if (u.pathname.endsWith('/adgroup/create/')) return ok({ adgroup_id: 'tg1' });
      if (u.pathname.endsWith('/file/video/ad/upload/')) return ok([{ video_id: 'tv1' }]);
      if (u.pathname.endsWith('/file/image/ad/upload/')) return ok({ image_id: 'ti1' });
      if (u.pathname.endsWith('/ad/create/')) return ok({ ad_ids: ['ta1'] });
    }
    if (url.includes('youTubeVideoUploads:create')) return new Response('', { headers: { 'x-goog-upload-url': 'https://upload.example/session1' } });
    if (url === 'https://upload.example/session1') return Response.json({ resourceName: 'customers/1234567890/youTubeVideoUploads/77' });
    if (url.endsWith('googleAds:search')) {
      const q = body.query as string;
      if (q.includes('you_tube_video_upload')) return Response.json({ results: [{ youTubeVideoUpload: { state: 'PROCESSED', videoId: 'yt_abc12345' } }] });
      if (q.includes('geo_target_constant')) return Response.json({ results: [{ geoTargetConstant: { resourceName: 'geoTargetConstants/2566' } }] });
    }
    if (url.endsWith('googleAds:mutate')) return Response.json({ mutateOperationResponses: [{ campaignResult: { resourceName: 'customers/1234567890/campaigns/555' } }] });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const jobPublication = async () => (await p.db.one<{ id: number }>('SELECT id FROM publications ORDER BY id DESC LIMIT 1'))!.id;

test('only what the owner kept, and each platform\'s needs, can be published', async () => {
  await assert.rejects(requestPublish(p.db, 'demo', CAMPAIGN, 'meta', { ...base, ads: [{ hook_id: 'hk_1', creative_id: notKept }] }), /picture or video you kept/);
  await assert.rejects(requestPublish(p.db, 'demo', CAMPAIGN, 'meta', { ...base, page_id: undefined }), /Facebook Page/);
  await assert.rejects(requestPublish(p.db, 'demo', CAMPAIGN, 'tiktok', base), /TikTok ads need a video/);
  await assert.rejects(requestPublish(p.db, 'rival', CAMPAIGN, 'meta', base), /Connect this platform/);
});

test('Meta: campaign, ad set, picture, creative and ad, all paused; a failure part-way and a retry makes nothing twice', async () => {
  const id = await requestPublish(p.db, 'demo', CAMPAIGN, 'meta', base);
  const first = platforms(/adcreatives/);
  await runPublish(p.db, 'demo', id, first.f);
  assert.equal((await p.db.one<{ s: string }>('SELECT status AS s FROM publications WHERE id = ?', [id]))!.s, 'failed');
  const retry = platforms();
  await runPublish(p.db, 'demo', id, retry.f);
  const paths = (c: { url: string }[]) => c.map((x) => new URL(x.url).pathname.replace('/v27.0/act_9/', ''));
  assert.deepEqual(paths(first.calls), ['campaigns', 'adsets', 'adimages', 'adcreatives']);
  assert.deepEqual(paths(retry.calls), ['adcreatives', 'ads'], 'the retry picks up where it stopped');

  const camp = first.calls[0].body, adset = first.calls[1].body, creative = JSON.parse(retry.calls[0].body.object_story_spec), ad = retry.calls[1].body;
  assert.deepEqual([camp.status, camp.objective, adset.status, ad.status], ['PAUSED', 'OUTCOME_ENGAGEMENT', 'PAUSED', 'PAUSED'], 'nothing spends until the owner switches it on');
  assert.equal(adset.destination_type, 'WHATSAPP');
  assert.equal(adset.daily_budget, '500000', 'in the account currency\'s smallest unit');
  assert.deepEqual(JSON.parse(adset.targeting), { geo_locations: { countries: ['NG'] }, age_min: 22, age_max: 45 });
  assert.deepEqual(creative.link_data.call_to_action, { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } });
  assert.equal(creative.link_data.image_hash, 'h1');
  const pub = await p.db.one<any>('SELECT status, created FROM publications WHERE id = ?', [id]);
  assert.equal(pub.status, 'done');
  assert.match(pub.created.manage_url, /adsmanager\.facebook\.com.*act=9/);
  assert.equal((await p.mediaDb.one<{ used: boolean }>('SELECT used FROM creatives WHERE id = ?', [picture]))!.used, true, 'counts as used when learning what the owner likes');
});

test('TikTok: Nigeria from TikTok\'s own list, ad group disabled, the video and its cover uploaded, the ad created', async () => {
  await requestPublish(p.db, 'demo', CAMPAIGN, 'tiktok', { ...base, ads: [{ hook_id: 'hk_1', creative_id: video }] });
  const api = platforms();
  await runPublish(p.db, 'demo', await jobPublication(), api.f);
  const adgroup = api.calls.find((c) => c.url.endsWith('/adgroup/create/'))!.body;
  assert.deepEqual([adgroup.location_ids, adgroup.operation_status, adgroup.budget], [['2328926'], 'DISABLE', 5000]);
  assert.ok(api.calls.find((c) => c.url.endsWith('/file/video/ad/upload/'))!.body.video_signature, 'uploads carry their MD5 signature');
  const ad = api.calls.find((c) => c.url.endsWith('/ad/create/'))!.body.creatives[0];
  assert.deepEqual([ad.video_id, ad.image_ids, ad.display_name, ad.landing_page_url], ['tv1', ['ti1'], 'Kemi Leather', 'https://wa.me/2348030000000']);
});

test('Google Ads: the clip to YouTube (unlisted), then one paused Demand Gen campaign with the YouTube ad', async () => {
  await requestPublish(p.db, 'demo', CAMPAIGN, 'google_ads', { ...base, ads: [{ hook_id: 'hk_1', creative_id: video }] });
  const api = platforms();
  await runPublish(p.db, 'demo', await jobPublication(), api.f);
  assert.equal(api.calls.find((c) => c.url.includes('youTubeVideoUploads:create'))!.body.you_tube_video_upload.video_privacy, 'UNLISTED');
  const ops = api.calls.find((c) => c.url.endsWith('googleAds:mutate'))!.body.mutateOperations;
  const campaign = ops.find((o: any) => o.campaignOperation).campaignOperation.create;
  assert.deepEqual([campaign.advertisingChannelType, campaign.status], ['DEMAND_GEN', 'PAUSED']);
  assert.equal(ops.find((o: any) => o.campaignCriterionOperation).campaignCriterionOperation.create.location.geoTargetConstant, 'geoTargetConstants/2566');
  assert.equal(ops.find((o: any) => o.assetOperation?.create?.youtubeVideoAsset).assetOperation.create.youtubeVideoAsset.youtubeVideoId, 'yt_abc12345');
  const ad = ops.find((o: any) => o.adGroupAdOperation).adGroupAdOperation.create;
  assert.equal(ad.status, 'PAUSED');
  assert.deepEqual(ad.ad.demandGenVideoResponsiveAd.headlines.map((h: any) => h.text), ['Totes for work', 'Handmade', 'Lagos']);
  assert.equal((await p.db.one<{ s: string }>('SELECT status AS s FROM publications ORDER BY id DESC LIMIT 1'))!.s, 'done');
});
