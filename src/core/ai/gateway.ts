/**
 * The AI gateway (specification section 4, build step 3). The only path to any model.
 * It picks the model per task, refuses a request over the client's plan cap, logs every
 * request and result with its prompt version, and records the cost to the ledger.
 */
import { z } from 'zod';
import type { Db } from '../db.ts';
import { ACCOUNTS, post } from '../ledger.ts';
import { usageFor } from '../usage.ts';

export type Task = 'scope_guard' | 'offers' | 'angles' | 'hooks' | 'critic' | 'copy' | 'tracking_plan' | 'ad_breakdown' | 'interview_followup' | 'interview_prefill' | 'creative_direction' | 'creative_review' | 'creative_learn' | 'smoke_test';

/**
 * Model per task. Qwen4 Max (through OpenRouter) does the everyday work; the Critic runs on Claude Opus 5.5, so the
 * model that scores the hooks is not the one that wrote them. Model ids with a "/" go to OpenRouter, "claude-…" ids
 * to Anthropic directly. Override any task with AIADS_MODEL_<TASK>, e.g. AIADS_MODEL_HOOKS=claude-opus-5-5.
 */
export const DEFAULT_MODELS: Record<Task, string> = {
  scope_guard: 'qwen/qwen4-max',
  offers: 'qwen/qwen4-max',
  angles: 'qwen/qwen4-max',
  hooks: 'qwen/qwen4-max',
  critic: 'claude-opus-5-5',
  copy: 'qwen/qwen4-max',
  tracking_plan: 'qwen/qwen4-max',
  ad_breakdown: 'qwen/qwen4-max',
  interview_followup: 'qwen/qwen4-max',
  interview_prefill: 'qwen/qwen4-max',
  // The creative studio: Qwen4 Max directs, reviews and learns (it reads images); GPT Image and Muse Video generate
  // (src/core/creative.ts, src/core/ai/media.ts). GPT-6.3 Astra is not used here, not even as an escalation step.
  creative_direction: 'qwen/qwen4-max',
  creative_review: 'qwen/qwen4-max',
  creative_learn: 'qwen/qwen4-max',
  smoke_test: 'claude-haiku-5-5',
};
export const TASKS = Object.keys(DEFAULT_MODELS) as Task[];

/**
 * The escalation ladder: where a task's work goes when the model below fails its checks (wrong format, declined, or
 * the save refused after one retry with the reason), or when the model below's provider is down — one step at a
 * time. Claude Opus 5.5 first; GPT-6.3 Astra for the hardest cases, when Opus fails too.
 * AIADS_ESCALATION_MODELS sets the ladder (comma-separated, lowest first); "none" turns escalation off.
 */
export const DEFAULT_ESCALATION_MODELS = ['claude-opus-5-5', 'openai/gpt-6.3-astra'];

export interface RoutingOptions {
  /** Per-task models; anything not given falls back to AIADS_MODEL_<TASK>, then DEFAULT_MODELS. */
  models?: Partial<Record<Task, string>>;
  /** The escalation ladder, lowest first; null or [] turns escalation off. Defaults to AIADS_ESCALATION_MODELS, then DEFAULT_ESCALATION_MODELS. */
  escalationModels?: string[] | null;
}

export function modelFor(task: Task, opts: RoutingOptions = {}): string {
  return opts.models?.[task] ?? process.env[`AIADS_MODEL_${task.toUpperCase()}`] ?? DEFAULT_MODELS[task];
}

/** The whole ladder, as configured. (AIADS_ESCALATION_MODEL, the older single-model setting, still works.) */
export function escalationModelsFor(opts: RoutingOptions = {}): string[] {
  if (opts.escalationModels !== undefined) return opts.escalationModels ?? [];
  const env = (process.env.AIADS_ESCALATION_MODELS ?? process.env.AIADS_ESCALATION_MODEL)?.trim();
  if (env === undefined || env === '') return DEFAULT_ESCALATION_MODELS;
  if (env.toLowerCase() === 'none') return [];
  return env.split(',').map((m) => m.trim()).filter(Boolean);
}

/** A task's own ladder: the configured one without the task's own model (the Critic, already on Opus, goes straight to Astra). */
/** Tasks that must never reach GPT-6.3 Astra, even when escalating (the owner's choice for the creative studio). */
const NO_ASTRA: Task[] = ['creative_direction', 'creative_review', 'creative_learn'];

export function escalationLadder(task: Task, opts: RoutingOptions = {}): string[] {
  const own = modelFor(task, opts);
  return escalationModelsFor(opts).filter((m) => m !== own && !(NO_ASTRA.includes(task) && /gpt-6\.3-astra/.test(m)));
}

/** Effort per task: thinking depth and token spend. Judgement-heavy stages get more. */
export const EFFORT: Record<Task, 'low' | 'medium' | 'high'> = {
  scope_guard: 'low', smoke_test: 'low', tracking_plan: 'medium', ad_breakdown: 'medium', interview_followup: 'medium', interview_prefill: 'low', creative_direction: 'high', creative_review: 'medium', creative_learn: 'low', offers: 'high', angles: 'high', hooks: 'high', critic: 'high', copy: 'high',
};

