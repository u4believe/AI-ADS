/** Model routing: Qwen through OpenRouter for everyday work, Claude Opus 5.5 for the Critic and as escalation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createGateway, describeRouting, ModelRefusal, routingProblems } from '../src/core/ai/gateway.ts';
import { openrouterProvider, toStrictJsonSchema } from '../src/core/ai/openrouter.ts';
import { STAGES } from '../src/core/pipeline/stages.ts';
import { as, fakeProvider, offers, ok, setup } from './helpers.ts';

const p = await setup();

/** Stand-ins for the two real providers: one answers "vendor/model" ids, the other "claude-…" ids. */
const providers = (opts: { openrouter?: Parameters<typeof fakeProvider>[0]; anthropic?: Parameters<typeof fakeProvider>[0] } = {}) => {
  const openrouter = fakeProvider({ name: 'openrouter', serves: (m) => m.includes('/'), ...opts.openrouter });
  const anthropic = fakeProvider({ name: 'anthropic', serves: (m) => m.startsWith('claude-'), ...opts.anthropic });
  return { openrouter, anthropic, list: [openrouter, anthropic] };
};
const newCampaign = async () => (await ok(p, as('owner_ui'), 'start_campaign', { goal: 'Routing test' })).campaign_id as string;
const rows = (campaignId: string) => p.db.all('SELECT task, model, provider, status, escalated FROM ai_requests WHERE campaign_id = ? ORDER BY id', [campaignId]);

test('everyday tasks go to Qwen through OpenRouter; the Critic goes to Claude Opus 5.5', async () => {
  const { openrouter, anthropic, list } = providers();
  const gateway = createGateway(p.db, list);
  const campaignId = await newCampaign();
  await STAGES.offers({ platform: p, gateway, clientId: 'demo', campaignId });
  assert.deepEqual(openrouter.calls.map((c) => [c.task, c.model]), [['scope_guard', 'qwen/qwen4-max'], ['offers', 'qwen/qwen4-max']]);
  assert.equal(anthropic.calls.length, 0);

  await gateway.generate({ clientId: 'demo', task: 'critic', promptVersion: 'v', system: 's', user: 'u', schema: z.object({}) });
  assert.equal(anthropic.calls.at(-1)!.model, 'claude-opus-5-5');
  assert.equal(gateway.escalationSteps('offers'), 2, 'Qwen → Opus 5.5 → GPT-6.3 Astra');
  assert.equal(gateway.escalationSteps('critic'), 1, 'the Critic is already on Opus: its only step up is Astra');
});

test('an answer in the wrong format is retried once on the escalation model, and marked as escalated', async () => {
  const { openrouter, anthropic, list } = providers({ openrouter: { badOutput: (r) => r.task === 'offers' } });
  const gateway = createGateway(p.db, list);
  const campaignId = await newCampaign();
  await STAGES.offers({ platform: p, gateway, clientId: 'demo', campaignId });
  assert.equal((await ok(p, as('owner_ui'), 'get_campaign', { campaign_id: campaignId })).offers.length, 3, 'the stage still finished');
  assert.deepEqual(anthropic.calls.map((c) => [c.task, c.model]), [['offers', 'claude-opus-5-5']]);
  const log = await rows(campaignId);
  assert.deepEqual(log.filter((r) => r.task === 'offers').map((r) => [r.provider, r.status, r.escalated]),
    [['fake', 'failed', false], ['fake', 'ok', true]], 'both attempts are logged and costed; the second is flagged');
  assert.equal(openrouter.calls.filter((c) => c.task === 'offers').length, 1);
});

