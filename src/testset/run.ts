/**
 * Runs the fourteen test businesses through a pipeline stage and checks the output automatically (build step 5).
 *
 *   npm run testset -- offers            # every business, up to and including the offers stage
 *   npm run testset -- hooks --only ts_jollof,ts_shea
 *   npm run testset -- copy --fake       # with the stand-in model: checks the wiring, costs nothing
 *   npm run testset -- hooks --model claude-opus-5-5          # every task on one model, no escalation
 *   npm run testset -- copy --compare qwen/qwen4-max,claude-opus-5-5
 *       # each business on each model in turn; writes a side-by-side report to data/testset/ to read and judge
 *
 * Stages run in order (offers → angles → hooks → copy); to reach a later stage the runner approves the
 * first offer, the first three angles and the two best hooks, as an owner would. Everything runs in a
 * separate "testset" schema, so it never touches real clients. Without --fake this calls real models and costs
 * money: the report ends with the total. Without --model or --compare it uses the production routing,
 * escalation included, and reports how often a task escalated.
 */
import { billing } from '../core/services.ts';
import { migrateAll } from '../core/services.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createGateway, describeRouting, routingProblems, TASKS, type RoutingOptions, type Task } from '../core/ai/gateway.ts';
import { providersFromEnv } from '../core/ai/providers.ts';
import { defaultDatabaseUrl, migrate, openDb } from '../core/db.ts';
import { runTool, type Platform } from '../core/gate.ts';
import { openPlatform } from '../core/platform.ts';
import { seed } from '../core/seed.ts';
import { similarity } from '../core/similarity.ts';
import { STAGES, type StageName } from '../core/pipeline/stages.ts';
import { MAX_HOOK_WORDS } from '../core/tools/campaign.ts';
import { adPlatformsFor } from '../core/interview.ts';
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
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const fake = args.includes('--fake');
const only = flag('--only')?.split(',') ?? null;
const single = flag('--model');
const compare = flag('--compare')?.split(',').filter(Boolean);

/** One run per routing: production routing, a single model everywhere, or each model in a comparison. */
interface Run { label: string; suffix: string; routing: RoutingOptions }
const everywhere = (model: string): RoutingOptions => ({ models: Object.fromEntries(TASKS.map((t) => [t, model])) as Record<Task, string>, escalationModels: null });
const runs: Run[] = compare?.length
  ? compare.map((m, i) => ({ label: m, suffix: compare.length > 1 ? `__m${i}` : '', routing: everywhere(m) }))
  : single ? [{ label: single, suffix: '', routing: everywhere(single) }]
  : [{ label: 'production routing', suffix: '', routing: {} }];