/**
 * Price per million tokens in US dollars — which is the same number as micro-dollars per token.
 * Keep in step with Anthropic's and OpenRouter's price lists (OpenRouter: GET https://openrouter.ai/api/v1/models).
 * A model not listed here is refused before it is called, rather than run and logged at zero cost.
 * OpenRouter also reports the actual cost of each request; when it does, that figure is what the ledger records.
 */
export const PRICES: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'qwen/qwen4-max': { input: 1.425, output: 4.275, cacheWrite: 1.78125, cacheRead: 0.07125 },
  'moonshotai/kimi-k3.1-pro': { input: 0.253, output: 8.1, cacheWrite: 0.253, cacheRead: 0.18 },
  // The top of the escalation ladder: OpenAI's GPT-6.3 Astra through OpenRouter (cache writes are billed as input there).
  'openai/gpt-6.3-astra': { input: 8, output: 40, cacheWrite: 8, cacheRead: 0.4 },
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
  /** Pictures for the model to look at with the text (reference images, generated images to review). */
  images?: InputImage[];
  schema: z.ZodType;
  maxTokens: number;
}
export interface InputImage { mime: string; base64: string }
export interface ProviderResult {
  provider: string;
  /** The model that actually answered (a server-side fallback can change it). */
  model: string;
  output: unknown;
  usage: Usage;
  /** What the provider says the request actually cost, in micro-dollars, when it reports it (OpenRouter does). */
  costUsdMicro?: number;
}
export interface Provider {
  name: string;
  /** Whether this provider can run the given model id. */
  serves(model: string): boolean;
  complete(req: ProviderRequest): Promise<ProviderResult>;
}

/** The model declined the request. Not retried on a backup provider: it is an answer, not an outage. */
export class ModelRefusal extends Error {}
/** The client is over its plan's AI allowance, or has no active plan. */
export class CapReached extends Error {}
/** The model answered, but not in the required format. */
export class OutputMismatch extends Error {}

/** Problems with the routing setup: a task or the escalation model that no provider serves, or that has no price. */
export function routingProblems(providers: Provider[], opts: RoutingOptions = {}): string[] {
  const problems: string[] = [];
  const check = (model: string, what: string) => {
    if (!PRICES[model]) problems.push(`${what} uses ${model}, which has no price in PRICES (src/core/ai/gateway.ts).`);
    if (!providers.some((p) => p.serves(model))) {
      problems.push(`${what} uses ${model}, but no provider serves it${model.includes('/') ? ' (set OPENROUTER_API_KEY)' : ' (set ANTHROPIC_API_KEY)'}.`);
    }
  };
  for (const task of TASKS) check(modelFor(task, opts), `Task ${task}`);
  escalationModelsFor(opts).forEach((m, i) => check(m, `Escalation step ${i + 1}`));
  return problems;
}

/** Which model and provider each task uses, for the worker's start-up line and the docs. */
export function describeRouting(providers: Provider[], opts: RoutingOptions = {}): string {
  const where = (model: string) => `${model} (${providers.find((p) => p.serves(model))?.name ?? 'no provider'})`;
  const ladder = escalationModelsFor(opts);
  return [...TASKS.filter((t) => t !== 'smoke_test').map((t) => `  ${t.padEnd(14)}→ ${where(modelFor(t, opts))}`),
    `  ${'escalation'.padEnd(14)}→ ${ladder.length ? ladder.map(where).join(' → ') : 'off'}`].join('\n');
}

export interface Gateway {
  generate<S extends z.ZodType>(req: {
    clientId: string;
    campaignId?: string | null;
    task: Task;
    /** Bump whenever the prompt text changes, so every output can be traced to the prompt that made it. */
    promptVersion: string;
    system: string;
    user: string;
    /** Pictures the model should look at (it must accept image input). */
    images?: InputImage[];
    schema: S;
    maxTokens?: number;
    /** How far up the task's escalation ladder to run: 0 (or false) is the task's own model, 1 the first step up. */
    escalate?: number | boolean;
  }): Promise<z.infer<S>>;
  /** How many steps a task can climb: the models on its ladder that a provider here serves. */
  escalationSteps(task: Task): number;
  /** Whether a task has a premium model to escalate to. */
  canEscalate(task: Task): boolean;
}

/**
 * Each request goes to the first provider that serves its model; further providers that serve the same model are
 * backups, tried in order when one is down (network error, overload, 5xx). If every provider for that model is down,
 * the request moves one step up the escalation ladder, and so on. A refusal or a bad request is never retried
 * elsewhere here: the pipeline decides whether to climb for those.
 */
