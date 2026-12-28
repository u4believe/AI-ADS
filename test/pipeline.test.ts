/** Build steps 7–11 end to end through the job queue, with a fake model. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGateway } from '../src/core/ai/gateway.ts';
import { enqueue, latestJob, runNextJob } from '../src/core/pipeline/jobs.ts';
import { BEST_HOOKS } from '../src/core/tools/campaign.ts';
import { as, fakeProvider, ok, refused, setup } from './helpers.ts';

const p = await setup();
const drain = async (gateway: ReturnType<typeof createGateway>) => { while (await runNextJob(p, gateway)); };

test('a campaign runs from interview to package, stopping at every owner choice', async () => {
  const fake = fakeProvider();
  const gateway = createGateway(p.db, [fake]);
  const { campaign_id } = await ok(p, as('owner_ui'), 'start_campaign', { goal: 'More WhatsApp orders' });
  const get = () => ok(p, as('owner_ui'), 'get_campaign', { campaign_id });

  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'offers' });
  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'offers' });
  assert.equal((await p.db.one('SELECT COUNT(*)::int AS n FROM jobs WHERE campaign_id = ?', [campaign_id]))!.n, 1, 'a double click queues once');
  await drain(gateway);
  let c = await get();
  assert.equal(c.stage, 'offer_approval');
  assert.equal(fake.calls[0].task, 'scope_guard', 'the scope guard runs before the first expensive call');

  // The pipeline stops here. Only the owner moves it on.
  await ok(p, as('owner_ui'), 'approve_offer', { campaign_id, offer_id: c.offers[1].id });
  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'angles' });
  await drain(gateway);
  c = await get();
  assert.equal(c.angles.length, 5);
  await ok(p, as('owner_ui'), 'approve_angles', { campaign_id, angle_ids: c.angles.slice(0, 3).map((a: any) => a.id) });

  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'hooks' });
  await drain(gateway);
  c = await get();
  assert.equal(c.stage, 'selection', (await p.db.one('SELECT error FROM jobs WHERE campaign_id = ? ORDER BY id DESC LIMIT 1', [campaign_id]))?.error ?? '');
  const live = c.hooks.filter((h: any) => !h.discarded);
  assert.equal(c.hooks.length, 45, '30 written, the bottom 15 discarded and replaced');
  assert.equal(live.length, 30);
  assert.equal(c.hooks.filter((h: any) => h.discarded).length, 15);
  assert.equal(c.best_hook_ids.length, BEST_HOOKS);
  assert.ok(live.every((h: any) => h.critic_score !== null));

  for (const id of c.best_hook_ids.slice(0, 2)) await ok(p, as('owner_ui'), 'record_selection', { campaign_id, hook_id: id });
  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'copy' });
  await drain(gateway);
  c = await get();
  assert.equal(c.stage, 'complete');
  assert.equal(c.copy_and_briefs.ads.length, 8, 'two starred hooks × four platforms');

  const tasks = fake.calls.map((x) => x.task);
  assert.deepEqual([...new Set(tasks)], ['scope_guard', 'offers', 'angles', 'hooks', 'critic', 'copy', 'tracking_plan']);
  // Every AI output is saved with the prompt version and model, and costed to this client.
  const logged = await p.db.all("SELECT task, prompt_version, model, cost_usd_micro FROM ai_requests WHERE campaign_id = ? AND status = 'ok'", [campaign_id]);
  assert.equal(logged.length, tasks.length);
  assert.ok(logged.every((r) => r.prompt_version.startsWith(r.task === 'scope_guard' ? 'scope_guard' : r.task) && r.model && r.cost_usd_micro > 0));
  // The agents saved under their own roles, and none of them approved anything.
  const roles = await p.db.all("SELECT DISTINCT caller_role, tool FROM call_log WHERE client_id = 'demo' AND outcome = 'ok' AND tool IN ('save_offers','save_hooks','save_critic_scores','approve_offer')");
  assert.deepEqual(roles.map((r) => `${r.caller_role}:${r.tool}`).sort(), ['copywriter:save_hooks', 'critic:save_critic_scores', 'owner_ui:approve_offer', 'strategist:save_offers']);
});

test('an out-of-scope campaign stops before any expensive call, with a plain message', async () => {
  await ok(p, as('developer'), 'save_interview_answer', { question: 'what_they_sell', answer: 'Write my school assignment on the French revolution' });
  const fake = fakeProvider();
  const { campaign_id } = await ok(p, as('owner_ui'), 'start_campaign');
  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'offers' });
  await drain(createGateway(p.db, [fake]));
  const job = await latestJob(p.db, campaign_id);
  assert.equal(job!.status, 'failed');
  assert.match(job!.owner_message!, /doesn't look like advertising/);
  assert.deepEqual(fake.calls.map((c) => c.task), ['scope_guard']);
  await ok(p, as('developer'), 'save_interview_answer', { question: 'what_they_sell', answer: 'Handmade leather tote bags for working women' });
});

test('an outage is retried later; running out of allowance is told to the owner', async () => {
  const { campaign_id } = await ok(p, as('owner_ui'), 'start_campaign');
  await enqueue(p.db, { clientId: 'demo', campaignId: campaign_id, stage: 'offers' });
  await runNextJob(p, createGateway(p.db, [fakeProvider({ fail: () => Object.assign(new Error('down'), { status: 503 }) })]));
  let job = await latestJob(p.db, campaign_id);
  assert.equal(job!.status, 'queued', 'retried with back-off');

  await p.billingDb.run("UPDATE plans SET ai_cap_usd_micro = 0 WHERE code = 'starter'");
  await p.db.run('UPDATE jobs SET run_after = now() WHERE id = ?', [job!.id]);
  await runNextJob(p, createGateway(p.db, [fakeProvider()]));
  job = await latestJob(p.db, campaign_id);
  assert.equal(job!.status, 'failed');
  assert.match(job!.owner_message!, /AI allowance/, (await p.db.one('SELECT error FROM jobs WHERE id = ?', [job!.id]))?.error);
  assert.match(await refused(p, as('strategist'), 'get_business_profile'), /AI allowance/);
  await p.billingDb.run("UPDATE plans SET ai_cap_usd_micro = 5000000 WHERE code = 'starter'");
});
