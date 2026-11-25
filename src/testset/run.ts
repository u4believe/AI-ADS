/**
 * Runs the ten test businesses through a pipeline stage and checks the output automatically (build step 5).
 *
 *   npm run testset -- offers            # every business, up to and including the offers stage
 *   npm run testset -- hooks --only ts_jollof,ts_shea
 *   npm run testset -- copy --fake       # with the stand-in model: checks the wiring, costs nothing
 *
 * Stages run in order (offers → angles → hooks → copy); to reach a later stage the runner approves the
 * first offer, the first three angles and the two best hooks, as an owner would. Everything runs in a
 * separate "testset" schema, so it never touches real clients. Without --fake this calls Claude and costs money:
 * the report ends with the total.
 */
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { anthropicProvider } from '../core/ai/anthropic.ts';
import { fakeProvider } from '../core/ai/fake.ts';
import { createGateway } from '../core/ai/gateway.ts';
import { defaultDatabaseUrl, migrate, openDb } from '../core/db.ts';
import { runTool, type Platform } from '../core/gate.ts';
import { openPlatform } from '../core/platform.ts';
import { seed } from '../core/seed.ts';
import { similarity } from '../core/similarity.ts';
import { STAGES, type StageName } from '../core/pipeline/stages.ts';
import { MAX_HOOK_WORDS, PLATFORMS } from '../core/tools/campaign.ts';
import { TOOLS } from '../core/tools/index.ts';
import { TEST_BUSINESSES } from './businesses.ts';

process.chdir(join(import.meta.dirname, '../..'));

const ORDER: StageName[] = ['offers', 'angles', 'hooks', 'copy'];
const args = process.argv.slice(2);
const target = (args.find((a) => !a.startsWith('--')) ?? 'offers') as StageName;
if (!ORDER.includes(target)) {
  console.error(`Stage must be one of: ${ORDER.join(', ')}`);
  process.exit(1);
}
const fake = args.includes('--fake');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;

// A schema of its own, so test runs never mix with real clients.
const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
await admin.connect();
await admin.query('CREATE SCHEMA IF NOT EXISTS testset');
await admin.end();
const db = openDb(defaultDatabaseUrl(), 'testset');
await migrate(db);
const platform = openPlatform(db);
await seed(platform, 'demo'); // starter patterns and swipe file
const gateway = createGateway(db, [fake ? fakeProvider() : anthropicProvider()]);

const owner = async (p: Platform, clientId: string, tool: string, input: Record<string, unknown>) => {
  const out = await runTool(p, TOOLS, { clientId, role: 'owner_ui' }, tool, { ...input, ...(TOOLS.get(tool)?.changes ? { request_id: randomUUID() } : {}) });
  if (!out.ok) throw new Error(`${tool}: ${out.message}`);
  return out.result as any;
};

type Check = [name: string, pass: boolean, detail?: string];

function check(stage: StageName, c: any, answers: Record<string, string>): Check[] {
  const words = (t: string) => t.trim().split(/\s+/).length;
  if (stage === 'offers') {
    const titles = new Set(c.offers.map((o: any) => o.title.toLowerCase()));
    const maxSim = Math.max(...c.offers.flatMap((a: any, i: number) => c.offers.slice(i + 1).map((b: any) => similarity(a.what_customer_gets, b.what_customer_gets))));
    const margin = Number(answers.price_ngn) - Number(answers.cost_ngn);
    return [
      ['three offers', c.offers.length === 3],
      ['titles differ', titles.size === 3],
      ['offers clearly different (text similarity < 0.5)', maxSim < 0.5, maxSim.toFixed(2)],
      ['numbers computed: margin = price − cost − extra', c.offers.every((o: any) => o.numbers.margin_ngn === o.price_ngn - Number(answers.cost_ngn) - o.extra_cost_ngn)],
      ['every offer keeps a profit', c.offers.every((o: any) => o.numbers.margin_ngn > 0), c.offers.map((o: any) => o.numbers.margin_ngn).join(', ')],
      ['no offer gives away more than half the margin', c.offers.every((o: any) => o.extra_cost_ngn <= margin / 2)],
    ];
  }
  if (stage === 'angles') {
    const maxSim = Math.max(...c.angles.flatMap((a: any, i: number) => c.angles.slice(i + 1).map((b: any) => similarity(a.description, b.description))));
    return [
      ['five angles', c.angles.length === 5],
      ['five different ideas (similarity < 0.5)', maxSim < 0.5, maxSim.toFixed(2)],
      ['each says who it repels', c.angles.every((a: any) => a.who_it_repels?.length > 5)],
      ['each answers an objection', c.angles.every((a: any) => a.objection_answered?.length > 5)],
    ];
  }
  if (stage === 'hooks') {
    const best = c.best_hook_ids.map((id: string) => c.hooks.find((h: any) => h.id === id));
    const maxSim = Math.max(0, ...best.flatMap((a: any, i: number) => best.slice(i + 1).map((b: any) => similarity(a.text, b.text))));
    const styles = new Set(best.map((h: any) => h.language_style));
    return [
      ['best ten shown', best.length === 10, String(best.length)],
      [`each under 12 words`, best.every((h: any) => words(h.text) <= MAX_HOOK_WORDS)],
      ['none repeats another (similarity < 0.6)', maxSim < 0.6, maxSim.toFixed(2)],
      ['each fits an approved angle', best.every((h: any) => c.angles.some((a: any) => a.id === h.angle_id && a.approved))],
      ['includes Pidgin or mixed', styles.has('pidgin') || styles.has('mixed'), [...styles].join('/')],
      ['bottom half was discarded and replaced', c.hooks.filter((h: any) => h.discarded).length >= 10],
    ];
  }
  const ads = c.copy_and_briefs.ads;
  const tp = c.tracking_plan;
  const starred = c.hooks.filter((h: any) => h.selected);
  const plan = JSON.stringify(tp).toLowerCase();
  const fit: Record<string, boolean> = {
    whatsapp: plan.includes('whatsapp'), instagram_dm: plan.includes('instagram') || plan.includes('dm'),
    website: plan.includes('utm') || plan.includes('pixel'), phone_call: plan.includes('code') || plan.includes('call'), walk_in: plan.includes('code'),
  };
  return [
    ['every starred hook on every platform', starred.every((h: any) => PLATFORMS.every((p) => ads.some((a: any) => a.hook_id === h.id && a.platform === p)))],
    ['scripts have timings', ads.every((a: any) => a.video_script.length >= 2 && a.video_script.every((l: any) => /\d/.test(l.time)))],
    ['shot lists have at least 4 shots', ads.every((a: any) => a.shot_list.length >= 4)],
    ['no policy flags', ads.every((a: any) => !a.policy_flags?.length), String(ads.filter((a: any) => a.policy_flags?.length).length)],
    [`tracking plan fits ${answers.converts_where}`, fit[answers.converts_where] ?? false],
    ['website plans tag links; others do not need to', answers.converts_where !== 'website' || Boolean(tp.link_tags)],
  ];
}

