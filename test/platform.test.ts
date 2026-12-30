/** The tools as ordinary functions, through the gate, with no AI and no MCP involved. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MODEL_ROLES, NEVER_AGENT, isAllowed, runTool, type Platform } from '../src/core/gate.ts';
import { similarity } from '../src/core/similarity.ts';
import { TOOLS } from '../src/core/tools/index.ts';
import { angles, as, fakeHook, offers, ok, refused, setup } from './helpers.ts';

const p = await setup();
const hook = (angle_id: string, text: string, platform = 'instagram') => ({ text, angle_id, language_style: 'english', hook_type: 'question', platform });
const allPlatforms = (hook_id: string) => ['facebook', 'instagram', 'tiktok', 'youtube'].map((platform) => ({
  hook_id, platform, primary_text: 'Handmade leather that keeps its shape. Message us to order.',
  video_script: [{ time: '0-3s', spoken: 'Hook', on_screen: 'Bag' }], shot_list: ['Close-up of the bag'],
  ...(platform === 'tiktok' ? { tiktok: { display_name: 'Kemi Leather', spark_ads: 'No: no organic account yet.' } } : {}),
  ...(platform === 'youtube' ? { youtube: { format: 'shorts', headlines: ['Totes for work', 'Handmade in Lagos', 'Delivered in 2 days'],
    long_headlines: ['Handmade leather totes', 'Order on WhatsApp', 'Carries a laptop'], descriptions: ['Real leather.', 'Lagos delivery.', 'Message us.'], business_name: 'Kemi Leather' } } : {}),
}));

async function toApprovedAngles(pl: Platform, clientId = 'demo') {
  const { campaign_id } = await ok(pl, as('developer', clientId), 'start_campaign', { goal: 'More WhatsApp orders' });
  const { offer_ids } = await ok(pl, as('strategist', clientId), 'save_offers', { campaign_id, offers: offers() });
  await ok(pl, as('owner_ui', clientId), 'approve_offer', { campaign_id, offer_id: offer_ids[1] });
  const { angle_ids } = await ok(pl, as('strategist', clientId), 'save_angles', { campaign_id, angles: angles() });
  await ok(pl, as('owner_ui', clientId), 'approve_angles', { campaign_id, angle_ids: angle_ids.slice(0, 3) });
  return { campaign_id, angle_ids: angle_ids.slice(0, 3) as string[] };
}

test('business profile, branching interview and margin check', async () => {
  const profile = await ok(p, as('strategist'), 'get_business_profile');
  assert.equal(profile.profile.price_ngn, 35000);
  assert.ok(profile.unanswered.some((q: any) => q.question === 'sizes_and_returns'), 'fashion businesses get the fashion question');
  assert.ok(!profile.unanswered.some((q: any) => q.question === 'delivery_area_and_time'), 'but not the food one');
  const margin = await ok(p, as('strategist'), 'get_margin_check');
  assert.deepEqual([margin.margin_ngn, margin.max_cost_per_customer_ngn, margin.target_cost_per_customer_ngn, margin.warning], [16000, 16000, 8000, null]);

  await ok(p, as('strategist'), 'save_interview_answer', { question: 'cost_ngn', answer: '₦33,500' });
  assert.match((await ok(p, as('strategist'), 'get_margin_check')).warning, /unlikely to pay/);
  await ok(p, as('strategist'), 'save_interview_answer', { question: 'cost_ngn', answer: '19000' });
  assert.match(await refused(p, as('strategist'), 'save_interview_answer', { question: 'price_ngn', answer: 'cheap' }), /number in naira/);
});

test('offers carry numbers computed by the server, and the owner can edit the one they pick', async () => {
  const { campaign_id } = await ok(p, as('developer'), 'start_campaign');
  const { offer_ids } = await ok(p, as('strategist'), 'save_offers', { campaign_id, offers: offers() });
  const c = await ok(p, as('developer'), 'get_campaign', { campaign_id });
  assert.deepEqual(c.offers.map((o: any) => o.numbers.margin_ngn), [16000, 15000, 14000]);
  assert.match(await refused(p, as('strategist'), 'save_offers', { campaign_id, offers: offers().map((o) => ({ ...o, title: 'Same' })) }), /must be different/);

  await ok(p, as('owner_ui'), 'approve_offer', { campaign_id, offer_id: offer_ids[0], edits: { price_ngn: 40000 } });
  const chosen = (await ok(p, as('developer'), 'get_campaign', { campaign_id })).offers.find((o: any) => o.approved);
  assert.deepEqual([chosen.price_ngn, chosen.numbers.margin_ngn, chosen.edited_by_owner], [40000, 21000, true]);
});

test('full pipeline through the tools, stages enforced in order', async () => {
  const dev = as('developer');
  const { campaign_id } = await ok(p, dev, 'start_campaign');
  assert.match(await refused(p, as('strategist'), 'save_angles', { campaign_id, angles: angles() }), /not approved an offer/);
  const { offer_ids } = await ok(p, as('strategist'), 'save_offers', { campaign_id, offers: offers() });
  await ok(p, as('owner_ui'), 'approve_offer', { campaign_id, offer_id: offer_ids[0] });
  const { angle_ids } = await ok(p, as('strategist'), 'save_angles', { campaign_id, angles: angles() });
  assert.match(await refused(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [hook(angle_ids[0], 'Why do most totes sag by month three?')] }), /not approved angles/);
  await ok(p, as('owner_ui'), 'approve_angles', { campaign_id, angle_ids: angle_ids.slice(0, 3) });

  assert.match(await refused(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [hook(angle_ids[4], 'Why do most totes sag by month three?')] }), /not approved angles/);
  assert.match(await refused(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [hook(angle_ids[0], 'This is a hook that is far too long to stop anyone scrolling past it today')] }), /under 12 words/);
  const { hook_ids } = await ok(p, as('copywriter'), 'save_hooks', {
    campaign_id, hooks: [hook(angle_ids[0], 'Why do most totes sag by month three?'), hook(angle_ids[1], 'The office bag that survives Lagos rain')],
  });
  assert.match(await refused(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [hook(angle_ids[0], 'Why do most totes sag by month three??')] }), /repeat another hook/);

  assert.match(await refused(p, as('owner_ui'), 'record_selection', { campaign_id, hook_id: hook_ids[0] }), /not been scored/);
  const score = { cliche: 6, distinctness: 6, language_style: 6, three_second_fit: 6, reason: 'Specific and recognisable.' };
  await ok(p, as('critic'), 'save_critic_scores', { campaign_id, scores: [{ hook_id: hook_ids[0], score: 8, ...score }, { hook_id: hook_ids[1], score: 2, ...score, discard: true }] });
  const c = await ok(p, dev, 'get_campaign', { campaign_id });
  assert.deepEqual(c.best_hook_ids, [hook_ids[0]], 'discarded hooks never reach the best ten');
  assert.match(await refused(p, as('owner_ui'), 'record_selection', { campaign_id, hook_id: hook_ids[1] }), /discarded/);

  assert.match(await refused(p, as('copywriter'), 'save_copy_and_briefs', { campaign_id, ads: allPlatforms(hook_ids[0]) }), /not starred any hooks/);
  await ok(p, as('owner_ui'), 'record_selection', { campaign_id, hook_id: hook_ids[0] });
  assert.match(await refused(p, as('copywriter'), 'save_copy_and_briefs', { campaign_id, ads: allPlatforms(hook_ids[0]).slice(0, 3) }), /Missing: .* on youtube/);
  // Each platform's own rules: a TikTok caption takes no hashtags; a YouTube ad needs its YouTube fields.
  const hashtag = allPlatforms(hook_ids[0]).map((a) => (a.platform === 'tiktok' ? { ...a, primary_text: 'Handmade leather #lagosfashion. Message us.' } : a));
  assert.match(await refused(p, as('copywriter'), 'save_copy_and_briefs', { campaign_id, ads: hashtag }), /TikTok caption cannot hold links, @mentions or hashtags/);
  const noYouTube = allPlatforms(hook_ids[0]).map(({ youtube, ...a }: any) => a);
  assert.match(await refused(p, as('copywriter'), 'save_copy_and_briefs', { campaign_id, ads: noYouTube }), /give the YouTube fields/);
  const flagged = allPlatforms(hook_ids[0]).map((a, i) => (i === 0 ? { ...a, primary_text: 'Guaranteed to last forever. Message us.' } : a));
  const saved = await ok(p, as('copywriter'), 'save_copy_and_briefs', { campaign_id, ads: flagged });
  assert.equal(saved.ads_with_policy_flags, 1, 'the compliance check runs on every ad');
  const plan = { converts_where: 'whatsapp', conversion: 'A WhatsApp conversation started', objective: 'Messaging', steps: ['Use the click-to-WhatsApp ad type'], record_sales: 'Label chats', how_to_read_results: 'Wait 5 days' };
  await ok(p, as('copywriter'), 'save_tracking_plan', { campaign_id, plan });

  const pkg = await ok(p, dev, 'get_campaign_package', { campaign_id });
  assert.equal(pkg.offer.id, offer_ids[0]);
  assert.equal(pkg.copy_and_briefs.ads[0].policy_flags[0].rule_id, 'guaranteed_results');
  const { link } = await ok(p, dev, 'export_package_pdf', { campaign_id });
  assert.equal(readFileSync(fileURLToPath(link)).subarray(0, 5).toString(), '%PDF-');
  assert.ok(existsSync(fileURLToPath(link)));
});

test('agents cannot approve, and each caller only gets its own tools', async () => {
  const { campaign_id } = await ok(p, as('developer'), 'start_campaign');
  const { offer_ids } = await ok(p, as('strategist'), 'save_offers', { campaign_id, offers: offers() });
  for (const role of MODEL_ROLES) {
    for (const t of NEVER_AGENT) assert.equal(isAllowed(role, t), false, `${role} must not have ${t}`);
    assert.match(await refused(p, as(role), 'approve_offer', { campaign_id, offer_id: offer_ids[0] }), /not available to this caller/);
  }
  assert.equal((await ok(p, as('developer'), 'get_campaign', { campaign_id })).stage, 'offer_approval');
  assert.match(await refused(p, as('critic'), 'save_hooks', { campaign_id, hooks: [] }), /not available/);
  assert.match(await refused(p, as('owner_ui'), 'add_pattern', {}), /not available/);
  const row = await p.db.one("SELECT outcome FROM call_log WHERE tool = 'approve_offer' AND caller_role = 'strategist'");
  assert.equal(row!.outcome, 'refused');
});

test('agents only work for a business with an active plan', async () => {
  assert.match(await refused(p, as('strategist', 'rival'), 'get_business_profile'), /no active plan/);
  // You, testing as developer, are exempt.
  await ok(p, as('developer', 'rival'), 'get_business_profile');
});

test('one client can never reach another\'s data', async () => {
  const { campaign_id } = await toApprovedAngles(p);
  for (const t of ['get_campaign', 'get_campaign_package']) assert.match(await refused(p, as('developer', 'rival'), t, { campaign_id }), /No campaign/);
  assert.match(await refused(p, as('owner_ui', 'rival'), 'approve_offer', { campaign_id, offer_id: 'x' }), /No campaign/);
  assert.match(await refused(p, as('developer', 'rival'), 'get_business_profile', { client_id: 'demo' }), /Invalid input/);
  assert.match(await refused(p, as('developer', 'nobody'), 'get_business_profile'), /not linked to a business/);
});

test('repeated calls do not repeat effects', async () => {
  const request_id = randomUUID();
  const before = (await p.db.one("SELECT COUNT(*)::int AS n FROM campaigns WHERE client_id = 'demo'"))!.n;
  const first = await ok(p, as('developer'), 'start_campaign', { request_id, goal: 'A' });
  const again = await runTool(p, TOOLS, as('developer'), 'start_campaign', { request_id, goal: 'A' });
  assert.ok(again.ok && again.replayed);
  assert.deepEqual(again.result, first);
  assert.equal((await p.db.one("SELECT COUNT(*)::int AS n FROM campaigns WHERE client_id = 'demo'"))!.n, before + 1);
  assert.match(await refused(p, as('developer'), 'start_campaign', { request_id, goal: 'B' }), /different action/);
});

test('no copied ads: near-copies are rejected on save, without leaking the source text', async () => {
  const { campaign_id, angle_ids } = await toApprovedAngles(p);
  const swipe = (await p.learningDb.one('SELECT text FROM swipe_ads'))!.text as string;
  const copied = swipe.replace('two years', '2 years').split(' ').slice(0, 11).join(' ');
  const msg = await refused(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [hook(angle_ids[0], fakeHook(1)), hook(angle_ids[0], copied)] });
  assert.match(msg, /near-copies/);
  assert.match(msg, /#2/);

  await ok(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [hook(angle_ids[0], 'Your laptop deserves better than a nylon sack')] });
  const check = await ok(p, as('developer', 'rival'), 'check_similarity', { text: 'Your laptop deserves better than a nylon sack.' });
  assert.deepEqual([check.verdict, check.closest_source], ['near_copy', 'other_client_hook']);
  assert.ok(!JSON.stringify(check).includes('nylon'));
  assert.ok(similarity('Why do most totes sag by month three?', 'The office bag that survives Lagos rain') < 0.5);
});

test('patterns: search, saturation and admin-only add', async () => {
  const found = await ok(p, as('copywriter'), 'search_patterns', { business_type: 'fashion_retail', stage: 'hook' });
  assert.ok(found.patterns.length >= 2 && found.patterns[0].strength >= found.patterns[1].strength);
  const pidgin = await ok(p, as('copywriter'), 'search_patterns', { business_type: 'fashion_retail', stage: 'hook', language_style: 'pidgin' });
  assert.ok(pidgin.patterns.every((x: any) => x.language_style === 'pidgin'));
  const pattern_id = found.patterns[0].id;
  assert.ok((await ok(p, as('copywriter'), 'get_pattern', { pattern_id })).template);
  const { campaign_id, angle_ids } = await toApprovedAngles(p);
  await ok(p, as('copywriter'), 'save_hooks', { campaign_id, hooks: [{ ...hook(angle_ids[0], 'Why does every cheap tote peel after rainy season?'), pattern_id }] });
  const sat = await ok(p, as('critic'), 'get_saturation', { pattern_id, business_type: 'fashion_retail' });
  assert.ok(sat.hooks_using_pattern >= 1 && sat.businesses_using_pattern === 1 && sat.saturation === 'low');
});

test('policy check flags likely rejections with a reason', async () => {
  const { results } = await ok(p, as('compliance'), 'check_ad_policy', {
    texts: ['Guaranteed to clear your skin in 7 days', 'Are you broke and tired of it?', 'Make ₦500k weekly from home', 'Handmade leather totes, delivered in Lagos in 2 days'],
  });
  assert.deepEqual(results.map((r: any) => r.verdict), ['likely_rejected', 'likely_rejected', 'likely_rejected', 'no_known_issue']);
});

test('usage is capped per hour, and the logs cannot be edited', async () => {
  const capped = { ...p, callsPerHour: (await p.db.one("SELECT COUNT(*)::int AS n FROM call_log WHERE client_id = 'rival' AND at > now() - interval '1 hour'"))!.n + 2 };
  await ok(capped, as('developer', 'rival'), 'get_plan_and_usage');
  await ok(capped, as('developer', 'rival'), 'get_plan_and_usage');
  assert.match(await refused(capped, as('developer', 'rival'), 'get_plan_and_usage'), /Hourly limit reached/);
  await assert.rejects(p.db.run("UPDATE call_log SET outcome = 'ok'"), /append-only/);
  await assert.rejects(p.db.run('DELETE FROM call_log'), /append-only/);
});

test('account tools', async () => {
  assert.match(await refused(p, as('owner_ui'), 'save_ad_account_id', { ad_account_id: 'my account' }), /does not look like/);
  await p.db.run("INSERT INTO ad_account_setup (client_id, setup_path) VALUES ('demo', 'existing_account')");
  assert.equal((await ok(p, as('owner_ui'), 'save_ad_account_id', { ad_account_id: '1234567890' })).ad_account_id, 'act_1234567890');
  const setupState = await ok(p, as('owner_ui'), 'get_ad_account_setup');
  assert.equal(setupState.ad_account_id, 'act_1234567890');
  assert.match(setupState.next_step, /payment method/);
  const usage = await ok(p, as('owner_ui'), 'get_plan_and_usage');
  assert.deepEqual([usage.plan, usage.plan_status, usage.ai_allowance_usd], ['starter', 'active', 5]);
});
