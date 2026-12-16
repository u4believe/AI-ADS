/** Buying on open websites: safe fetching, site reports, isolation between businesses, who may move money, and escrow. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { trialBalance } from '../src/core/ledger.ts';
import { auditCampaign } from '../src/core/openweb/audit.ts';
import { buildMediaPlan } from '../src/core/openweb/plan.ts';
import { checkUrl, isPublicAddress, normaliseSite, robotsAllows, safeLookup, setFetcherForTests, type FetchTextResult } from '../src/core/openweb/net.ts';
import { as, ok, refused, setup } from './helpers.ts';

const p = await setup();
after(() => setFetcherForTests(null));

test('only public websites on the standard ports can be fetched', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe']) {
    assert.equal(isPublicAddress(ip), false, `${ip} is not public`);
  }
  for (const ip of ['102.89.32.1', '41.58.0.1', '2606:4700::1111', '::ffff:102.89.32.1']) assert.equal(isPublicAddress(ip), true, `${ip} is public`);
  for (const bad of ['http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'https://example.com:5433/', 'ftp://example.com/', 'http://localhost/', 'http://db.internal/', 'https://user:pw@example.com/']) {
    assert.throws(() => checkUrl(bad), `${bad} is refused`);
  }
  assert.throws(() => normaliseSite('10.0.0.5'));
  assert.throws(() => normaliseSite('localhost:5433'));
  assert.deepEqual(normaliseSite('https://www.Punchng.com/news'), { origin: 'https://www.punchng.com', hostname: 'punchng.com', apex: 'punchng.com' });
  assert.equal(normaliseSite('blog.shop.com.ng').apex, 'shop.com.ng');
  // A name that resolves to a private address is refused at the moment of connecting.
  const err = await new Promise<Error | null>((r) => safeLookup('localhost', {}, (e) => r(e)));
  assert.match(String(err?.message), /non-public address/);
});

// ---- A stand-in web --------------------------------------------------------------------------------------

const page = (body: string) => `<!doctype html><html><head><title>Site</title><script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"></script></head><body>
  <a href="/about">About</a><a href="/contact">Contact</a><a href="/advertise">Advertise with us</a>
  <article><p>By <span itemprop="author">Ada Obi</span></p>${'<p>' + 'Lagos traffic news and business reports today. '.repeat(120) + '</p>'}</article>
  <div class="ad-slot" data-ad-slot="1"></div>${body}</body></html>`;
const ok200 = (url: string, text: string): FetchTextResult => ({ ok: true, status: 200, url, finalUrl: url, text, truncated: false });
const miss = (url: string): FetchTextResult => ({ ok: false, status: 404, url, finalUrl: url, text: 'Not found', truncated: false });
const fetched: string[] = [];
setFetcherForTests(async (url) => {
  fetched.push(url);
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'rdap.org') return ok200(url, JSON.stringify({ events: [{ eventAction: 'registration', eventDate: '2012-03-01T00:00:00Z' }] }));
  if (u.pathname === '/robots.txt') return ok200(url, 'User-agent: *\nDisallow: /private\n');
  if (host === 'goodnews.ng') {
    if (u.pathname === '/ads.txt') return ok200(url, 'google.com, pub-123, DIRECT, f08c47fec0942fa0\npubmatic.com, 156, DIRECT\nopenx.com, 5, RESELLER\nOWNERDOMAIN=goodnews.ng\n');
    return ok200(url, page(''));
  }
  if (host === 'lagosblog.ng') {
    if (u.pathname === '/ads.txt') return ok200(url, '<html><body>Page not found</body></html>'); // a 200 HTML page: no ads.txt
    return ok200(url, page(''));
  }
  if (host === 'emptysite.ng') return u.pathname === '/ads.txt' ? miss(url) : ok200(url, '<html><body><p>Hello.</p></body></html>');
  return miss(url);
});

test('a site report: buyability, score, routes, checklist — saved for the business that asked', async () => {
  const r = await ok(p, as('owner_ui'), 'site_full_report', { site: 'goodnews.ng' });
  assert.equal(r.assessment.bucket, 'open_programmatic');
  assert.ok(r.assessment.qualityScore >= 70, String(r.assessment.qualityScore));
  const routes = r.assessment.availableRoutes.map((x: any) => x.id);
  assert.ok(routes.includes('google_ads_placement') && routes.includes('dsp_open_exchange'));
  assert.equal(r.adsTxt.variables.OWNERDOMAIN, 'goodnews.ng');
  assert.ok(r.report_id > 0);
  assert.ok(!fetched.some((u) => u.includes('similarweb')), 'no traffic provider configured: no figure is guessed');
  assert.ok(r.assessment.openQuestions.some((q: string) => /SimilarWeb or Semrush/.test(q)));

  const gated = await ok(p, as('owner_ui'), 'site_full_report', { site: 'emptysite.ng' });
  assert.equal(gated.assessment.bucket, 'gated');
  assert.equal(gated.assessment.verdict, 'cannot_buy');

  assert.match(await refused(p, as('owner_ui'), 'site_full_report', { site: '127.0.0.1' }), /numeric address|not a public/);
  assert.equal((await ok(p, as('owner_ui'), 'site_gate_check', { site: 'lagosblog.ng' })).bucket, 'direct_only', 'an HTML page at /ads.txt counts as no ads.txt');
});

test('robots.txt: the longest matching rule wins', async () => {
  assert.equal(await robotsAllows('https://goodnews.ng', '/private/x'), false);
  assert.equal(await robotsAllows('https://goodnews.ng', '/'), true);
});

test('human checks belong to one business; agents can read and plan but never record checks or touch money', async () => {
  await ok(p, as('owner_ui'), 'site_record_manual_checks', { site: 'lagosblog.ng', analytics_access: 'refused' });
  const mine = await ok(p, as('owner_ui'), 'site_full_report', { site: 'lagosblog.ng' });
  assert.ok(mine.assessment.killListHits.includes('Won\'t give live analytics access'));
  // Another business sees none of it.
  await p.db.run("INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end) VALUES ('rival', 'starter', 'active', now(), now() + interval '30 days') ON CONFLICT DO NOTHING");
  const theirs = await ok(p, as('owner_ui', 'rival'), 'site_full_report', { site: 'lagosblog.ng' });
  assert.equal(theirs.manualChecks, null);
  assert.ok(!theirs.assessment.killListHits.includes('Won\'t give live analytics access'));

  for (const role of ['strategist', 'copywriter', 'critic', 'developer'] as const) {
    for (const tool of ['site_record_manual_checks', 'payment_intent_create', 'payment_mark_funded', 'payment_release_milestone', 'payment_refund']) {
      assert.match(await refused(p, as(role), tool, {}), /not available/);
    }
  }
  assert.match(await refused(p, as('owner_ui'), 'payment_mark_funded', { booking_id: 'x', provider_ref: 'abcd' }), /not available/, 'owners cannot release their own escrow');
  assert.ok((await ok(p, as('developer'), 'media_plan_build', { budget_ngn: 300000, objective: 'leads', duration_days: 14 })).allocations.length);
});

test('escrow is off until switched on, and never holds money for platform routes', async () => {
  delete process.env.AIADS_ESCROW_ENABLED;
  assert.match(await refused(p, as('owner_ui'), 'payment_intent_create', { site: 'lagosblog.ng', route_id: 'direct_small', amount_ngn: 30000, term_days: 7, flight_start: '2026-12-20' }), /switched off/);
  process.env.AIADS_ESCROW_ENABLED = '1';
  assert.match(await refused(p, as('owner_ui'), 'payment_intent_create', { site: 'goodnews.ng', route_id: 'google_ads_placement', amount_ngn: 30000, term_days: 7, flight_start: '2026-12-20' }), /paid to the platform by you directly/);
  assert.match(await refused(p, as('owner_ui'), 'payment_intent_create', { site: 'goodnews.ng', route_id: 'direct_small', amount_ngn: 30000, term_days: 7, flight_start: '2026-12-20', quality_score: 99 }), /Unrecognized key|quality_score/, 'the score cannot be supplied by the caller');
});

test('a direct booking: guardrails from Craft’s own records, funding, staged release on measured evidence, refund — all on the ledger', async () => {
  process.env.AIADS_ESCROW_ENABLED = '1';
  const site = 'goodnews.ng';
  // The site has DIRECT inventory; book its sponsored content route after a fresh report.
  await ok(p, as('owner_ui'), 'site_full_report', { site });
  const big = await ok(p, as('owner_ui'), 'payment_intent_create', { site, route_id: 'pmp_deal', amount_ngn: 30000, term_days: 7, flight_start: '2026-12-20' }).catch(() => null);
  assert.equal(big, null, 'a DSP route is not a publisher booking either');

  // Make the site direct-bookable: record that it sells sponsored posts (advertise page) — it already has one.
  const over = await ok(p, as('owner_ui'), 'payment_intent_create', { site, route_id: 'sponsored_content', amount_ngn: 80000, term_days: 14, flight_start: '2026-12-01', committed_impressions: 40000 });
  assert.equal(over.status, 'blocked');
  assert.ok(over.guardrails.blocks.some((b: string) => /₦50,000 cap/.test(b)) && over.guardrails.blocks.some((b: string) => /7-day cap/.test(b)));

  const b = await ok(p, as('owner_ui'), 'payment_intent_create', { site, route_id: 'sponsored_content', amount_ngn: 45000, term_days: 7, flight_start: '2026-12-01', committed_impressions: 40000 });
  assert.equal(b.status, 'awaiting_funding');
  assert.equal(b.first_with_publisher, true);
  assert.deepEqual(b.milestones.map((m: any) => [m.id, m.amount_ngn]), [['tag_live', 18000], ['mid_flight_delivery', 13500], ['final_delivery', 13500]]);
  assert.ok(b.guardrails.warnings.some((w: string) => /Not checked yet: Seen live GA4/.test(w)), 'warnings name the check as the owner sees it');

  const admin = as('admin');
  await ok(p, admin, 'payment_mark_funded', { booking_id: b.id, provider_ref: 'PSK_REF_001' });
  const evidence = { ad_server_impressions: 9000, first_impression_on: '2026-12-02', note: 'GAM shows the tag serving from the first day.' };
  // Human checks not yet passed: nothing is released.
  assert.match(await refused(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'tag_live', evidence }), /have not passed/);
  await ok(p, as('owner_ui'), 'site_record_manual_checks', {
    site, claimed_monthly_visits: 300000, observed_monthly_visits: 200000, analytics_access: 'read_only_access',
    cac_verified: true, account_name_matches: true, accepts_third_party_ad_tag: true, live_placement_sighted_on: '2026-12-03',
  });
  await ok(p, as('owner_ui'), 'site_full_report', { site });
  assert.match(await refused(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'mid_flight_delivery', evidence }), /in order/);
  assert.match(await refused(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'tag_live', evidence: { ...evidence, first_impression_on: '2026-12-05' } }), /more than 48 hours/);
  let now = await ok(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'tag_live', evidence });
  assert.equal(now.status, 'partially_released');

  // Mid-flight: needs an audit recorded for this booking showing 40% of the committed volume.
  const thin = await ok(p, as('owner_ui'), 'campaign_audit', { site, format: 'standard_banner_open_exchange', ad_server_impressions: 12000, ad_server_clicks: 20, ga4_sessions: 18, conversions: 1, booking_id: b.id });
  assert.match(await refused(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'mid_flight_delivery', evidence: { audit_id: thin.audit_id, note: 'Mid-flight figures from GAM.' } }), /under 40%/);
  const mid = await ok(p, as('owner_ui'), 'campaign_audit', { site, format: 'standard_banner_open_exchange', ad_server_impressions: 20000, ad_server_clicks: 30, ga4_sessions: 27, conversions: 2, booking_id: b.id });
  now = await ok(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'mid_flight_delivery', evidence: { audit_id: mid.audit_id, note: 'Half the volume delivered, audit clean.' } });
  assert.equal(now.balance_ngn.released, 31500);

  // Final: only one sighting so far, so it is refused; the owner gets the last stage back instead.
  const fin = await ok(p, as('owner_ui'), 'campaign_audit', { site, format: 'standard_banner_open_exchange', ad_server_impressions: 41000, ad_server_clicks: 60, ga4_sessions: 55, conversions: 3, publisher_reported_impressions: 43000, booking_id: b.id });
  assert.match(await refused(p, admin, 'payment_release_milestone', { booking_id: b.id, milestone_id: 'final_delivery', evidence: { audit_id: fin.audit_id, note: 'Final reconciliation.' } }), /sighted 1 time/);
  now = await ok(p, admin, 'payment_refund', { booking_id: b.id, reason: 'The placement could not be sighted twice.' });
  assert.equal(now.status, 'refunded');
  assert.deepEqual(now.balance_ngn, { held: 0, released: 31500, refunded: 13500 });
  assert.ok(now.events.map((e: any) => e.event).join(',').startsWith('created,funded,stage_released,stage_released,refunded'));

  // The ledger balances, and nothing is left held for this booking.
  for (const c of ['NGN_KOBO', 'USD_MICRO']) assert.equal((await trialBalance(p.db)).filter((r) => r.currency === c).reduce((n, r) => n + r.balance, 0), 0);
  const held = (await trialBalance(p.db)).find((r) => r.account === 'liability:escrow_held')?.balance ?? 0;
  assert.equal(held, 0);
  // History can't be edited; another business can't see the booking.
  await assert.rejects(p.db.run("UPDATE open_web_booking_events SET detail = 'x' WHERE booking_id = ?", [b.id]));
  assert.match(await refused(p, as('owner_ui', 'rival'), 'payment_intent_get', { booking_id: b.id }), /No booking/);
  // The publisher has not delivered a booking in full, so the next one still faces the first-booking caps.
  const second = await ok(p, as('owner_ui'), 'payment_intent_create', { site, route_id: 'sponsored_content', amount_ngn: 90000, term_days: 14, flight_start: '2027-01-10', committed_impressions: 80000 });
  assert.equal(second.first_with_publisher, true);
  assert.equal(second.status, 'blocked');
  delete process.env.AIADS_ESCROW_ENABLED;
});

test('audits and plans: implausible CTR stops buying; small volumes are not judged; Craft’s own benchmark is the comparison when there is one', () => {
  const bot = auditCampaign({ placement: { site: 'x.ng' }, format: 'standard_banner_open_exchange', adServerImpressions: 60000, adServerClicks: 1200, ga4Sessions: 100, conversions: 0 });
  assert.equal(bot.verdict, 'stop_buying');
  assert.ok(bot.signals.find((s) => s.id === 'ctr_suspicious')!.fired && bot.signals.find((s) => s.id === 'click_session_gap')!.fired);
  assert.equal(auditCampaign({ placement: { site: 'x.ng' }, format: 'native', adServerImpressions: 4000, adServerClicks: 40, ga4Sessions: 36, conversions: 1 }).verdict, 'insufficient_data');
  const plan = buildMediaPlan({ budgetNgn: 500000, objective: 'leads', durationDays: 14 }, { per: 'lead', lowNgn: 241, highNgn: 440, typicalNgn: 430, campaigns: 11, label: 'digital products' });
  assert.match(plan.benchmarkComparison.basis, /digital products businesses actually paid per lead/);
  assert.match(buildMediaPlan({ budgetNgn: 500000, objective: 'leads', durationDays: 14 }).benchmarkComparison.basis, /general Nigerian Meta/);
});
