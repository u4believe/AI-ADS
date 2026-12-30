/** The pattern memory: every ad teaches the library, winners and losers alike, and the writers get both. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGateway } from '../src/core/ai/gateway.ts';
import { markStillRunning, saveLibraryAd } from '../src/core/library/ads.ts';
import { analyzeLibraryAd } from '../src/core/library/analyze.ts';
import { outcomeOf, strengthFrom } from '../src/core/library/learn.ts';
import { STAGES } from '../src/core/pipeline/stages.ts';
import { as, fakeProvider, ok, setup } from './helpers.ts';

const p = await setup();
const db = p.learningDb;
const gateway = createGateway(p.db, [fakeProvider()]);

/** Saves and breaks down a fashion ad. The stand-in model gives every ad the same patterns, so they merge. */
async function learnAd(n: number, dates: { started: string; seen?: string; stopped?: string }, text = 'Still tired of wigs that tangle? Pay on delivery anywhere in Lagos.') {
  const { id } = await saveLibraryAd(db, {
    source: 'manual', platform: 'meta', externalId: `mem${n}`, market: 'NG', advertiser: `Shop ${n}`, businessType: 'fashion_retail',
    adText: text, startedOn: dates.started, lastSeenRunning: dates.seen ?? null, stoppedOn: dates.stopped ?? null,
  });
  await analyzeLibraryAd(db, gateway, id);
  return id;
}
// The learned one: the demo data also has a hand-made fashion offer pattern with no evidence.
const pattern = (stage: string) => db.one("SELECT id, winners, losers, unproven, strength, why_it_fails FROM patterns WHERE business_type = 'fashion_retail' AND stage = ? AND winners + losers + unproven > 0", [stage]);

test('an ad’s outcome comes from how long it ran', () => {
  assert.equal(outcomeOf({ started_on: '2026-09-01', last_seen_running: '2026-10-15', stopped_on: null }), 'winner');
  assert.equal(outcomeOf({ started_on: '2026-09-01', last_seen_running: null, stopped_on: '2026-09-05' }), 'loser');
  assert.equal(outcomeOf({ started_on: '2026-09-01', last_seen_running: '2026-09-10', stopped_on: null }), 'unproven', 'still running after 9 days: not proven yet');
  assert.equal(outcomeOf({ started_on: null, last_seen_running: '2026-09-10', stopped_on: null }), 'unproven');
  assert.equal(strengthFrom(0, 0, 1), 0.5);
  assert.ok(strengthFrom(3, 0, 0) > strengthFrom(1, 0, 0) && strengthFrom(0, 2, 0) < 0.3);
});

test('an ad with real results is never judged by how long it ran', () => {
  const p = (o: object) => ({ spend_ngn: 20000, results: 0, kind: 'purchase', cost_per_result_ngn: null, typical_cost_ngn: null, profit_ngn: null, ...o });
  const short = { started_on: '2026-09-01', last_seen_running: null, stopped_on: '2026-09-03' };
  const long = { started_on: '2026-09-01', last_seen_running: '2026-10-15', stopped_on: null };
  assert.equal(outcomeOf({ ...short, performance: p({ spend_ngn: 900 }) }), 'unproven', 'a cheap test stopped early says nothing');
  assert.equal(outcomeOf({ ...long, performance: p({ spend_ngn: 80 }) }), 'unproven', 'left on without spending is not a winner');
  assert.equal(outcomeOf({ ...short, performance: p({}) }), 'loser', 'real money, no orders');
  assert.equal(outcomeOf({ ...short, performance: p({ kind: 'lead', results: 20, cost_per_result_ngn: 1000, typical_cost_ngn: 1500 }) }), 'winner');
  for (const kind of ['profile_visit', 'engagement', 'click', 'other']) assert.equal(outcomeOf({ ...short, performance: p({ kind }) }), 'unproven', `${kind}: not run to sell`);
});

