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
