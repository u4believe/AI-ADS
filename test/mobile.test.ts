/** The mobile app's sign-in (tokens), push notifications, and the shapes the app reads. */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { requestCode } from '../src/core/auth.ts';
import { refreshTokens, sessionForAccessToken, signInWithCode, signOut } from '../src/core/apiauth.ts';
import { campaignView, interviewQuestions, packageSections } from '../src/services/mobile/view.ts';
import { notifyOwner, registerDevice, stageMessage } from '../src/core/push.ts';
import { setup } from './helpers.ts';

const p = await setup();

async function signIn(email: string) {
  let code = '';
  await requestCode(p.db, email, async (_to, c) => { code = c; });
  return signInWithCode(p.db, email, code, 'Pixel 8');
}

test('the app signs in with the emailed code and gets tokens that name the same business as the website', async () => {
  const pair = await signIn('app.owner@example.com');
  assert.equal(pair.token_type, 'Bearer');
  assert.equal(pair.expires_in, 3600);
  const s = await sessionForAccessToken(p.db, pair.access_token);
  assert.ok(s);
  assert.equal(s.email, 'app.owner@example.com');
  assert.match(s.clientId, /^biz_/);
  assert.equal(await sessionForAccessToken(p.db, 'cat_made_up'), null);
  assert.equal(await sessionForAccessToken(p.db, pair.refresh_token), null, 'a refresh token is not an access token');
  // Only hashes are stored.
  const stored = await p.db.all<{ token_hash: string }>('SELECT token_hash FROM api_access_tokens');
  assert.ok(stored.every((r) => r.token_hash !== pair.access_token));
});

test('a refresh token works once; a reused one ends the whole sign-in on that device', async () => {
  const first = await signIn('rotate@example.com');
  const second = await refreshTokens(p.db, first.refresh_token);
  assert.notEqual(second.access_token, first.access_token);
  assert.ok(await sessionForAccessToken(p.db, second.access_token));
  // Someone replays the old refresh token: refused, and the newer tokens stop working too.
  await assert.rejects(refreshTokens(p.db, first.refresh_token), /ended for safety/);
  assert.equal(await sessionForAccessToken(p.db, second.access_token), null);
  await assert.rejects(refreshTokens(p.db, second.refresh_token), /ended for safety/);
  await assert.rejects(refreshTokens(p.db, 'crt_unknown'), /expired/);
});

test('signing out ends the tokens and the push registration of that device only', async () => {
  const phone = await signIn('two.phones@example.com');
  const tablet = await signIn('two.phones@example.com');
  const s = (await sessionForAccessToken(p.db, phone.access_token))!;
  await registerDevice(p.db, s.userId, 'fcm_token_phone_0123456789', 'android', s.family);
  await signOut(p.db, phone.access_token);
  assert.equal(await sessionForAccessToken(p.db, phone.access_token), null);
  assert.ok(await sessionForAccessToken(p.db, tablet.access_token), 'the other device stays signed in');
  assert.equal((await p.db.all('SELECT 1 FROM push_devices WHERE user_id = ?', [s.userId])).length, 0);
});

test('a push goes to the owner\'s phones once per dedupe key, printed when Firebase is not set up', async () => {
  const pair = await signIn('push.owner@example.com');
  const s = (await sessionForAccessToken(p.db, pair.access_token))!;
  await registerDevice(p.db, s.userId, 'fcm_token_abcdefghijklmnop', 'android', s.family);
  await assert.rejects(registerDevice(p.db, s.userId, 'bad token!', 'android', null), /not a valid push token/);
  const m = stageMessage('offers', 'cmp_1', true)!;
  assert.equal(m.title, 'Your offers are ready');
  assert.deepEqual(m.data, { screen: 'campaign', campaign_id: 'cmp_1' });
  assert.equal(await notifyOwner(p.db, s.clientId, m, { kind: 'stage_offers', dedupeKey: 'job:1:done' }), 'printed');
  assert.equal(await notifyOwner(p.db, s.clientId, m, { kind: 'stage_offers', dedupeKey: 'job:1:done' }), 'already');
  assert.equal(await notifyOwner(p.db, 'demo', m, { kind: 'x' }), 'none', 'no phones registered for that business');
});