test('a save refused twice gets its third try on the escalation model, with the reason fed back', async () => {
  // Qwen keeps proposing three offers with the same title; the platform refuses to save them.
  const sameTitle = () => ({ offers: offers().map((o) => ({ ...o, title: 'Glow set' })) });
  const { openrouter, anthropic, list } = providers({ openrouter: { output: (r) => (r.task === 'offers' ? sameTitle() : undefined) } });
  const campaignId = await newCampaign();
  await STAGES.offers({ platform: p, gateway: createGateway(p.db, list), clientId: 'demo', campaignId });
  assert.equal(openrouter.calls.filter((c) => c.task === 'offers').length, 2);
  assert.match(openrouter.calls.at(-1)!.user, /YOUR PREVIOUS ANSWER WAS REJECTED[\s\S]*same title/);
  assert.deepEqual(anthropic.calls.map((c) => [c.task, c.model]), [['offers', 'claude-opus-5-5']]);
  assert.equal((await ok(p, as('owner_ui'), 'get_campaign', { campaign_id: campaignId })).offers.length, 3);
});

test('a refusal from the first model moves the work to the escalation model', async () => {
  const { anthropic, list } = providers({ openrouter: { fail: () => new ModelRefusal('content filter') } });
  const gateway = createGateway(p.db, list);
  const verdict = await STAGES.offers({ platform: p, gateway, clientId: 'demo', campaignId: await newCampaign() }).then(() => 'done');
  assert.equal(verdict, 'done');
  assert.deepEqual(anthropic.calls.map((c) => c.task), ['scope_guard', 'offers']);
});

test('when OpenRouter is down, requests move to the escalation model; a bad request does not', async () => {
  const down = providers({ openrouter: { fail: () => Object.assign(new Error('upstream overloaded'), { status: 503 }) } });
  const campaignId = await newCampaign();
  await STAGES.offers({ platform: p, gateway: createGateway(p.db, down.list), clientId: 'demo', campaignId });
  assert.deepEqual(down.anthropic.calls.map((c) => [c.task, c.model]), [['scope_guard', 'claude-opus-5-5'], ['offers', 'claude-opus-5-5']]);
  assert.ok((await rows(campaignId)).some((r) => r.status === 'ok' && r.escalated));

  const broken = providers({ openrouter: { fail: () => Object.assign(new Error('bad request'), { status: 400 }) } });
  await assert.rejects(createGateway(p.db, broken.list).generate({ clientId: 'demo', task: 'offers', promptVersion: 'v', system: 's', user: 'u', schema: z.object({}) }), /bad request/);
  assert.equal(broken.anthropic.calls.length, 0);
});

