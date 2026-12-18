/** The Websites screens' storage: saved plans, briefs and tracking belong to one business only. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestWork, saveWork } from '../src/core/openweb/store.ts';
import { as, ok, setup } from './helpers.ts';

const p = await setup();

test('a media plan is saved for the business that made it; another business cannot open it by id', async () => {
  const input = { budget_ngn: 200000, objective: 'leads', duration_days: 30 };
  const plan = await ok(p, as('owner_ui'), 'media_plan_build', input);
  const id = await saveWork(p.db, 'demo', 'media_plan', input, plan);
  const mine = await latestWork(p.db, 'demo', 'media_plan', id);
  assert.equal(mine?.output.input.budgetNgn, 200000);
  assert.ok(mine?.output.allocations.length);
  assert.equal(await latestWork(p.db, 'rival', 'media_plan', id), null, 'not visible to another business');
  assert.equal(await latestWork(p.db, 'demo', 'creative_brief', id), null, 'kinds are kept apart');

  // Without an id, the latest one comes back.
  const second = await saveWork(p.db, 'demo', 'media_plan', { ...input, budget_ngn: 300000 }, { ...plan, input: { ...plan.input, budgetNgn: 300000 } });
  assert.equal((await latestWork(p.db, 'demo', 'media_plan'))?.id, second);

  // Deleting the business deletes its work.
  await p.db.run("INSERT INTO businesses (id, name) VALUES ('temp_biz', 'Temp')");
  await saveWork(p.db, 'temp_biz', 'tracking_plan', {}, {});
  await p.db.run("DELETE FROM businesses WHERE id = 'temp_biz'");
  assert.equal(await latestWork(p.db, 'temp_biz', 'tracking_plan'), null);
});

test('a site lists only the ways of buying it accepts, from its own ads.txt and pages', async () => {
  const { deriveRoutes } = await import('../src/core/openweb/gating.ts');
  const line = (sellerDomain: string, relationship: string) => ({ sellerDomain, relationship, recognisedExchange: true });
  const page = (o: { tech?: string[]; advertise?: boolean }) => ({ detected: (o.tech ?? []).map((id) => ({ id })), commerce: { advertisePageUrl: o.advertise ? 'https://x.ng/advertise' : null, mediaKitUrl: null } });
  const ids = (r: { available: { id: string }[] }) => r.available.map((x) => x.id).sort();

  // Resold through exchanges only: Google placement and a DSP — no deals, no direct booking, no Meta, no audience targeting.
  const resold = deriveRoutes('open_programmatic', { sellers: [line('google.com', 'RESELLER'), line('pubmatic.com', 'RESELLER')], counts: { direct: 0 } } as any, page({}) as any, 80);
  assert.deepEqual(ids(resold), ['dsp_open_exchange', 'google_ads_placement']);
  assert.ok(resold.blocked.some((b) => b.route === 'pmp_deal' && /only resold/.test(b.why)));

  // Sells through exchanges as the direct seller AND has an advertise page: deals, direct booking and sponsored articles too.
  const sells = deriveRoutes('open_programmatic', { sellers: [line('google.com', 'DIRECT')], counts: { direct: 1 } } as any, page({ advertise: true }) as any, 80);
  assert.deepEqual(ids(sells), ['direct_established', 'dsp_open_exchange', 'google_ads_placement', 'pmp_deal', 'programmatic_guaranteed', 'sponsored_content']);

  // Ads on the page but no ads.txt: Google placement (AdSense) and a direct booking — not sponsored articles without an advertise page.
  const direct = deriveRoutes('direct_only', { sellers: [], counts: { direct: 0 } } as any, page({ tech: ['adsense'] }) as any, 50);
  assert.deepEqual(ids(direct), ['direct_small', 'google_ads_placement']);

  // Below the quality floor, no money is routed to the publisher.
  const weak = deriveRoutes('direct_only', { sellers: [], counts: { direct: 0 } } as any, page({ advertise: true }) as any, 30);
  assert.deepEqual(ids(weak), []);
});
