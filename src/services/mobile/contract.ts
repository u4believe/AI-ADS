/**
 * The mobile API's contract: the shape of every answer the app reads (android/app/.../data/Models.kt mirrors it).
 * The contract tests check every route's real answers against these; `npm run api:spec` writes them out as
 * docs/api/openapi.json for the mobile team. Rules: add fields freely; never rename or remove one, or change its type;
 * a breaking change goes into /api/v2.
 */
import { z } from 'zod';

const nullable = <T extends z.ZodTypeAny>(t: T) => t.nullable();
export const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export const TokenPair = z.object({ access_token: z.string(), refresh_token: z.string(), token_type: z.literal('Bearer'), expires_in: z.number().int() });
export const Me = z.object({
  api_version: z.literal(1),
  user: z.object({ id: z.string(), email: nullable(z.string()) }),
  business: z.object({ id: z.string(), name: z.string(), type: nullable(z.string()) }),
  interview: z.object({ missing_required: z.array(z.string()) }),
  plan: z.object({ plans_enabled: z.boolean(), active: z.boolean(), name: nullable(z.string()), ai_left_usd: z.number() }),
});
export const Question = z.object({
  key: z.string(), ask: z.string(), hint: nullable(z.string()), kind: z.enum(['text', 'long_text', 'naira', 'choice', 'multi_choice']), required: z.boolean(),
  choices: z.array(z.object({ value: z.string(), label: z.string() })), answered: z.boolean(),
  value: z.union([z.string(), z.array(z.string()), z.null()]), label: nullable(z.string()),
});
export const Followups = z.object({ status: z.enum(['none', 'preparing', 'ask', 'finished']), next: z.object({ id: z.number(), question: z.string(), why: nullable(z.string()) }).passthrough().optional(),
  done: z.number().optional(), total: z.number().optional(), stuck: z.boolean().optional() });
export const Interview = z.object({ questions: z.array(Question), required_done: z.boolean(), followups: Followups });
export const Saved = z.object({ saved: z.literal(true), questions: z.array(Question) });
export const CampaignList = z.object({ campaigns: z.array(z.object({ campaign_id: z.string(), goal: nullable(z.string()), created_at: z.string(), stage: z.string(), job_status: nullable(z.string()) })) });
export const Created = z.object({ campaign_id: z.string() });
export const Campaign = z.object({
  campaign_id: z.string(), goal: nullable(z.string()), stage: z.string(), step_label: z.string(), next_step: z.string(),
  owner_action: z.enum(['wait', 'act', 'retry', 'done']), job: nullable(z.object({ stage: z.string(), status: z.string(), message: nullable(z.string()) })),
  offers: z.array(z.object({ id: z.string(), title: z.string(), what_customer_gets: z.string(), price_ngn: z.number(), extra_cost_ngn: z.number(), approved: z.boolean(),
    rationale: nullable(z.string()), margin_ngn: nullable(z.number()), max_cost_per_customer_ngn: nullable(z.number()), target_cost_per_customer_ngn: nullable(z.number()), warning: nullable(z.string()) })),
  angles: z.array(z.object({ id: z.string(), title: z.string(), description: z.string(), who_it_is_for: z.string().optional(), objection_answered: z.string().optional(), approved: z.boolean() })),
  hooks: z.array(z.object({ id: z.string(), text: z.string(), language_style: nullable(z.string()), platform: nullable(z.string()), score: nullable(z.number()), reason: nullable(z.string()), selected: z.boolean() })),
});
export const Package = z.object({ campaign_id: z.string(), goal: nullable(z.string()), sections: z.array(z.object({ title: z.string(), items: z.array(z.object({ label: z.string(), text: z.string() })) })) });
export const Results = z.object({
  accounts: z.array(z.object({ platform: z.string(), label: z.string(), status: z.string(), account_name: nullable(z.string()), currency: nullable(z.string()), last_synced_at: nullable(z.string()), ends_soon: z.boolean() })),
  ads: z.array(z.object({ platform: z.string(), ad_id: z.string(), ad_name: nullable(z.string()), spend: z.number(), impressions: z.number(), clicks: z.number(), results: z.number(), cost_per_result: nullable(z.number()) })),
});
const Ack = z.record(z.string(), z.unknown());