const providers = providersFromEnv({ fake });
for (const run of runs) {
  const problems = routingProblems(providers, run.routing);
  if (problems.length) {
    console.error(`Cannot run "${run.label}":\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
}

// A schema of its own, so test runs never mix with real clients.
const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
await admin.connect();
await admin.query('CREATE SCHEMA IF NOT EXISTS testset');
await admin.end();
const db = openDb(defaultDatabaseUrl(), 'testset');
await migrateAll(db);
const platform = openPlatform(db);
await seed(platform, 'demo'); // starter patterns and swipe file
// Every run starts from no test businesses, so hooks left from earlier runs never count as "another business's".
// (AI request records have no link to businesses and are kept, so past costs stay visible.)
await db.run("DELETE FROM businesses WHERE id LIKE 'ts!_%' ESCAPE '!'");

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
    lead_form: plan.includes('form') && plan.includes('lead'),
    facebook_messenger: plan.includes('messenger'), tiktok: plan.includes('tiktok'),
  };
  // Several places to buy: the plan must fit the main (first) one.
  const main = String(answers.converts_where ?? '').split(',')[0];
  return [
    ['every starred hook on every chosen platform', starred.every((h: any) => adPlatformsFor(answers.ad_platforms).every((p) => ads.some((a: any) => a.hook_id === h.id && a.platform === p)))],
    ['TikTok captions have no links, @ or #', ads.filter((a: any) => a.platform === 'tiktok').every((a: any) => a.tiktok && !/https?:\/\/|www\.|[@#]/.test(a.primary_text))],
    ['YouTube ads have 3+ headlines within 40 characters', ads.filter((a: any) => a.platform === 'youtube').every((a: any) => a.youtube?.headlines.length >= 3 && a.youtube.headlines.every((x: string) => x.length <= 40))],
    ['scripts have timings', ads.every((a: any) => a.video_script.length >= 2 && a.video_script.every((l: any) => /\d/.test(l.time)))],
    ['shot lists have at least 4 shots', ads.every((a: any) => a.shot_list.length >= 4)],
    ['no policy flags', ads.every((a: any) => !a.policy_flags?.length), String(ads.filter((a: any) => a.policy_flags?.length).length)],
    [`tracking plan fits ${main}`, fit[main] ?? false],
    ['website plans tag links; others do not need to', main !== 'website' || Boolean(tp.link_tags)],
  ];
}

interface Result { run: string; business: string; clientId: string; stage: StageName; checks: Check[]; error?: string }
const results: Result[] = [];
const started = new Date();
const report: string[] = [];
const outputs = new Map<string, Map<string, any>>(); // business -> run label -> final campaign

for (const run of runs) {
  const gateway = createGateway(db, providers, run.routing);
  console.log(`\n=== ${run.label}${fake ? ' (stand-in model)' : ''}\n${describeRouting(providers, run.routing)}\n`);
  for (const b of TEST_BUSINESSES.filter((x) => !only || only.includes(x.id))) {
    const label = b.answers.business_name;
    const clientId = b.id + run.suffix;
    try {
      // Fresh business each run, with a paid-up internal plan. Its copy from another model's run in a comparison
      // goes too: otherwise its hooks count as "another business's" and get this run's similar hooks refused.
      // Its outputs are already captured for the report; AI costs are kept.
      await db.run("DELETE FROM businesses WHERE id = ? OR id LIKE ? ESCAPE '!'", [b.id, `${b.id.replace(/[!_%]/g, '!$&')}!_!_m%`]);
      await db.run('INSERT INTO businesses (id, name) VALUES (?,?)', [clientId, label]);
      // A paid-up plan (billing keeps it), so the app's agents are allowed to work for this business.
      await billing().grantPlan(clientId, 'growth');
      for (const [q, a] of Object.entries(b.answers)) await db.run('INSERT INTO interview_answers (client_id, question, answer) VALUES (?,?,?)', [clientId, q, a]);
      const { campaign_id } = await owner(platform, clientId, 'start_campaign', { goal: 'More sales this month' });
      const ctx = { platform, gateway, clientId, campaignId: campaign_id };
      for (const stage of ORDER.slice(0, ORDER.indexOf(target) + 1)) {
        process.stdout.write(`${label}: ${stage}… `);
        await STAGES[stage](ctx);
        const c = await owner(platform, clientId, 'get_campaign', { campaign_id });
        const checks = check(stage, c, b.answers);
        results.push({ run: run.label, business: label, clientId, stage, checks });
        console.log(checks.every((x) => x[1]) ? 'pass' : 'FAIL');
        if (stage === 'offers') await owner(platform, clientId, 'approve_offer', { campaign_id, offer_id: c.offers[0].id });
        if (stage === 'angles') await owner(platform, clientId, 'approve_angles', { campaign_id, angle_ids: c.angles.slice(0, 3).map((a: any) => a.id) });
        if (stage === 'hooks') for (const id of c.best_hook_ids.slice(0, 2)) await owner(platform, clientId, 'record_selection', { campaign_id, hook_id: id });
      }
      const final = await owner(platform, clientId, 'get_campaign', { campaign_id });
      if (!outputs.has(label)) outputs.set(label, new Map());
      outputs.get(label)!.set(run.label, final);
    } catch (err) {
      console.log('ERROR');
      results.push({ run: run.label, business: label, clientId, stage: target, checks: [], error: err instanceof Error ? err.message : String(err) });
    }
  }
}

// ---- Summary -----------------------------------------------------------------
const since = started.toISOString();
const costOf = async (clientIds: string[]) => db.one<{ usd: number; requests: number; escalated: number; failed: number }>(
  `SELECT COALESCE(SUM(cost_usd_micro), 0)::bigint AS usd, COUNT(*)::int AS requests,
          COUNT(*) FILTER (WHERE escalated)::int AS escalated, COUNT(*) FILTER (WHERE status <> 'ok')::int AS failed
     FROM ai_requests WHERE created_at >= ? AND client_id IN (SELECT jsonb_array_elements_text(?::jsonb)) AND COALESCE(provider, '') <> 'fake'`, [since, clientIds]);

console.log('\n' + '='.repeat(72));
for (const r of results) {
  const failed = r.checks.filter((c) => !c[1]);
  const who = runs.length > 1 ? `[${r.run}] ${r.business}` : r.business;
  if (r.error) console.log(`✖ ${who} — ${r.stage}: ${r.error}`);
  else if (failed.length) console.log(`✖ ${who} — ${r.stage}: ${failed.map(([n, , d]) => `${n}${d ? ` (${d})` : ''}`).join('; ')}`);
  else console.log(`✔ ${who} — ${r.stage}`);
}

report.push(`# Test set — ${target} stage — ${started.toISOString().slice(0, 16).replace('T', ' ')} UTC`, '',
  fake ? '_Stand-in model: checks the wiring only; its text is meant to fail the quality checks._\n' : '',
  '| Run | Stage runs passed | Businesses finished | AI requests | Escalated | Failed requests | Cost | Cost per finished business |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const run of runs) {
  const mine = results.filter((r) => r.run === run.label);
  const passed = mine.filter((r) => !r.error && r.checks.every((c) => c[1])).length;
  const ids = [...new Set(mine.map((r) => r.clientId))];
  const finished = new Set(mine.filter((r) => !r.error && r.stage === target).map((r) => r.clientId)).size;
  const c = (await costOf(ids))!;
  const line = `| ${run.label} | ${passed} of ${mine.length} | ${finished} of ${ids.length} | ${c.requests} | ${c.escalated} | ${c.failed} | $${(c.usd / 1e6).toFixed(2)} | ${finished ? `$${(c.usd / 1e6 / finished).toFixed(3)}` : '—'} |`;
  report.push(line);
  console.log(`\n${run.label}: ${passed} of ${mine.length} stage runs passed · ${c.requests} AI requests, ${c.escalated} escalated · cost $${(c.usd / 1e6).toFixed(2)}${fake ? ' (stand-in: no real cost)' : ''}`);
}

// What each run actually wrote, side by side per business, for a person to read and judge.
const ngn = (n: number | undefined) => (typeof n === 'number' ? `${n < 0 ? '−' : ''}₦${Math.abs(n).toLocaleString()}` : '—');
const quote = (s: unknown) => String(s ?? '').replace(/\n+/g, ' ').replace(/\|/g, '\\|');
for (const [business, byRun] of outputs) {
  report.push('', `## ${business}`);
  for (const [runLabel, c] of byRun) {
    report.push('', `### ${runLabel}`);
    if (c.offers?.length) report.push('', '**Offers**', ...c.offers.map((o: any) => `- **${quote(o.title)}** — ${ngn(o.price_ngn)} · ${quote(o.what_customer_gets)} _(keeps ${ngn(o.numbers?.margin_ngn)} a sale)_`));
    if (c.angles?.length) report.push('', '**Angles**', ...c.angles.map((a: any) => `- **${quote(a.title)}** — ${quote(a.description)} _For: ${quote(a.who_it_is_for)}. Puts off: ${quote(a.who_it_repels)}._`));
    const best = (c.best_hook_ids ?? []).map((id: string) => c.hooks.find((h: any) => h.id === id)).filter(Boolean);
    if (best.length) report.push('', '**Best hooks** (critic score · style)', ...best.map((h: any) => `- ${h.critic_score ?? '—'} · ${h.language_style} — “${quote(h.text)}”`));
    const ads = c.copy_and_briefs?.ads ?? [];
    const ad = ads.find((a: any) => a.platform === 'instagram') ?? ads[0];
    if (ad) report.push('', `**Sample ad (${ad.platform})**`, `- Primary text: ${quote(ad.primary_text)}`, `- Headline: ${quote(ad.headline)} · Button: ${quote(ad.call_to_action)}`,
      `- Script: ${ad.video_script.map((l: any) => `[${l.time}] ${quote(l.spoken)}`).join(' ')}`);
    if (c.tracking_plan) report.push('', `**Tracking:** ${quote(c.tracking_plan.conversion)} · ${quote(c.tracking_plan.objective)}`);
  }
}
const failures = results.filter((r) => r.error || r.checks.some((c) => !c[1]));
if (failures.length) {
  report.push('', '## Failed checks');
  for (const r of failures) report.push(`- [${r.run}] ${r.business} — ${r.stage}: ${r.error ?? r.checks.filter((c) => !c[1]).map(([n, , d]) => `${n}${d ? ` (${d})` : ''}`).join('; ')}`);
}
mkdirSync('data/testset', { recursive: true });
const file = `data/testset/${started.toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${target}${compare ? '-compare' : ''}.md`;
writeFileSync(file, report.join('\n') + '\n');
console.log(`\nReport with every output side by side: ${file}`);

const passedAll = results.every((r) => !r.error && r.checks.every((c) => c[1]));
await db.close();
process.exit(passedAll ? 0 : 1);
