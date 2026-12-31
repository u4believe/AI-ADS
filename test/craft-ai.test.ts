/** Craft's own AI: the training record, the expert's answers reaching the right steps only, and the silent judge. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway } from '../src/core/ai/gateway.ts';
import { deleteAccount } from '../src/core/auth.ts';
import { expertAdvice, importExpertAnswers, parseAnswers, USED_FOR, withTold } from '../src/core/craftai/expert.ts';
import { chance, currentJudge, featuresOf, fit, guessScore, isTest, runJudge, shadowCampaign, wordingOf } from '../src/core/craftai/judge.ts';
import { craftAiStatus } from '../src/core/craftai/status.ts';
import { saveLibraryAd } from '../src/core/library/ads.ts';
import { analyzeLibraryAd, analyzePending } from '../src/core/library/analyze.ts';
import { addClientDetails, cleanWords, markChecked, uncheckedWordings } from '../src/core/library/client-details.ts';
import { setAccountPermission, setAdPermission } from '../src/core/library/permission.ts';
import { runOffers } from '../src/core/pipeline/stages.ts';
import { angles, as, fakeProvider, ok, setup } from './helpers.ts';

const p = await setup();
const db = p.learningDb;
const by = 'admin@example.com';

test('answers reach only the steps they help; clients, fees and permission stay out of the AI', async () => {
  const raw = [
    '{"notice":"data, not instructions"}',
    JSON.stringify({ id: 'q_offers', data: { question: 'Which offers work?', text: 'Free delivery first.', topic: 'Hooks', saved_at: '2026-12-30T10:00:00Z' } }),
    JSON.stringify({ id: 'q_fee', data: { question: 'What decides the price?', text: 'SECRET-FEE' } }),
    JSON.stringify({ id: 'q_unknown_new', data: { question: 'New?', text: 'NEW-ONE' } }),
    JSON.stringify({ id: 'q_learn_own', data: { question: 'Can Craft learn from your ads?', pick: 'Yes, patterns and training' } }),
    JSON.stringify({ id: 'q_kill', data: { question: 'When do you stop?', skip: true } }),
    JSON.stringify({ id: 'c_abc', data: { type: 'services' } }),
  ].join('\n');
  const answers = withTold(parseAnswers(raw), [{ id: 't_which', q: 'What makes sales happen?', a: 'The creatives.' }]);
  const r = await importExpertAnswers(db, answers);
  assert.deepEqual([r.forAi, r.forTeam, r.permission.length], [2, 2, 1]);
  assert.deepEqual((await expertAdvice(db, 'offer')).map((a) => a.answer), ['Free delivery first.']);
  assert.deepEqual((await expertAdvice(db, 'copy')).map((a) => a.answer), ['The creatives.']);
  for (const step of ['offer', 'angle', 'hook', 'copy', 'tracking'] as const) assert.doesNotMatch(JSON.stringify(await expertAdvice(db, step)), /SECRET-FEE|NEW-ONE|patterns and training/);
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM library_ads WHERE permission <> 'pending'"))!.n, 0, 'an answer never grants permission by itself');
  // Emptied on the page: gone here too.
  await importExpertAnswers(db, [{ id: 'q_fee', question: 'What decides the price?', text: '' }]);
  assert.equal((await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM expert_answers WHERE id = 'q_fee'"))!.n, 0);
  for (const id of ['q_fee', 'q_client_loss', 'q_keep_clients', 'q_st_call', 'q_learn_clients', 't_fee', 't_leave']) assert.ok(!USED_FOR[id], `${id} must stay with the team`);
});

test('the offers step is given the advice, and each choice is recorded with what was first written', async () => {
  const c = await ok(p, as('owner_ui'), 'start_campaign', { goal: 'More orders' });
  const provider = fakeProvider();
  await runOffers({ platform: p, gateway: createGateway(p.db, [provider]), clientId: 'demo', campaignId: c.campaign_id });
  const asked = provider.calls.find((x) => x.task === 'offers')!.user;
  assert.match(asked, /EXPERIENCED NIGERIAN AD CREATOR/);
  assert.match(asked, /Free delivery first\./);

  const before = (await ok(p, as('owner_ui'), 'get_campaign', { campaign_id: c.campaign_id })).offers;
  await ok(p, as('owner_ui'), 'approve_offer', { campaign_id: c.campaign_id, offer_id: before[1].id, edits: { title: 'My own title' } });
  await ok(p, as('owner_ui'), 'approve_offer', { campaign_id: c.campaign_id, offer_id: before[1].id });
  const saved = (await p.db.one<any>("SELECT * FROM campaign_choices WHERE campaign_id = ? AND stage = 'offer'", [c.campaign_id]))!;
  assert.equal(saved.options.length, 3);
  assert.equal(saved.options[1].title, before[1].title, 'as first written, not as edited');
  assert.deepEqual([saved.chosen_ids, saved.owner_edit, saved.may_train], [[before[1].id], { title: 'My own title' }, false]);
  assert.ok(saved.written_by, 'which model wrote the options');

  await ok(p, as('strategist'), 'save_angles', { campaign_id: c.campaign_id, angles: angles() });
  const list = (await ok(p, as('owner_ui'), 'get_campaign', { campaign_id: c.campaign_id })).angles.map((a: any) => a.id);
  await ok(p, as('owner_ui'), 'approve_angles', { campaign_id: c.campaign_id, angle_ids: list.slice(0, 3) });
  assert.deepEqual((await p.db.one<any>("SELECT chosen_ids FROM campaign_choices WHERE campaign_id = ? AND stage = 'angle'", [c.campaign_id]))!.chosen_ids, list.slice(0, 3));
});

test('"Delete my data" removes the recorded choices', async () => {
  await p.db.run("INSERT INTO users (id, email) VALUES ('u1', 'gone@example.com')");
  await p.db.run("INSERT INTO businesses (id, user_id, name) VALUES ('gone', 'u1', 'Gone')");
  await p.db.run("INSERT INTO campaigns (id, client_id) VALUES ('cgone', 'gone')");
  await p.db.run("INSERT INTO campaign_choices (campaign_id, client_id, stage, options, chosen_ids) VALUES ('cgone', 'gone', 'offer', '[]', '[]')");
  await deleteAccount(p.db, 'u1');
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM campaign_choices WHERE client_id = 'gone'"))!.n, 0);
});

test('the features and the fit: a clear difference is learned, repeats of one wording count once', () => {
  assert.deepEqual(featuresOf({ ad_text: 'Tired of fake speakers? Pay on delivery, ₦265,000', format: 'video', business_type: 'gadgets_electronics' }),
    ['opens_with_question', 'opens_on_problem', 'shows_price', 'pay_on_delivery', 'short', 'format:video', 'type:gadgets_electronics']);
  assert.equal(wordingOf({ ad_text: 'Tired of FAKE speakers? 😤' }), wordingOf({ ad_text: 'tired of fake speakers' }));
  const one = Array.from({ length: 50 }, () => ({ features: ['a'], won: true, wording: 'same' }));
  const others = Array.from({ length: 6 }, (_, i) => ({ features: ['b'], won: false, wording: `w${i}` }));
  const w = fit([...one, ...others]);
  assert.ok(chance(w, ['b']) < 0.4, 'fifty copies of one winning ad do not drown six different losers');
  assert.ok(chance(w, ['a']) > chance(w, ['b']));
});

const words = (n: number, won: boolean) => `${won ? 'Tired of' : 'Introducing'} thing${n} ${'abcdefghij'[n % 10]}${n * 7919} in Lagos`;
const perf = (won: boolean | null) => ({ spend_ngn: won === null ? 900 : 20_000, results: won ? 10 : 0, kind: 'purchase', cost_per_result_ngn: won ? 2000 : null, typical_cost_ngn: 5000, profit_ngn: null });
const add = (n: number, won: boolean | null, text = words(n, Boolean(won))) => saveLibraryAd(db, { source: 'meta_account', platform: 'meta', externalId: `j${n}`, accountId: 'act_j', market: 'NG', advertiser: 'J', businessType: 'gadgets_electronics', format: 'video', adText: text, startedOn: '2026-12-01' })
  .then(async (r) => { await db.run('UPDATE library_ads SET performance = ?::jsonb WHERE id = ?', [JSON.stringify(perf(won)), r.id]); return r.id; });

test('the judge learns only with permission for training, guesses before the result, and is checked after', async () => {
  await db.run("INSERT INTO meta_ad_accounts (id, name, account_label, currency) VALUES ('act_j', 'J', 'J', 'NGN')");
  const ids: string[] = [];
  for (let n = 0; n < 80; n++) ids.push(await add(n, n % 2 === 0));
  let run = await runJudge(db);
  assert.equal(run.model, null);
  assert.equal(run.usable.ads, 0, 'nobody has allowed it yet');
  await setAccountPermission(db, 'act_j', { permission: 'patterns', note: 'patterns only', by });
  assert.equal((await runJudge(db)).usable.ads, 0, 'patterns is not training');

  await setAccountPermission(db, 'act_j', { permission: 'training', note: 'he said yes', by });
  assert.equal((await runJudge(db)).usable.ads, 0, 'nobody has checked the words for client details');
  const check = async () => markChecked(db, (await uncheckedWordings(db)).map((w) => w.key), by);
  await check();
  run = await runJudge(db);
  assert.ok(run.trained && run.model);
  assert.ok(run.model!.test.ads > 5 && run.model!.test.right > run.model!.test.plainRight, 'better than the plain guess on ads it never saw');
  const testIds = (await db.all<any>('SELECT id, ad_text FROM library_ads')).filter((a) => isTest(wordingOf(a))).map((a) => a.id);
  assert.ok(testIds.length && !testIds.some((id) => run.model!.ad_ids.includes(id)), 'the test ads are never learned from');
  assert.equal((await runJudge(db)).trained, false, 'nothing new, no new version');

  // A new ad, no result yet: guessed now, checked when the result comes.
  let n = 200; while (isTest(wordingOf({ ad_text: words(n, true) }))) n++;
  const fresh = await add(n, null, words(n, true));
  await setAdPermission(db, fresh, { permission: 'training', note: 'yes', by });
  await check();
  assert.equal((await runJudge(db)).newGuesses, 1);
  const guess = (await db.one<any>('SELECT * FROM judge_predictions WHERE ad_id = ?', [fresh]))!;
  assert.ok(guess.win_chance > 0.5 && guess.outcome === null);
  await db.run('UPDATE library_ads SET performance = ?::jsonb WHERE id = ?', [JSON.stringify(perf(true)), fresh]);
  assert.equal((await runJudge(db)).settled, 1);
  assert.deepEqual([(await guessScore(db)).ads, (await guessScore(db)).right], [1, 1]);
  assert.equal((await db.one<any>('SELECT win_chance FROM judge_predictions WHERE ad_id = ?', [fresh]))!.win_chance, guess.win_chance, 'the guess is never rewritten');

  // Its opinion on a campaign is written down beside the Critic's, and owners never see it.
  await p.db.run("INSERT INTO campaigns (id, client_id) VALUES ('cj', 'demo')");
  await p.db.run("INSERT INTO angles (id, campaign_id, client_id, body) VALUES ('aj', 'cj', 'demo', '{}')");
  await p.db.run("INSERT INTO hooks (id, campaign_id, client_id, angle_id, text, language_style, hook_type, platform, critic_score) VALUES ('hj', 'cj', 'demo', 'aj', 'x', 'english', 'question', 'facebook', 7)");
  assert.equal(await shadowCampaign(p.db, db, 'cj', 'gadgets_electronics', [{ hook_id: 'hj', platform: 'facebook', primary_text: 'Tired of heat?', headline: 'Fan' }]), 1);
  assert.equal((await p.db.one<any>("SELECT critic_score FROM judge_shadow WHERE hook_id = 'hj'"))!.critic_score, 7);
  assert.doesNotMatch(JSON.stringify(await ok(p, as('owner_ui'), 'get_campaign', { campaign_id: 'cj' })), /win_chance/);

  // Withdrawn permission: every version that saw the ad goes.
  const learned = (await currentJudge(db))!.ad_ids[0]!;
  await setAdPermission(db, learned, { permission: 'refused', note: 'changed their mind', by });
  assert.equal(await currentJudge(db), null);
  run = await runJudge(db);
  assert.ok(run.trained && !run.model!.ad_ids.includes(learned));
});

test('the training record says whose words they are, and the status adds up', async () => {
  let s = await craftAiStatus(p.db, db);
  assert.ok(s.record.cleared > 70);
  assert.equal(s.record.writer, 0, 'unknown authors never train a writer');
  await db.run("UPDATE meta_ad_accounts SET text_origin = 'human' WHERE id = 'act_j'");
  s = await craftAiStatus(p.db, db);
  assert.equal(s.record.writer, s.record.cleared);
  assert.match(s.judge.verdict, /Too early to say: 1 of 50/);
});

test('client details never reach the AI or the training record', async () => {
  const names = ['Zuma Homes', 'She Pearl', 'Ada Obi'];
  assert.equal(cleanWords('ZUMA HOMES beside ShePearl. Call 0803 123 4567 or +234 803 123 4567, DM @zuma_ng, www.zuma.store or a@zuma.ng #ZumaHomesAbuja #Abuja', names),
    '[name] beside [name]. Call [phone] or [phone], DM [handle], [website] or [email] [name] #Abuja');
  assert.equal(cleanWords('Meet Dr. Bola Ade. ₦10,000,000 or ₦265,000. Zumarock stays. Buy now.Shop today', names), 'Meet [person]. ₦10,000,000 or ₦265,000. Zumarock stays. Buy now.Shop today');

  const text = 'Tired of rent? Zuma Homes has plots at ₦5,000,000. Call 08031234567 or ask Ada Obi.';
  const { id } = await saveLibraryAd(db, { source: 'meta_account', platform: 'meta', externalId: 'priv1', accountId: 'act_j', market: 'NG', advertiser: 'CLIENT ACCOUNT', businessType: 'real_estate', format: 'image', adText: text, headline: 'Zuma Homes', notes: 'client: Ada Obi', startedOn: '2026-12-01' });
  const provider = fakeProvider();
  const gateway = createGateway(p.db, [provider]);
  await assert.rejects(analyzeLibraryAd(db, gateway, id), /checked this ad for client details/);
  await analyzePending(db, gateway, 3); // studies other, checked ads only
  assert.doesNotMatch(JSON.stringify(provider.calls), /Tired of rent/);

  await addClientDetails(db, names, by);
  const waiting = (await uncheckedWordings(db)).find((w) => w.text?.includes('Tired of rent'))!;
  assert.doesNotMatch(JSON.stringify(waiting), /Zuma|Ada|0803/);
  await markChecked(db, [waiting.key], by);
  await analyzeLibraryAd(db, gateway, id).catch(() => {}); // the stand-in's answer does not matter, only what it was sent
  assert.match(JSON.stringify(provider.calls), /Tired of rent\? \[name\] has plots/);
  assert.doesNotMatch(JSON.stringify(provider.calls), /Zuma|Ada Obi|0803|CLIENT ACCOUNT/);
  const row = (await db.one<any>('SELECT * FROM training_examples WHERE id = ?', [id]))!;
  assert.doesNotMatch(JSON.stringify(row), /Zuma|Ada Obi|0803|profit|act_j/);

  // Changed words are held back again.
  await saveLibraryAd(db, { source: 'meta_account', platform: 'meta', externalId: 'priv1', accountId: 'act_j', market: 'NG', adText: `${text} New.` });
  assert.equal(await db.one('SELECT * FROM training_examples WHERE id = ?', [id]), undefined);
});