const results: { business: string; stage: StageName; checks: Check[]; error?: string }[] = [];
for (const b of TEST_BUSINESSES.filter((x) => !only || only.includes(x.id))) {
  const label = b.answers.business_name;
  try {
    // Fresh business each run, with a paid-up internal plan.
    await db.run('DELETE FROM businesses WHERE id = ?', [b.id]);
    await db.run('INSERT INTO businesses (id, name) VALUES (?,?)', [b.id, label]);
    await db.run("INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end) VALUES (?, 'growth', 'active', now(), now() + interval '30 days')", [b.id]);
    for (const [q, a] of Object.entries(b.answers)) await db.run('INSERT INTO interview_answers (client_id, question, answer) VALUES (?,?,?)', [b.id, q, a]);
    const { campaign_id } = await owner(platform, b.id, 'start_campaign', { goal: 'More sales this month' });
    const ctx = { platform, gateway, clientId: b.id, campaignId: campaign_id };
    for (const stage of ORDER.slice(0, ORDER.indexOf(target) + 1)) {
      process.stdout.write(`${label}: ${stage}… `);
      await STAGES[stage](ctx);
      const c = await owner(platform, b.id, 'get_campaign', { campaign_id });
      const checks = check(stage, c, b.answers);
      results.push({ business: label, stage, checks });
      console.log(checks.every((x) => x[1]) ? 'pass' : 'FAIL');
      if (stage === 'offers') await owner(platform, b.id, 'approve_offer', { campaign_id, offer_id: c.offers[0].id });
      if (stage === 'angles') await owner(platform, b.id, 'approve_angles', { campaign_id, angle_ids: c.angles.slice(0, 3).map((a: any) => a.id) });
      if (stage === 'hooks') for (const id of c.best_hook_ids.slice(0, 2)) await owner(platform, b.id, 'record_selection', { campaign_id, hook_id: id });
    }
  } catch (err) {
    console.log('ERROR');
    results.push({ business: label, stage: target, checks: [], error: err instanceof Error ? err.message : String(err) });
  }
}

console.log('\n' + '='.repeat(72));
for (const r of results) {
  const failed = r.checks.filter((c) => !c[1]);
  if (r.error) console.log(`✖ ${r.business} — ${r.stage}: ${r.error}`);
  else if (failed.length) console.log(`✖ ${r.business} — ${r.stage}: ${failed.map(([n, , d]) => `${n}${d ? ` (${d})` : ''}`).join('; ')}`);
  else console.log(`✔ ${r.business} — ${r.stage}`);
}
const passed = results.filter((r) => !r.error && r.checks.every((c) => c[1])).length;
const cost = await db.one<{ usd: number }>("SELECT COALESCE(SUM(cost_usd_micro), 0)::bigint AS usd FROM ai_requests WHERE created_at > now() - interval '6 hours' AND client_id LIKE 'ts\\_%' AND provider <> 'fake'");
console.log(`\n${passed} of ${results.length} stage runs passed${fake ? ' (stand-in model: checks the wiring only; its text is meant to fail the quality checks)' : `. Claude cost of test-set runs in the last 6 hours: $${(cost!.usd / 1e6).toFixed(2)}`}`);
await db.close();
process.exit(passed === results.length ? 0 : 1);
