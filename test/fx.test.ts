/** The live dollar–naira rate with its safety margin, and how a media plan uses it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchUsdNgn, usdNgn } from '../src/core/fx.ts';
import { buildMediaPlan } from '../src/core/openweb/plan.ts';
import { as, ok, setup } from './helpers.ts';

const p = await setup();

/** A stand-in for the rate feed: answers with the given naira rate, or fails. */
function feed(ngn: number | null, status = 200) {
  let calls = 0;
  const f = (async () => {
    calls++;
    if (ngn === null) throw new Error('getaddrinfo ENOTFOUND open.er-api.com');
    return new Response(JSON.stringify({ result: 'success', base_code: 'USD', time_last_update_unix: 1797465752, rates: { USD: 1, NGN: ngn } }), { status });
  }) as unknown as typeof fetch;
  return { f, calls: () => calls };
}

test('the live rate gets a 10% safety margin, is stored, and is reused for an hour without fetching again', async () => {
  const a = feed(1384.67);
  const r = await usdNgn(p.db, a.f);
  assert.deepEqual([r.source, r.market, r.marginPct, r.rate], ['live', 1384.67, 10, 1523.14]);
  assert.match(r.note, /Live rate ₦1,384\.67 \+ 10% safety margin/);
  assert.equal(r.asOf?.slice(0, 10), '2026-12-17');

  const again = await usdNgn(p.db, a.f);
  assert.equal(a.calls(), 1, 'reused, not fetched again');
  // Over an hour old: fetched again.
  await p.db.run("UPDATE fx_rates SET fetched_at = now() - interval '61 minutes'");
  await usdNgn(p.db, a.f);
  assert.equal(a.calls(), 2, 'refreshed after an hour');
  assert.equal(again.rate, 1523.14);

  process.env.CRAFT_FX_MARGIN_PCT = '0';
  assert.equal((await usdNgn(p.db, a.f)).rate, 1384.67, 'the margin is a setting');
  delete process.env.CRAFT_FX_MARGIN_PCT;
});

test('when the feed is down: the last stored rate for up to 7 days, then the fixed rate in settings — and it says so', async () => {
  await p.db.run("UPDATE fx_rates SET fetched_at = now() - interval '2 days'");
  const down = feed(null);
  const stored = await usdNgn(p.db, down.f);
  assert.equal(down.calls(), 1, 'a stale rate is refreshed first');
  assert.deepEqual([stored.source, stored.market], ['stored', 1384.67]);
  assert.match(stored.note, /feed is unavailable/);

  await p.db.run("UPDATE fx_rates SET fetched_at = now() - interval '8 days'");
  process.env.CRAFT_USD_NGN_RATE = '1500';
  const fixed = await usdNgn(p.db, down.f);
  assert.deepEqual([fixed.source, fixed.market, fixed.rate], ['fallback', 1500, 1650]);
  assert.match(fixed.note, /CRAFT_USD_NGN_RATE/);
  delete process.env.CRAFT_USD_NGN_RATE;
});

test('a broken feed is not believed', async () => {
  await assert.rejects(fetchUsdNgn(feed(3).f), /no usable naira rate/);
  await assert.rejects(fetchUsdNgn(feed(1384, 500).f), /HTTP 500/);
});

test('the margin makes forecasts more cautious: dearer dollar views, fewer impressions; the plan names the rate', async () => {
  const input = { budgetNgn: 500000, objective: 'awareness' as const, durationDays: 14, allocationOverride: { dsp_open_exchange: 1 } };
  const market = buildMediaPlan(input, null, { rate: 1384.67, market: 1384.67, marginPct: 0, source: 'live', asOf: null, note: '' });
  const safe = buildMediaPlan(input, null, { rate: 1523.14, market: 1384.67, marginPct: 10, source: 'live', asOf: null, note: '' });
  assert.ok(safe.forecast.impressions.high < market.forecast.impressions.high);
  assert.ok(safe.forecast.assumedCpmNgn.low > market.forecast.assumedCpmNgn.low);

  // Through the tool: the stored live rate (refreshed above) is used, and shown.
  await p.db.run("INSERT INTO fx_rates (base, quote, rate, source) VALUES ('USD', 'NGN', 1384.67, 'test')");
  const plan = await ok(p, as('owner_ui'), 'media_plan_build', { budget_ngn: 500000, objective: 'leads', duration_days: 14 });
  assert.deepEqual([plan.fx.source, plan.fx.rate], ['live', 1523.14]);

  // An own split over some routes only (every route used to be required).
  const own = await ok(p, as('owner_ui'), 'media_plan_build', { budget_ngn: 500000, objective: 'awareness', duration_days: 14, allocation_override: { dsp_open_exchange: 1 } });
  assert.deepEqual(own.allocations.map((a: any) => a.routeId), ['dsp_open_exchange']);
  assert.equal(own.forecast.assumedCpmNgn.low, Math.round(1523.14));
});

test('Open Exchange Rates is used first when an App ID is set; its key is never stored; if it refuses, the daily feed takes over', async () => {
  const urls: string[] = [];
  const both = (oxr: { status: number; body: unknown }) => (async (url: string) => {
    urls.push(url);
    if (url.startsWith('https://openexchangerates.org/')) return new Response(JSON.stringify(oxr.body), { status: oxr.status });
    return new Response(JSON.stringify({ result: 'success', time_last_update_unix: 1797465752, rates: { NGN: 1384.67 } }), { status: 200 });
  }) as unknown as typeof fetch;
  process.env.OPEN_EXCHANGE_RATES_APP_ID = 'oxr_secret_123';
  try {
    await p.db.run('DELETE FROM fx_rates');
    const r = await usdNgn(p.db, both({ status: 200, body: { timestamp: 1797530400, base: 'USD', rates: { NGN: 1390.25 } } }));
    assert.deepEqual([r.source, r.market, r.rate], ['live', 1390.25, 1529.28]);
    assert.equal(urls.at(-1), 'https://openexchangerates.org/api/latest.json?app_id=oxr_secret_123&symbols=NGN');
    const row = await p.db.one<{ source: string }>('SELECT source FROM fx_rates ORDER BY id DESC LIMIT 1');
    assert.equal(row!.source, 'https://openexchangerates.org/api/latest.json', 'the App ID is not stored');

    // A refused key (or Open Exchange Rates down): the daily open feed instead.
    await p.db.run('DELETE FROM fx_rates');
    const fallback = await usdNgn(p.db, both({ status: 401, body: { error: true, status: 401, message: 'invalid_app_id' } }));
    assert.deepEqual([fallback.source, fallback.market], ['live', 1384.67]);
    assert.match(urls.at(-1)!, /open\.er-api\.com/);
  } finally {
    delete process.env.OPEN_EXCHANGE_RATES_APP_ID;
  }
});
