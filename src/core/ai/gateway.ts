/**
 * The AI gateway (specification section 4, build step 3). The only path to any model.
 * It picks the model per task, refuses a request over the client's plan cap, logs every
 * request and result with its prompt version, and records the cost to the ledger.
 */
import { z } from 'zod';
import type { Db } from '../db.ts';
import { ACCOUNTS, post } from '../ledger.ts';
import { usageFor } from '../usage.ts';

export type Task = 'scope_guard' | 'offers' | 'angles' | 'hooks' | 'critic' | 'copy' | 'tracking_plan' | 'smoke_test';

/**
 * Model per task. The scope guard is the spec's "cheap check in front of the gateway", so it runs on Haiku;
 * everything the owner sees runs on Opus. Override any task with AIADS_MODEL_<TASK>, e.g. AIADS_MODEL_HOOKS.
 */
const DEFAULT_MODELS: Record<Task, string> = {
  scope_guard: 'claude-haiku-5-5',
  offers: 'claude-opus-5-5',
  angles: 'claude-opus-5-5',
  hooks: 'claude-opus-5-5',
  critic: 'claude-opus-5-5',
  copy: 'claude-opus-5-5',
  tracking_plan: 'claude-opus-5-5',
  smoke_test: 'claude-haiku-5-5',
};
export const modelFor = (task: Task) => process.env[`AIADS_MODEL_${task.toUpperCase()}`] ?? DEFAULT_MODELS[task];

/** Effort per task: thinking depth and token spend. Judgement-heavy stages get more. */
export const EFFORT: Record<Task, 'low' | 'medium' | 'high'> = {
  scope_guard: 'low', smoke_test: 'low', tracking_plan: 'medium', offers: 'high', angles: 'high', hooks: 'high', critic: 'high', copy: 'high',
};

/**
 * Price per million tokens in US dollars — which is the same number as micro-dollars per token.
 * Keep in step with Anthropic's price list. A model not listed here is refused rather than logged at zero cost.
 */
export const PRICES: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};

export interface Usage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export function costMicroUsd(model: string, u: Usage): number {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for model ${model}. Add it to PRICES before using it.`);
  return Math.ceil(u.input * p.input + u.output * p.output + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead);
}

export interface ProviderRequest {
  task: Task;
  model: string;
  system: string;
  user: string;
  schema: z.ZodType;
  maxTokens: number;
}
export interface ProviderResult {
  provider: string;
  /** The model that actually answered (a server-side fallback can change it). */
  model: string;
  output: unknown;
  usage: Usage;
}
export interface Provider {
  name: string;
  complete(req: ProviderRequest): Promise<ProviderResult>;
}

/** The model declined the request. Not retried on the backup provider: it is an answer, not an outage. */
export class ModelRefusal extends Error {}
/** The client is over its plan's AI allowance, or has no active plan. */
export class CapReached extends Error {}

export interface Gateway {
  generate<S extends z.ZodType>(req: {
    clientId: string;
    campaignId?: string | null;
    task: Task;
    /** Bump whenever the prompt text changes, so every output can be traced to the prompt that made it. */
    promptVersion: string;
    system: string;
    user: string;
    schema: S;
    maxTokens?: number;
  }): Promise<z.infer<S>>;
}

/**
 * providers[0] is the primary; the rest are backups tried in order when a provider is down
 * (network error, overload, 5xx). A refusal or a bad request is not retried elsewhere.
 */
export function createGateway(db: Db, providers: Provider[]): Gateway {
  if (!providers.length) throw new Error('The AI gateway needs at least one provider.');
  return {
    async generate(req) {
      const model = modelFor(req.task);
      const base = { client_id: req.clientId, campaign_id: req.campaignId ?? null, task: req.task, prompt_version: req.promptVersion };
      const input = { system: req.system, user: req.user, model };

      const usage = await usageFor(db, req.clientId);
      if (!usage.active || usage.ai_left_usd_micro <= 0) {
        await logRequest(db, { ...base, input, status: 'refused_cap', error: usage.active ? 'AI allowance used up' : 'No active plan' });
        throw new CapReached(usage.active
          ? 'This business has used all of its AI allowance for this billing period.'
          : 'This business has no active plan.');
      }

      const started = Date.now();
      let lastError: unknown;
      for (const provider of providers) {
        try {
          const result = await provider.complete({ task: req.task, model, system: req.system, user: req.user, schema: req.schema, maxTokens: req.maxTokens ?? 16000 });
          const parsed = req.schema.safeParse(result.output);
          const cost = costMicroUsd(result.model, result.usage);
          // The log row and the ledger entry are written together: no request is ever charged without a record, or recorded without a charge.
          await db.tx(async (q) => {
            const row = await q.one<{ id: number }>(
              `INSERT INTO ai_requests (client_id, campaign_id, task, prompt_version, provider, model, input, output, input_tokens, output_tokens, cost_usd_micro, status, error, latency_ms)
               VALUES (?,?,?,?,?,?,?::jsonb,?::jsonb,?,?,?,?,?,?) RETURNING id`,
              [base.client_id, base.campaign_id, base.task, base.prompt_version, result.provider, result.model, JSON.stringify(input), JSON.stringify(result.output ?? null),
                result.usage.input + result.usage.cacheWrite + result.usage.cacheRead, result.usage.output, cost,
                parsed.success ? 'ok' : 'failed', parsed.success ? null : `Output did not match the schema: ${parsed.error.message.slice(0, 1000)}`, Date.now() - started]);
            if (cost > 0) {
              await post(q, {
                kind: 'ai_cost', clientId: req.clientId, reference: `ai:${row!.id}`, memo: `${req.task} on ${result.model}`,
                entries: [
                  { account: ACCOUNTS.aiExpense, direction: 'debit', amount: cost, currency: 'USD_MICRO' },
                  { account: ACCOUNTS.aiPayable, direction: 'credit', amount: cost, currency: 'USD_MICRO' },
                ],
              });
            }
          });
          if (!parsed.success) throw new Error(`The ${req.task} output did not match its format.`);
          return parsed.data;
        } catch (err) {
          if (err instanceof ModelRefusal) {
            await logRequest(db, { ...base, input, status: 'failed', error: `Refused by the model: ${err.message}`, provider: provider.name, model });
            throw err;
          }
          if (!isOutage(err)) {
            if (!(err instanceof Error && err.message.includes('did not match its format'))) {
              await logRequest(db, { ...base, input, status: 'failed', error: errText(err), provider: provider.name, model });
            }
            throw err;
          }
          lastError = err;
          await logRequest(db, { ...base, input, status: 'failed', error: `Provider unavailable, trying backup: ${errText(err)}`, provider: provider.name, model });
        }
      }
      throw lastError;
    },
  };
}

const errText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 2000);

function isOutage(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const name = (err as { name?: string })?.name ?? '';
  return status === 429 || status === 529 || (typeof status === 'number' && status >= 500) || /Connection|Timeout/i.test(name);
}

async function logRequest(db: Db, r: { client_id: string; campaign_id: string | null; task: string; prompt_version: string; input: unknown; status: string; error: string; provider?: string; model?: string }) {
  await db.run(
    'INSERT INTO ai_requests (client_id, campaign_id, task, prompt_version, provider, model, input, status, error) VALUES (?,?,?,?,?,?,?::jsonb,?,?)',
    [r.client_id, r.campaign_id, r.task, r.prompt_version, r.provider ?? null, r.model ?? null, JSON.stringify(r.input), r.status, r.error]);
}
