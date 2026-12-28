/** Suggested interview answers from a connected Meta account: suggested, never saved for the owner. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway } from '../src/core/ai/gateway.ts';
import { placesFromButtons, suggestFromMeta, suggestionsFor } from '../src/core/prefill.ts';
import { seal } from '../src/core/secrets.ts';
import { as, fakeProvider, ok, setup } from './helpers.ts';

const p = await setup();
process.env.AIADS_TOKEN_KEY = Buffer.alloc(32, 3).toString('base64');

/** A stand-in for the Graph API: two recent ads (a WhatsApp button and a lead form) and 90 days of spend. */
const graphStub = (async (url: string) => {
  const u = new URL(url);
  if (u.pathname === '/v27.0/act_77/ads') return Response.json({ data: [
    { name: 'Totes 1', creative: { body: 'Handmade leather totes for the office. ₦35,000, delivered in Lagos.', call_to_action_type: 'WHATSAPP_MESSAGE' },
      adset: { targeting: { age_min: 25, age_max: 40, geo_locations: { cities: [{ name: 'Lagos' }], regions: [{ name: 'Abuja FCT' }] } } } },
    { name: 'Totes 2', creative: { body: 'Ask for our office tote catalogue.', object_story_spec: { link_data: { call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: '991' } } } } },
      adset: { targeting: { age_min: 22, age_max: 45, geo_locations: { cities: [{ name: 'Lagos' }] } } } },
  ] });
  if (u.pathname === '/v27.0/act_77/insights') return Response.json({ data: [{ spend: '452000.50' }] });
  return new Response('{}', { status: 404 });
}) as unknown as typeof fetch;

test('buttons point to where customers buy, only when the signal is clear', () => {
  assert.deepEqual(placesFromButtons([
    { text: null, headline: null, cta: null, ctaType: 'WHATSAPP_MESSAGE', link: null, leadForm: false },
    { text: null, headline: null, cta: null, ctaType: 'LEARN_MORE', link: 'https://kemileather.ng/totes', leadForm: false },
    { text: null, headline: null, cta: null, ctaType: 'LEARN_MORE', link: 'https://facebook.com/kemi', leadForm: false },
    { text: null, headline: null, cta: null, ctaType: 'MESSAGE_PAGE', link: null, leadForm: false },
  ]), ['whatsapp', 'facebook_messenger', 'website'], 'a link to Facebook itself is not a website');
});

test('a connected Meta account suggests answers from its own ads; the owner still saves each one', async () => {
  await p.connectionsDb.run(`INSERT INTO ad_connections (client_id, platform, status, token_box, accounts, account_id, account_name, currency)
    VALUES ('demo', 'meta', 'connected', ?, '[]', 'act_77', 'Kemi Leather Ads', 'NGN')`, [seal({ access_token: 'm_tok' })]);
  await p.db.run("DELETE FROM interview_answers WHERE client_id = 'demo' AND question IN ('target_customer', 'converts_where', 'location', 'monthly_ad_budget_ngn', 'ad_platforms')");
  const before = await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM interview_answers WHERE client_id = 'demo'");

  const saved = await suggestFromMeta(p.db, createGateway(p.db, [fakeProvider()]), 'demo', graphStub);
  assert.ok(saved >= 6);
  const s = await suggestionsFor(p.db, 'demo');
  assert.equal(s.get('converts_where')?.value, 'whatsapp,lead_form');
  assert.equal(s.get('location')?.value, 'Lagos, Abuja FCT', 'most-targeted place first');
  assert.equal(s.get('monthly_ad_budget_ngn')?.value, '151000', '90 days of spend ÷ 3, rounded');
  assert.equal(s.get('target_customer')?.value, 'Working women 25–40 in Lagos who carry a laptop to the office.');
  assert.match(s.get('target_customer')!.evidence!, /ages 22–45/);
  assert.equal(s.get('ad_platforms')?.value, 'meta');
  // The AI is paid by Craft, and nothing became an answer on its own.
  assert.equal((await p.db.one<{ c: string }>("SELECT client_id AS c FROM ai_requests WHERE task = 'interview_prefill' ORDER BY id DESC LIMIT 1"))!.c, 'craft_internal');
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM interview_answers WHERE client_id = 'demo'"))!.n, before!.n);

  // Once the owner answers (keeping or changing the suggestion), it is no longer offered.
  await ok(p, as('owner_ui'), 'save_interview_answer', { question: 'location', answer: 'Lagos only' });
  assert.equal((await suggestionsFor(p.db, 'demo')).has('location'), false);
  assert.equal((await suggestionsFor(p.db, 'rival')).size, 0, 'another business sees none of it');
});
