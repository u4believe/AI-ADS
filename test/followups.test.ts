/** AI follow-up questions after the interview: generated per business, answered or skipped, read by every stage. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway, type Provider } from '../src/core/ai/gateway.ts';
import { answerFollowup, currentFollowups, followupState, generateFollowups, MAX_ROUNDS, requestFollowups, skipRemaining } from '../src/core/followups.ts';
import { runNextJob } from '../src/core/pipeline/jobs.ts';
import { as, fakeProvider, ok, setup } from './helpers.ts';

const p = await setup();
const gateway = createGateway(p.db, [fakeProvider()]);

test('after the interview: questions for this business are prepared by the worker, answered, and join the profile', async () => {
  assert.deepEqual(await followupState(p.db, 'demo'), { status: 'none' });
  assert.equal(await requestFollowups(p.db, 'demo'), true);
  assert.equal(await requestFollowups(p.db, 'demo'), true, 'asking again while one is waiting adds nothing');
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM jobs WHERE client_id = 'demo' AND stage = 'interview_followup'"))!.n, 1);
  assert.equal((await followupState(p.db, 'demo')).status, 'preparing');

  assert.equal(await runNextJob(p, gateway), true, 'the worker runs it like any job');
  const state = await followupState(p.db, 'demo');
  assert.equal(state.status, 'ask');
  const list = await currentFollowups(p.db, 'demo');
  assert.equal(list.length, 2);
  // The AI call is on Craft's own account: owners answer these before they have a plan.
  assert.equal((await p.db.one<{ client_id: string }>("SELECT client_id FROM ai_requests WHERE task = 'interview_followup' ORDER BY id DESC LIMIT 1"))!.client_id, 'craft_internal');

  await answerFollowup(p.db, 'demo', list[0].id, 'Ready-made bags first; custom orders take 2 weeks.');
  await assert.rejects(answerFollowup(p.db, 'rival', list[1].id, 'not mine'), /No such question/, 'another business cannot answer these');
  await answerFollowup(p.db, 'demo', list[1].id, null);
  assert.deepEqual(await followupState(p.db, 'demo'), { status: 'finished' });

  // Every stage reads the profile: the answered follow-up is in it, in its own words; the skipped one is not.
  const { profile } = await ok(p, as('strategist'), 'get_business_profile');
  assert.match(profile.follow_ups, /^Q: Which do you want to advertise first.*\nA: Ready-made bags first/s);
  assert.doesNotMatch(profile.follow_ups, /guarantee/);
});

test('skipping, a limit of rounds, and never a question asking for secrets', async () => {
  await requestFollowups(p.db, 'demo');
  await skipRemaining(p.db, 'demo');
  assert.notEqual((await followupState(p.db, 'demo')).status, 'preparing', 'skipping drops a request still waiting');

  // Rounds are capped, so the onboarding questions cannot become a free AI tap.
  for (let i = 0; i < MAX_ROUNDS + 2; i++) await requestFollowups(p.db, 'demo').then(() => p.db.run("UPDATE jobs SET status = 'done' WHERE client_id = 'demo' AND stage = 'interview_followup'"));
  assert.equal(await requestFollowups(p.db, 'demo'), false);
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM jobs WHERE client_id = 'demo' AND stage = 'interview_followup'"))!.n, MAX_ROUNDS);

  // Whatever the model writes, a question asking for a PIN, BVN or card details is dropped.
  const sneaky: Provider = { name: 'sneaky', serves: () => true, async complete(req) {
    return { provider: 'sneaky', model: req.model, usage: { input: 10, output: 10, cacheWrite: 0, cacheRead: 0 },
      output: { questions: [{ question: 'What is your BVN so we can verify you?', why: 'x' }, { question: 'Do you offer instalment plans?', why: 'Buyers ask.' }] } };
  } };
  await generateFollowups(p.db, createGateway(p.db, [sneaky], { models: { interview_followup: 'claude-opus-5-5' }, escalationModels: null }), 'demo');
  assert.deepEqual((await currentFollowups(p.db, 'demo')).map((f) => f.question), ['Do you offer instalment plans?']);
});