export function createGateway(db: Db, providers: Provider[], opts: RoutingOptions = {}): Gateway {
  if (!providers.length) throw new Error('The AI gateway needs at least one provider.');
  // A task's ladder, keeping only the steps some provider here can run.
  const ladderOf = (task: Task) => escalationLadder(task, opts).filter((m) => providers.some((p) => p.serves(m)));
  return {
    escalationSteps: (task) => ladderOf(task).length,
    canEscalate: (task) => ladderOf(task).length > 0,
    async generate(req) {
      const ladder = ladderOf(req.task);
      const level = Math.min(Number(req.escalate ?? 0) || 0, ladder.length);
      const chain = [modelFor(req.task, opts), ...ladder];
      const primary = chain[level];
      const base = { client_id: req.clientId, campaign_id: req.campaignId ?? null, task: req.task, prompt_version: req.promptVersion };

      // Every route this request may take, in order: this step's model on each provider that serves it, then each step above it.
      const routes: { provider: Provider; model: string; escalated: boolean }[] = [];
      const add = (model: string, escalated: boolean) => {
        if (!PRICES[model]) throw new Error(`No price for model ${model}. Add it to PRICES before using it.`);
        for (const provider of providers) if (provider.serves(model)) routes.push({ provider, model, escalated });
      };
      chain.slice(level).forEach((model, i) => add(model, level + i > 0));
      if (!routes.length) throw new Error(`No AI provider is set up for ${primary}. Check OPENROUTER_API_KEY / ANTHROPIC_API_KEY.`);

      const usage = await usageFor(db, req.clientId);
      if (!usage.active || usage.ai_left_usd_micro <= 0) {
        await logRequest(db, { ...base, input: { system: req.system, user: req.user, model: primary }, status: 'refused_cap', error: usage.active ? 'AI allowance used up' : 'No active plan' });
        throw new CapReached(usage.active
          ? 'This business has used all of its AI allowance for this billing period.'
          : 'This business has no active plan.');
      }

      const started = Date.now();
      let lastError: unknown;
      // Only an outage moves on to the next route; any other failure has already been thrown below.
      for (const { provider, model, escalated } of routes) {
        const input = { system: req.system, user: req.user, model };
        try {
          const result = await provider.complete({ task: req.task, model, system: req.system, user: req.user, ...(req.images?.length ? { images: req.images } : {}), schema: req.schema, maxTokens: Math.max(req.maxTokens ?? 16000, MIN_TOKENS) });
          const parsed = req.schema.safeParse(result.output);
          const cost = result.costUsdMicro ?? costMicroUsd(PRICES[result.model] ? result.model : model, result.usage);
          // The log row and the ledger entry are written together: no request is ever charged without a record, or recorded without a charge.
          await db.tx(async (q) => {
            const row = await q.one<{ id: number }>(
              `INSERT INTO ai_requests (client_id, campaign_id, task, prompt_version, provider, model, input, output, input_tokens, output_tokens, cost_usd_micro, status, error, latency_ms, escalated)
               VALUES (?,?,?,?,?,?,?::jsonb,?::jsonb,?,?,?,?,?,?,?) RETURNING id`,
              [base.client_id, base.campaign_id, base.task, base.prompt_version, result.provider, result.model, JSON.stringify(input), JSON.stringify(result.output ?? null),
                result.usage.input + result.usage.cacheWrite + result.usage.cacheRead, result.usage.output, cost,
                parsed.success ? 'ok' : 'failed', parsed.success ? null : `Output did not match the schema: ${parsed.error.message.slice(0, 1000)}`, Date.now() - started, escalated]);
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
          if (!parsed.success) throw new OutputMismatch(`The ${req.task} output did not match its format.`);
          return parsed.data;
        } catch (err) {
          if (err instanceof OutputMismatch) throw err; // already logged, with its cost
          if (err instanceof ModelRefusal) {
            await logRequest(db, { ...base, input, status: 'failed', error: `Refused by the model: ${err.message}`, provider: provider.name, model, escalated });
            throw err;
          }
          if (!isOutage(err)) {
            await logRequest(db, { ...base, input, status: 'failed', error: errText(err), provider: provider.name, model, escalated });
            throw err;
          }
          lastError = err;
          await logRequest(db, { ...base, input, status: 'failed', error: `Provider unavailable, trying the next route: ${errText(err)}`, provider: provider.name, model, escalated });
        }
      }
      throw lastError;
    },
  };
}

/** A model's thinking counts toward its limit, so a small one cuts answers off. Only what is used is paid for. */
const MIN_TOKENS = 8000;

const errText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 2000);

function isOutage(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const name = (err as { name?: string })?.name ?? '';
  return status === 429 || status === 529 || (typeof status === 'number' && status >= 500) || /Connection|Timeout/i.test(name);
}

async function logRequest(db: Db, r: { client_id: string; campaign_id: string | null; task: string; prompt_version: string; input: unknown; status: string; error: string; provider?: string; model?: string; escalated?: boolean }) {
  await db.run(
    'INSERT INTO ai_requests (client_id, campaign_id, task, prompt_version, provider, model, input, status, error, escalated) VALUES (?,?,?,?,?,?,?::jsonb,?,?,?)',
    [r.client_id, r.campaign_id, r.task, r.prompt_version, r.provider ?? null, r.model ?? null, JSON.stringify(r.input), r.status, r.error, r.escalated ?? false]);
}