test('with a Firebase key, pushes go through FCM v1, and a phone that uninstalled the app is forgotten', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'push@craft-test.iam.gserviceaccount.com', project_id: 'craft-test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  try {
    const pair = await signIn('fcm.owner@example.com');
    const s = (await sessionForAccessToken(p.db, pair.access_token))!;
    await registerDevice(p.db, s.userId, 'fcm_token_live_device_000001', 'android', s.family);
    await registerDevice(p.db, s.userId, 'fcm_token_gone_device_000002', 'android', s.family);
    const calls: { url: string; body: any }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : JSON.parse(String(init.body)) });
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'g_token', expires_in: 3600 }));
      const token = JSON.parse(String(init.body)).message.token;
      if (token.includes('gone')) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Requested entity was not found.', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 });
      return new Response(JSON.stringify({ name: 'projects/craft-test/messages/1' }));
    }) as typeof fetch;
    const out = await notifyOwner(p.db, s.clientId, { title: 'Your ads are ready', body: 'Open Craft', data: { screen: 'campaign', campaign_id: 'cmp_9' } }, { kind: 'stage_copy', fetchImpl: fakeFetch });
    assert.equal(out, 'sent');
    assert.equal(calls[0].body.grant_type, 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    const sends = calls.filter((c) => c.url.includes('fcm.googleapis.com/v1/projects/craft-test/messages:send'));
    assert.equal(sends.length, 2);
    assert.equal(sends[0].body.message.notification.title, 'Your ads are ready');
    assert.equal(sends[0].body.message.data.campaign_id, 'cmp_9');
    const left = await p.db.all<{ token: string }>('SELECT token FROM push_devices WHERE user_id = ?', [s.userId]);
    assert.deepEqual(left.map((r) => r.token), ['fcm_token_live_device_000001']);
  } finally {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  }
});

test('the app\'s views: questions with their answers, what the owner must do now, and a copyable package', () => {
  const qs = interviewQuestions({ business_type: 'real_estate', converts_where: 'whatsapp,phone_call' });
  const where = qs.find((q) => q.key === 'converts_where')!;
  assert.equal(where.kind, 'multi_choice');
  assert.deepEqual(where.value, ['whatsapp', 'phone_call']);
  assert.ok(qs.find((q) => q.key === 'business_type')!.answered);

  const c = { campaign_id: 'cmp_1', stage: 'offer_approval', next_step: 'Choose one', offers: [{ id: 'off_1', title: 'Bundle', what_customer_gets: 'Two bags', price_ngn: 20000, extra_cost_ngn: 0, approved: false, numbers: { margin_ngn: 9000 } }], angles: [], hooks: [] };
  assert.equal(campaignView(c, { stage: 'offers', status: 'done', owner_message: null }).owner_action, 'act');
  assert.equal(campaignView({ ...c, stage: 'offers', offers: [] }, { stage: 'offers', status: 'running', owner_message: null }).owner_action, 'wait');
  assert.equal(campaignView({ ...c, stage: 'offers', offers: [] }, { stage: 'offers', status: 'failed', owner_message: 'No allowance' }).owner_action, 'retry');
  assert.equal(campaignView(c, undefined).offers[0].margin_ngn, 9000);

  const pkg = packageSections({ campaign_id: 'cmp_1', offer: { title: 'Bundle', price_ngn: 20000, approved: true }, angles: [], hooks: [{ text: 'Your bag, sorted', platform: 'meta' }],
    copy_and_briefs: { ads: [{ primary_text: 'Hello', headline: 'Bags' }] }, tracking_plan: null });
  assert.deepEqual(pkg.sections.map((x) => x.title), ['Offer', 'Your starred hooks', 'Ads and briefs']);
  assert.ok(pkg.sections[0].items.some((i: { label: string; text: string }) => i.label === 'Price (₦)' && i.text === '20000'));
  assert.ok(pkg.sections[2].items.some((i: { label: string; text: string }) => i.label === 'Ads 1 · Primary text' && i.text === 'Hello'));
});