test('losers teach the library what to avoid; the writers are told, with what went wrong', async () => {
  await learnAd(1, { started: '2026-09-01', stopped: '2026-09-04' });
  await learnAd(2, { started: '2026-10-01', stopped: '2026-10-06' });
  const offer = await pattern('offer');
  assert.deepEqual([offer!.winners, offer!.losers], [0, 2], 'the same structure from two ads is one pattern with two pieces of evidence');
  assert.ok(offer!.strength < 0.3);
  assert.ok(offer!.why_it_fails, 'the weak spots from the losing ads are kept');

  const found = await ok(p, as('strategist'), 'search_patterns', { business_type: 'fashion_retail', stage: 'offer' });
  assert.ok(!found.patterns.some((x: any) => x.id === offer!.id), 'not offered as a pattern to follow');
  assert.equal(found.avoid[0].id, offer!.id);
  assert.equal(found.avoid[0].seen_in_ads_stopped_early, 2);

  // The offer writer (demo is a fashion business) gets it as a pattern not to build on.
  const fake = fakeProvider();
  const { campaign_id } = await ok(p, as('owner_ui'), 'start_campaign', { goal: 'Memory test' });
  await STAGES.offers({ platform: p, gateway: createGateway(p.db, [fake]), clientId: 'demo', campaignId: campaign_id });
  const offersPrompt = fake.calls.find((c) => c.task === 'offers')!.user;
  assert.match(offersPrompt, /PATTERNS THAT DID NOT LAST[\s\S]*Risk removed at checkout/);
  assert.match(fake.calls.find((c) => c.task === 'offers')!.system, /never build on one listed as did-not-last/);
});

test('winners raise a pattern; a changed outcome is relearned', async () => {
  const w1 = await learnAd(3, { started: '2026-08-01', seen: '2026-10-01' });
  await learnAd(4, { started: '2026-08-15', seen: '2026-11-01' });
  await learnAd(5, { started: '2026-07-01', seen: '2026-09-20' });
  let offer = await pattern('offer');
  assert.deepEqual([offer!.winners, offer!.losers], [3, 2]);
  const found = await ok(p, as('copywriter'), 'search_patterns', { business_type: 'fashion_retail', stage: 'offer' });
  assert.ok(found.patterns.some((x: any) => x.id === offer!.id && x.proven_in_long_running_ads === 3), 'more winners than losers: back on the list to follow');
  assert.equal(found.avoid.length, 0);

  // An ad that was stopped early turns out to be running again for months: it now counts as a winner.
  const loserId = (await db.one("SELECT id FROM library_ads WHERE external_id = 'mem1'"))!.id;
  await db.run("UPDATE library_ads SET started_on = '2026-06-01', stopped_on = NULL WHERE id = ?", [loserId]);
  await markStillRunning(db, loserId, true);
  offer = await pattern('offer');
  assert.deepEqual([offer!.winners, offer!.losers], [4, 1]);

  // And a winner that stops is still a winner: it ran long enough to prove itself.
  await markStillRunning(db, w1, false);
  assert.equal((await db.one('SELECT outcome FROM library_ads WHERE id = ?', [w1]))!.outcome, 'winner');
});

test('the Critic judges hooks against proven patterns and real removal reasons', async () => {
  await db.run(`INSERT INTO library_stats (source, name, data) VALUES ('google_bq', 'removal_reasons', ?::jsonb)
                ON CONFLICT (source, name) DO UPDATE SET data = excluded.data`, [[{ category: 'Misrepresentation', reason: 'Unreliable claims', ads: 900 }]]);
  const lessons = await ok(p, as('critic'), 'get_policy_lessons', {});
  assert.equal(lessons.removal_reasons[0].reason, 'Unreliable claims');

  const fake = fakeProvider();
  const g = createGateway(p.db, [fake]);
  const { campaign_id } = await ok(p, as('owner_ui'), 'start_campaign', { goal: 'Critic memory test' });
  const ctx = { platform: p, gateway: g, clientId: 'demo', campaignId: campaign_id };
  await STAGES.offers(ctx);
  let c = await ok(p, as('owner_ui'), 'get_campaign', { campaign_id });
  await ok(p, as('owner_ui'), 'approve_offer', { campaign_id, offer_id: c.offers[0].id });
  await STAGES.angles(ctx);
  c = await ok(p, as('owner_ui'), 'get_campaign', { campaign_id });
  await ok(p, as('owner_ui'), 'approve_angles', { campaign_id, angle_ids: c.angles.slice(0, 3).map((a: any) => a.id) });
  await STAGES.hooks(ctx);
  const critic = fake.calls.find((x) => x.task === 'critic')!;
  assert.match(critic.user, /HOOK PATTERNS PROVEN IN REAL ADS/);
  assert.match(critic.user, /WHY REAL ADS GET REMOVED[\s\S]*Unreliable claims/);
  assert.match(fake.calls.find((x) => x.task === 'hooks')!.user, /WHY REAL ADS GET REMOVED/);
});
