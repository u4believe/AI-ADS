/** Owners' TikTok and Google Ads connections: encrypted tokens, safe sign-in, account lists, daily results. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseAccount, ConnectionError, disconnect, finishConnection, startConnection, syncConnection } from '../src/services/connections/connections.ts';
import { LocalConnections } from '../src/services/connections/api.ts';
import { open, seal, SecretsError } from '../src/core/secrets.ts';
import { setup } from './helpers.ts';

const p = await setup();
const cdb = p.connectionsDb;
Object.assign(process.env, {
  AIADS_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'), AIADS_PUBLIC_URL: 'https://craft.test',
  TIKTOK_ADS_APP_ID: 'tt_app', TIKTOK_ADS_APP_SECRET: 'tt_secret', TIKTOK_ADS_AUTH_URL: 'https://business-api.tiktok.com/portal/auth?app_id=tt_app&redirect_uri=https%3A%2F%2Fcraft.test%2Fapi%2Fconnections%2Ftiktok%2Fcallback',
  GOOGLE_ADS_CLIENT_ID: 'g_client', GOOGLE_ADS_CLIENT_SECRET: 'g_secret', META_APP_ID: 'm_app', META_APP_SECRET: 'm_secret',
});

/** A stand-in for TikTok's and Google's APIs, answering in their documented shapes; records every call. */
function platforms(o: { tiktokTokenBad?: boolean } = {}) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const body = typeof init.body === 'string' ? init.body : init.body ? String(init.body) : '';
    calls.push({ url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body });
    const ok = (data: unknown) => Response.json({ code: 0, message: 'OK', request_id: 'r1', data });
    switch (u.pathname) {
      case '/v27.0/oauth/access_token':
        if (u.searchParams.get('grant_type') === 'fb_exchange_token') return Response.json({ access_token: 'm_long', token_type: 'bearer', expires_in: 5_184_000 });
        return Response.json({ access_token: 'm_short', token_type: 'bearer', expires_in: 5400 });
      case '/v27.0/me/adaccounts': return Response.json({ data: [{ id: 'act_42', name: 'Kemi Leather Ads', currency: 'NGN', account_status: 1 }], paging: { cursors: { after: 'x' } } });
      case '/v27.0/act_42/insights':
        return Response.json({ data: [{ ad_id: '111', ad_name: 'WhatsApp — hook 1', objective: 'OUTCOME_ENGAGEMENT', date_start: '2026-12-16', date_stop: '2026-12-16', spend: '8000.25', impressions: '5000', inline_link_clicks: '90',
          actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '12' }] }] });
      case '/v27.0/me/permissions': return Response.json({ success: true });
      case '/open_api/v1.3/oauth2/access_token/': return ok({ access_token: 'tt_access', advertiser_ids: ['7001'] });
      case '/open_api/v1.3/oauth2/advertiser/get/': return ok({ list: [{ advertiser_id: '7001', advertiser_name: 'Kemi Leather TikTok' }] });
      case '/open_api/v1.3/report/integrated/get/':
        if (o.tiktokTokenBad) return Response.json({ code: 40105, message: 'Access token is incorrect or has been revoked.', request_id: 'r2' });
        return ok({ list: [{ dimensions: { ad_id: '9001', stat_time_day: '2026-12-16 00:00:00' }, metrics: { spend: '12500.50', impressions: '8000', clicks: '140', conversion: '9' } }], page_info: { page: 1, total_page: 1 } });
      case '/open_api/v1.3/ad/get/': return ok({ list: [{ ad_id: '9001', ad_name: 'Totes — hook 1', ad_text: 'Handmade leather totes. Tap to message us.' }] });
      case '/token': {
        const form = new URLSearchParams(body);
        if (form.get('grant_type') === 'authorization_code') return Response.json({ access_token: 'g_access', refresh_token: 'g_refresh', expires_in: 3600 });
        return Response.json({ access_token: 'g_access_2', expires_in: 3600 });
      }
      case '/v26/customers:listAccessibleCustomers': return Response.json({ resourceNames: ['customers/1234567890', 'customers/5550001111'] });
      case '/revoke': return new Response('', { status: 200 });
    }
    const search = /^\/v26\/customers\/(\d+)\/googleAds:search$/.exec(u.pathname);
    if (search) {
      const q = JSON.parse(body);
      if (/FROM customer$/.test(q.query.trim())) {
        if (search[1] === '5550001111') return Response.json({ error: { code: 403, message: 'The caller does not have permission' } }, { status: 403 });
        return Response.json({ results: [{ customer: { descriptiveName: 'Kemi Leather Works', currencyCode: 'NGN' } }] });
      }
      // Two pages of ad results.
      if (!q.pageToken) return Response.json({ results: [{ adGroupAd: { ad: { id: '501', name: 'Shorts — hook 1' } }, segments: { date: '2026-12-16' }, metrics: { costMicros: '4500000000', impressions: '3000', clicks: '60', conversions: 4 } }], nextPageToken: 'p2' });
      return Response.json({ results: [{ adGroupAd: { ad: { id: '501', name: 'Shorts — hook 1' } }, segments: { date: '2026-12-17' }, metrics: { costMicros: '1500000000', impressions: '1000', clicks: '20', conversions: 1 } }] });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test('tokens are stored encrypted; a tampered or wrongly-keyed value is refused', () => {
  const box = seal({ access_token: 'secret_token' });
  assert.ok(!box.includes('secret_token'));
  assert.deepEqual(open(box), { access_token: 'secret_token' });
  const parts = box.split('.');
  assert.throws(() => open([parts[0], parts[1], parts[2], Buffer.from('tampered').toString('base64')].join('.')), SecretsError);
  const keep = process.env.AIADS_TOKEN_KEY;
  process.env.AIADS_TOKEN_KEY = Buffer.alloc(32, 9).toString('base64');
  assert.throws(() => open(box), /could not be decrypted/);
  process.env.AIADS_TOKEN_KEY = keep;
});

test('TikTok: sign-in only for the business that started it, once; then accounts, and each ad\'s daily results', async () => {
  const api = platforms();
  const url = new URL(await startConnection(cdb, 'demo', 'tiktok'));
  assert.equal(url.host, 'business-api.tiktok.com');
  const state = url.searchParams.get('state')!;
  assert.ok(state.length >= 24);

  // Another business cannot finish this sign-in, and a made-up state is refused.
  await assert.rejects(finishConnection(cdb, 'rival', 'tiktok', state, 'code', api.f), ConnectionError);
  await assert.rejects(finishConnection(cdb, 'demo', 'tiktok', 'forged', 'code', api.f), /expired or was not started here/);
  const { accounts } = await finishConnection(cdb, 'demo', 'tiktok', state, 'tt_code', api.f);
  assert.deepEqual(accounts, [{ id: '7001', name: 'Kemi Leather TikTok', currency: null }]);
  await assert.rejects(finishConnection(cdb, 'demo', 'tiktok', state, 'tt_code', api.f), /expired/, 'a sign-in works once');

  const exchange = api.calls.find((c) => c.url.endsWith('/oauth2/access_token/'))!;
  assert.deepEqual(JSON.parse(exchange.body), { app_id: 'tt_app', secret: 'tt_secret', auth_code: 'tt_code' });
  assert.equal(api.calls.find((c) => c.url.includes('/oauth2/advertiser/get/'))!.headers['Access-Token'], 'tt_access');
  const stored = await cdb.one<{ token_box: string; account_id: string }>("SELECT token_box, account_id FROM ad_connections WHERE client_id = 'demo' AND platform = 'tiktok'");
  assert.ok(!stored!.token_box.includes('tt_access'), 'the token is not stored readable');
  assert.equal(stored!.account_id, '7001', 'a single account is chosen automatically');

  await syncConnection(cdb, 'demo', 'tiktok', api.f);
  const report = new URL(api.calls.find((c) => c.url.includes('/report/integrated/get/'))!.url);
  assert.deepEqual([report.searchParams.get('report_type'), report.searchParams.get('data_level'), report.searchParams.get('dimensions')], ['BASIC', 'AUCTION_AD', '["ad_id","stat_time_day"]']);
  const row = await cdb.one<any>("SELECT ad_name, ad_text, spend_micro, impressions, clicks, results, day::text FROM connected_ad_results WHERE client_id = 'demo' AND platform = 'tiktok'");
  assert.deepEqual([row.ad_name, row.day, Number(row.spend_micro), Number(row.impressions), Number(row.clicks), Number(row.results)], ['Totes — hook 1', '2026-12-16', 12500500000, 8000, 140, 9]);
  assert.match(row.ad_text, /Tap to message us/);

  // The daily totals behind the Results chart: ads on one day added up, 30 days only, this business only.
  await cdb.run(`INSERT INTO connected_ad_results (client_id, platform, account_id, ad_id, day, spend_micro, results)
    VALUES ('demo','tiktok','7001','x1',current_date - 1,2000000,1), ('demo','tiktok','7001','x2',current_date - 1,3000000,2), ('demo','tiktok','7001','x1',current_date - 40,9000000,9)`);
  const api2 = new LocalConnections(cdb);
  const yesterday = (await cdb.one<{ d: string }>('SELECT (current_date - 1)::text AS d'))!.d;
  const days = await api2.daily('demo');
  assert.deepEqual(days.find((d) => d.day === yesterday), { platform: 'tiktok', day: yesterday, spend_micro: 5000000, results: 3 });
  assert.ok(!days.some((d) => d.spend_micro === 9000000), 'older than 30 days is left out');
  assert.deepEqual(await api2.daily('rival'), []);
  await cdb.run("DELETE FROM connected_ad_results WHERE ad_id IN ('x1', 'x2')");
});

test('Google Ads: lasting access, accounts with names and currency, results across pages, refreshed access, disconnect revokes', async () => {
  const api = platforms();
  const url = new URL(await startConnection(cdb, 'demo', 'google_ads'));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual([url.searchParams.get('scope'), url.searchParams.get('access_type'), url.searchParams.get('redirect_uri')],
    ['https://www.googleapis.com/auth/adwords', 'offline', 'https://craft.test/api/connections/google_ads/callback']);
  const { accounts } = await finishConnection(cdb, 'demo', 'google_ads', url.searchParams.get('state')!, 'g_code', api.f);
  assert.deepEqual(accounts, [{ id: '1234567890', name: 'Kemi Leather Works', currency: 'NGN' }, { id: '5550001111', name: '5550001111', currency: null }]);
  assert.equal((await cdb.one<{ a: string | null }>("SELECT account_id AS a FROM ad_connections WHERE client_id = 'demo' AND platform = 'google_ads'"))!.a, null, 'two accounts: the owner chooses');

  await assert.rejects(chooseAccount(cdb, 'demo', 'google_ads', '999'), /not one this connection can read/);
  await chooseAccount(cdb, 'demo', 'google_ads', '1234567890');
  await syncConnection(cdb, 'demo', 'google_ads', api.f);
  const rows = await cdb.all<any>("SELECT day::text, spend_micro, results FROM connected_ad_results WHERE client_id = 'demo' AND platform = 'google_ads' ORDER BY day");
  assert.deepEqual(rows.map((r) => [r.day, Number(r.spend_micro), Number(r.results)]), [['2026-12-16', 4500000000, 4], ['2026-12-17', 1500000000, 1]]);
  const query = JSON.parse(api.calls.find((c) => c.url.endsWith('/customers/1234567890/googleAds:search') && c.body.includes('ad_group_ad'))!.body).query;
  assert.match(query, /metrics\.cost_micros.*FROM ad_group_ad WHERE segments\.date BETWEEN/s);

  // An expired access token is refreshed with the refresh token before syncing.
  await cdb.run("UPDATE ad_connections SET token_box = ? WHERE client_id = 'demo' AND platform = 'google_ads'", [seal({ access_token: 'old', refresh_token: 'g_refresh', expires_at: Date.now() - 1000 })]);
  await syncConnection(cdb, 'demo', 'google_ads', api.f);
  const refresh = api.calls.filter((c) => c.url.endsWith('/token')).at(-1)!;
  assert.equal(new URLSearchParams(refresh.body).get('grant_type'), 'refresh_token');
  assert.equal(api.calls.at(-1)!.headers.authorization, 'Bearer g_access_2');

  await disconnect(cdb, 'demo', 'google_ads', api.f);
  assert.ok(api.calls.some((c) => c.url.startsWith('https://oauth2.googleapis.com/revoke?token=g_refresh')));
  assert.equal(await cdb.one("SELECT 1 FROM ad_connections WHERE client_id = 'demo' AND platform = 'google_ads'"), undefined);
});

test('a revoked token asks the owner to connect again; one business never sees another\'s connection', async () => {
  const bad = platforms({ tiktokTokenBad: true });
  await assert.rejects(syncConnection(cdb, 'demo', 'tiktok', bad.f), (e: unknown) => e instanceof ConnectionError && e.reconnect);
  const c = await cdb.one<{ status: string; last_error: string }>("SELECT status, last_error FROM ad_connections WHERE client_id = 'demo' AND platform = 'tiktok'");
  assert.equal(c!.status, 'needs_reconnect');
  assert.match(c!.last_error, /revoked/);
  assert.equal((await cdb.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM ad_connections WHERE client_id = 'rival'"))!.n, 0);
  assert.equal(await syncConnection(cdb, 'rival', 'tiktok', bad.f).then((r) => r.rows), 0, 'nothing to sync for a business without a connection');

  // Without the settings, nothing can be started.
  const keep = process.env.TIKTOK_ADS_AUTH_URL;
  delete process.env.TIKTOK_ADS_AUTH_URL;
  await assert.rejects(startConnection(cdb, 'demo', 'tiktok'), /not set up on this server/);
  process.env.TIKTOK_ADS_AUTH_URL = keep;
});

test('Meta: Facebook sign-in, a long-lived token, the ad account checked from Meta, results counted by objective', async () => {
  const api = platforms();
  const url = new URL(await startConnection(cdb, 'demo', 'meta'));
  assert.equal(url.origin + url.pathname, 'https://www.facebook.com/v27.0/dialog/oauth');
  assert.deepEqual([url.searchParams.get('scope'), url.searchParams.get('response_type'), url.searchParams.get('redirect_uri')], ['ads_read,ads_management,pages_show_list,pages_read_engagement', 'code', 'https://craft.test/api/connections/meta/callback']);
  process.env.META_LOGIN_CONFIG_ID = 'cfg_9';
  const withConfig = new URL(await startConnection(cdb, 'demo', 'meta'));
  assert.deepEqual([withConfig.searchParams.get('config_id'), withConfig.searchParams.get('scope')], ['cfg_9', null], 'Login for Business uses its configuration instead of a scope');
  delete process.env.META_LOGIN_CONFIG_ID;

  await finishConnection(cdb, 'demo', 'meta', url.searchParams.get('state')!, 'm_code', api.f);
  const exchanges = api.calls.filter((c) => c.url.includes('/oauth/access_token')).map((c) => new URL(c.url).searchParams);
  assert.equal(exchanges[0].get('code'), 'm_code');
  assert.equal(exchanges[1].get('fb_exchange_token'), 'm_short', 'swapped for a long-lived token');
  const conn = await cdb.one<{ account_id: string; ends: string }>("SELECT account_id, access_ends_at::date::text AS ends FROM ad_connections WHERE client_id = 'demo' AND platform = 'meta'");
  assert.equal(conn!.account_id, 'act_42');
  assert.ok(conn!.ends, 'when access ends is kept, so the owner is warned before');

  // The ad account page is filled in from Meta: the ID, the currency, and that no payment method is set yet.
  await p.pump();   // the chosen account reaches core's ad-account page as an event
  const setup = await p.db.one<any>("SELECT ad_account_id, currency, payment_method_ticked, connect_status FROM ad_account_setup WHERE client_id = 'demo'");
  assert.deepEqual([setup.ad_account_id, setup.currency, setup.payment_method_ticked, setup.connect_status], ['act_42', 'NGN', false, 'connected']);

  await syncConnection(cdb, 'demo', 'meta', api.f);
  const insights = new URL(api.calls.find((c) => c.url.includes('/act_42/insights'))!.url).searchParams;
  assert.deepEqual([insights.get('level'), insights.get('time_increment')], ['ad', '1']);
  const row = await cdb.one<any>("SELECT ad_name, spend_micro, clicks, results FROM connected_ad_results WHERE client_id = 'demo' AND platform = 'meta'");
  assert.deepEqual([row.ad_name, Number(row.spend_micro), Number(row.clicks), Number(row.results)], ['WhatsApp — hook 1', 8000250000, 90, 12], 'WhatsApp conversations count as results for an engagement campaign');

  // After about 60 days Meta's access ends: the owner is asked to connect again.
  await cdb.run("UPDATE ad_connections SET token_box = ? WHERE client_id = 'demo' AND platform = 'meta'", [seal({ access_token: 'm_long', expires_at: Date.now() - 1000 })]);
  await assert.rejects(syncConnection(cdb, 'demo', 'meta', api.f), (e: unknown) => e instanceof ConnectionError && e.reconnect);
  assert.equal((await cdb.one<{ status: string }>("SELECT status FROM ad_connections WHERE client_id = 'demo' AND platform = 'meta'"))!.status, 'needs_reconnect');

  await disconnect(cdb, 'demo', 'meta', api.f);
  assert.ok(api.calls.some((c) => c.method === 'DELETE' && c.url.includes('/v27.0/me/permissions')));
  await p.pump();
  assert.equal((await p.db.one<{ s: string }>("SELECT connect_status AS s FROM ad_account_setup WHERE client_id = 'demo'"))!.s, 'not_connected');
});

test('a sign-in started from the interview returns there; no other address can be slipped in', async () => {
  const api = platforms();
  const fromInterview = new URL(await startConnection(cdb, 'demo', 'meta', '/interview')).searchParams.get('state')!;
  assert.equal((await finishConnection(cdb, 'demo', 'meta', fromInterview, 'm_code', api.f)).returnTo, '/interview');
  for (const elsewhere of ['https://evil.example', '//evil.example', '/admin', '/interview/../admin']) {
    const state = new URL(await startConnection(cdb, 'demo', 'meta', elsewhere)).searchParams.get('state')!;
    assert.equal((await finishConnection(cdb, 'demo', 'meta', state, 'm_code', api.f)).returnTo, null, elsewhere);
  }
  await disconnect(cdb, 'demo', 'meta', api.f);
});