/** Every route: method, path, what it answers. */
export const ROUTES: { method: 'GET' | 'POST' | 'DELETE'; path: string; summary: string; auth: boolean; response: z.ZodTypeAny; status?: number }[] = [
  { method: 'POST', path: '/api/v1/auth/code', summary: 'Email a 6-digit sign-in code. Body: { email }', auth: false, response: Ack },
  { method: 'POST', path: '/api/v1/auth/token', summary: 'Swap the emailed code for tokens. Body: { email, code, device? }', auth: false, response: TokenPair },
  { method: 'POST', path: '/api/v1/auth/refresh', summary: 'New tokens for a refresh token (single use). Body: { refresh_token }', auth: false, response: TokenPair },
  { method: 'POST', path: '/api/v1/auth/logout', summary: 'Sign this device out', auth: true, response: Ack },
  { method: 'GET', path: '/api/v1/me', summary: 'The owner, their business, the interview and the plan', auth: true, response: Me },
  { method: 'GET', path: '/api/v1/interview', summary: 'The questions for this business, answers and follow-ups', auth: true, response: Interview },
  { method: 'POST', path: '/api/v1/interview/answers', summary: 'Save one answer. Body: { question, answer (string or list) }', auth: true, response: Saved },
  { method: 'POST', path: '/api/v1/interview/followups/{id}', summary: 'Answer or skip one follow-up. Body: { answer } or { skip: true }', auth: true, response: Ack },
  { method: 'POST', path: '/api/v1/interview/followups/skip', summary: 'Skip the remaining follow-ups', auth: true, response: Ack },
  { method: 'GET', path: '/api/v1/margin', summary: 'Profit per sale and what to pay per customer', auth: true, response: Ack },
  { method: 'GET', path: '/api/v1/campaigns', summary: 'The business\'s campaigns', auth: true, response: CampaignList },
  { method: 'POST', path: '/api/v1/campaigns', summary: 'Start a campaign. Body: { goal? }', auth: true, response: Created, status: 201 },
  { method: 'GET', path: '/api/v1/campaigns/{id}', summary: 'One campaign: what the owner must do now, and its offers, angles and hooks', auth: true, response: Campaign },
  { method: 'POST', path: '/api/v1/campaigns/{id}/offer', summary: 'Choose an offer. Body: { offer_id }', auth: true, response: Ack },
  { method: 'POST', path: '/api/v1/campaigns/{id}/angles', summary: 'Keep three angles. Body: { angle_ids }', auth: true, response: Ack },
  { method: 'POST', path: '/api/v1/campaigns/{id}/hooks/{hookId}', summary: 'Star or unstar a hook. Body: { selected }', auth: true, response: Ack },
  { method: 'POST', path: '/api/v1/campaigns/{id}/ads', summary: 'Write the ads (at least one hook starred)', auth: true, response: Ack },
  { method: 'POST', path: '/api/v1/campaigns/{id}/retry', summary: 'Run a failed step again. Body: { stage }', auth: true, response: Ack },
  { method: 'GET', path: '/api/v1/campaigns/{id}/package', summary: 'The finished package, as copyable sections', auth: true, response: Package },
  { method: 'GET', path: '/api/v1/results', summary: 'Connected ad accounts and each ad\'s results, last 30 days', auth: true, response: Results },
  { method: 'POST', path: '/api/v1/push/devices', summary: 'Register this phone for notifications. Body: { token, platform }', auth: true, response: Ack },
  { method: 'POST', path: '/api/v1/usage/screens', summary: 'Which screen the owner opened. Body: { screen } (a screen name only)', auth: true, response: Ack },
  { method: 'DELETE', path: '/api/v1/push/devices', summary: 'Stop notifications to this phone. Body: { token }', auth: true, response: Ack },
];

/** The contract as OpenAPI 3.1, for the mobile team and their tools. */
export function openApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const params = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    (paths[r.path] ??= {})[r.method.toLowerCase()] = {
      summary: r.summary, ...(params.length ? { parameters: params } : {}), ...(r.auth ? { security: [{ bearer: [] }] } : {}),
      responses: { [String(r.status ?? 200)]: { description: 'OK', content: { 'application/json': { schema: z.toJSONSchema(r.response, { unrepresentable: 'any' }) } } },
        default: { description: 'A refusal or error, with a message to show the owner', content: { 'application/json': { schema: z.toJSONSchema(ErrorBody) } } } },
    };
  }
  return { openapi: '3.1.0', info: { title: 'Craft mobile API', version: '1' }, servers: [{ url: 'https://api.craft.example' }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } }, paths };
}

if (import.meta.main) {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync(new URL('../../../docs/api/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../../../docs/api/openapi.json', import.meta.url), JSON.stringify(openApi(), null, 2) + '\n');
  console.log('docs/api/openapi.json written');
}