test('the ladder: Qwen, then Claude Opus 5.5, then GPT-6.3 Astra — one step at a time, only as far as needed', async () => {
  // Qwen and Opus both answer in the wrong format; Astra (also on OpenRouter) answers properly.
  const { openrouter, anthropic, list } = providers({
    openrouter: { badOutput: (r) => r.task === 'offers' && r.model === 'qwen/qwen4-max' },
    anthropic: { badOutput: (r) => r.task === 'offers' },
  });
  const campaignId = await newCampaign();
  await STAGES.offers({ platform: p, gateway: createGateway(p.db, list), clientId: 'demo', campaignId });
  assert.deepEqual([...openrouter.calls, ...anthropic.calls].filter((c) => c.task === 'offers').map((c) => c.model).sort(),
    ['claude-opus-5-5', 'openai/gpt-6.3-astra', 'qwen/qwen4-max']);
  const log = await rows(campaignId);
  assert.deepEqual(log.filter((r) => r.task === 'offers').map((r) => [r.model, r.status, r.escalated]),
    [['qwen/qwen4-max', 'failed', false], ['claude-opus-5-5', 'failed', true], ['openai/gpt-6.3-astra', 'ok', true]]);
  assert.equal((await ok(p, as('owner_ui'), 'get_campaign', { campaign_id: campaignId })).offers.length, 3);

  // Saves refused for repeated titles: Qwen gets one retry with the reason, then Opus, then Astra.
  const sameTitle = () => ({ offers: offers().map((o) => ({ ...o, title: 'Glow set' })) });
  const refusing = providers({
    openrouter: { output: (r) => (r.task === 'offers' && r.model === 'qwen/qwen4-max' ? sameTitle() : undefined) },
    anthropic: { output: (r) => (r.task === 'offers' ? sameTitle() : undefined) },
  });
  await STAGES.offers({ platform: p, gateway: createGateway(p.db, refusing.list), clientId: 'demo', campaignId: await newCampaign() });
  const tries = [...refusing.openrouter.calls, ...refusing.anthropic.calls].filter((c) => c.task === 'offers');
  assert.deepEqual(tries.map((c) => c.model).sort(), ['claude-opus-5-5', 'openai/gpt-6.3-astra', 'qwen/qwen4-max', 'qwen/qwen4-max']);
  assert.ok(tries.find((c) => c.model === 'openai/gpt-6.3-astra')!.user.includes('YOUR PREVIOUS ANSWER WAS REJECTED'));

  // When every step fails, the stage fails: nothing loops past the top of the ladder.
  const hopeless = providers({ openrouter: { badOutput: (r) => r.task === 'offers' }, anthropic: { badOutput: (r) => r.task === 'offers' } });
  await assert.rejects(STAGES.offers({ platform: p, gateway: createGateway(p.db, hopeless.list), clientId: 'demo', campaignId: await newCampaign() }), /did not match its format/);
  assert.equal([...hopeless.openrouter.calls, ...hopeless.anthropic.calls].filter((c) => c.task === 'offers').length, 3);

  // Anthropic down: an escalated request moves on to Astra.
  const down = providers({ openrouter: { badOutput: (r) => r.task === 'offers' && r.model === 'qwen/qwen4-max' }, anthropic: { fail: () => Object.assign(new Error('overloaded'), { status: 529 }) } });
  await STAGES.offers({ platform: p, gateway: createGateway(p.db, down.list), clientId: 'demo', campaignId: await newCampaign() });
  assert.ok(down.openrouter.calls.some((c) => c.task === 'offers' && c.model === 'openai/gpt-6.3-astra'));

  // The ladder can be set (and shortened) in settings.
  assert.equal(createGateway(p.db, list, { escalationModels: ['claude-opus-5-5'] }).escalationSteps('offers'), 1);
  process.env.AIADS_ESCALATION_MODELS = 'openai/gpt-6.3-astra';
  assert.equal(createGateway(p.db, list).escalationSteps('critic'), 1);
  process.env.AIADS_ESCALATION_MODELS = 'none';
  assert.equal(createGateway(p.db, list).canEscalate('offers'), false);
  delete process.env.AIADS_ESCALATION_MODELS;
  assert.match(describeRouting(list), /escalation\s+→ claude-opus-5-5 \(anthropic\) → openai\/gpt-6\.3-astra \(openrouter\)/);
});

test('escalation can be turned off, and a misconfigured routing is caught before any call', async () => {
  const { anthropic, list } = providers({ openrouter: { badOutput: () => true } });
  const gateway = createGateway(p.db, list, { escalationModels: null });
  assert.equal(gateway.canEscalate('offers'), false);
  await assert.rejects(STAGES.offers({ platform: p, gateway, clientId: 'demo', campaignId: await newCampaign() }), /did not match its format/);
  assert.equal(anthropic.calls.length, 0);

  const onlyClaude = [fakeProvider({ name: 'anthropic', serves: (m) => m.startsWith('claude-') })];
  assert.match(routingProblems(onlyClaude).join('\n'), /qwen\/qwen4-max, but no provider serves it \(set OPENROUTER_API_KEY\)/);
  assert.deepEqual(routingProblems(providers().list), []);
  assert.match(routingProblems(providers().list, { models: { hooks: 'acme/unpriced-model' } }).join('\n'), /no price/);
  await assert.rejects(createGateway(p.db, providers().list, { models: { hooks: 'acme/unpriced-model' } })
    .generate({ clientId: 'demo', task: 'hooks', promptVersion: 'v', system: 's', user: 'u', schema: z.object({}) }), /No price for model acme\/unpriced-model/);
  assert.match(describeRouting(providers().list), /critic\s+→ claude-opus-5-5 \(anthropic\)/);
});

// ---- The OpenRouter provider itself, against a stand-in for its HTTP API ----

const Out = z.object({ title: z.string().min(3), note: z.string().optional(), tag: z.string().nullable(), items: z.array(z.object({ n: z.number().int() })) });
const req = { task: 'offers' as const, model: 'qwen/qwen4-max', system: 'sys', user: 'usr', schema: Out, maxTokens: 1000 };
const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

test('the OpenRouter request asks for strict JSON, sets effort, and keeps data with hosts that do not store it', async () => {
  let sent: any;
  const provider = openrouterProvider({
    apiKey: 'test-key', appName: 'Craft',
    fetchImpl: async (_url, init) => {
      sent = { headers: init!.headers, body: JSON.parse(String(init!.body)) };
      return new Response(JSON.stringify({
        model: 'qwen/qwen4-max',
        choices: [{ finish_reason: 'stop', message: { content: '```json\n{"title":"Glow set","note":null,"tag":null,"items":[{"n":1}]}\n```' } }],
        usage: { prompt_tokens: 1200, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 200 }, cost: 0.0031 },
      }), { status: 200 });
    },
  });
  assert.equal(provider.serves('qwen/qwen4-max'), true);
  assert.equal(provider.serves('claude-opus-5-5'), false, 'Claude goes to Anthropic directly');
  const out = await provider.complete(req);

  assert.equal(sent.headers.Authorization, 'Bearer test-key');
  assert.equal(sent.headers['X-OpenRouter-Title'], 'Craft');
  assert.equal(sent.body.model, 'qwen/qwen4-max');
  assert.deepEqual(sent.body.provider, { data_collection: 'deny', require_parameters: true });
  assert.deepEqual(sent.body.reasoning, { effort: 'high', exclude: true });
  assert.equal(sent.body.response_format.type, 'json_schema');
  assert.equal(sent.body.response_format.json_schema.strict, true);
  const schema = sent.body.response_format.json_schema.schema;
  assert.deepEqual(schema.required, ['title', 'note', 'tag', 'items'], 'strict mode: every property required');
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.title.minLength, undefined, 'length limits stay in Zod, not in the request');

  assert.deepEqual(out.output, { title: 'Glow set', tag: null, items: [{ n: 1 }] }, 'an optional field sent as null is dropped; a nullable one is kept');
  assert.ok(Out.safeParse(out.output).success);
  assert.deepEqual(out.usage, { input: 1000, output: 300, cacheWrite: 0, cacheRead: 200 });
  assert.equal(out.costUsdMicro, 3100, 'the cost OpenRouter reports is what gets charged');
});

test('OpenRouter failures: outages keep their status, refusals and empty credit are told apart', async () => {
  const fail = (status: number, body: unknown) => openrouterProvider({ apiKey: 'k', fetchImpl: respond(status, body) }).complete(req);
  await assert.rejects(fail(429, { error: { message: 'rate limited' } }), (e: any) => e.status === 429);
  await assert.rejects(fail(502, { error: { message: 'bad gateway' } }), (e: any) => e.status === 502);
  await assert.rejects(fail(402, { error: { message: 'Insufficient credits' } }), /out of credits/);
  await assert.rejects(fail(200, { choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }), ModelRefusal);
  await assert.rejects(fail(200, { choices: [{ finish_reason: 'length', message: { content: '{' } }] }), /cut off/);
  await assert.rejects(fail(200, { choices: [{ error: { code: 503, message: 'provider down' } }] }), (e: any) => e.status === 503);
  const unreachable = openrouterProvider({ apiKey: 'k', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(unreachable.complete(req), (e: any) => e.name === 'ConnectionError');
  assert.equal(openrouterProvider({ apiKey: '' }).serves('qwen/qwen4-max'), false, 'without a key it serves nothing');
});

test('strict schemas: nested objects are closed and optional fields become nullable', () => {
  const s = toStrictJsonSchema(Out);
  assert.equal(s.properties.items.items.additionalProperties, false);
  assert.deepEqual(s.properties.note.anyOf[1], { type: 'null' });
  assert.equal(s.properties.note['x-optional'], true);
  assert.equal(s.$schema, undefined);
});
