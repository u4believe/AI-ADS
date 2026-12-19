/**
 * Models served through OpenRouter (Qwen4 Max, Kimi, …): one key, one bill. Model ids contain a "/", e.g. qwen/qwen4-max.
 * The API key stays on the server. Requests go only to hosts that do not store or train on the data
 * (provider.data_collection = "deny") and that support structured output (provider.require_parameters).
 * Docs: https://openrouter.ai/docs/api/reference/overview
 */
import { z } from 'zod';
import { EFFORT, ModelRefusal, type Provider, type ProviderRequest, type ProviderResult } from './gateway.ts';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

type JsonSchema = Record<string, any>;

/** Keywords that strict structured-output implementations commonly reject. Zod still enforces them on the answer. */
const UNSUPPORTED = ['$schema', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems', 'pattern', 'format', 'default'];

/**
 * A Zod schema as a strict JSON schema: every object closed, and every property required. A property that is optional
 * in Zod becomes "required but may be null", and is marked so stripOptionalNulls can turn the null back into "absent".
 */
export function toStrictJsonSchema(schema: z.ZodType): JsonSchema {
  const walk = (node: JsonSchema): JsonSchema => {
    if (!node || typeof node !== 'object') return node;
    const out: JsonSchema = {};
    for (const [k, v] of Object.entries(node)) if (!UNSUPPORTED.includes(k)) out[k] = v;
    if (out.items) out.items = walk(out.items);
    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) if (Array.isArray(out[key])) out[key] = out[key].map(walk);
    if (out.type === 'object' && out.properties) {
      const required = new Set<string>(out.required ?? []);
      const props: JsonSchema = {};
      for (const [name, prop] of Object.entries<JsonSchema>(out.properties)) {
        const p = walk(prop);
        props[name] = required.has(name) ? p : { anyOf: [p, { type: 'null' }], 'x-optional': true };
      }
      out.properties = props;
      out.required = Object.keys(props);
      out.additionalProperties = false;
    }
    return out;
  };
  return walk(z.toJSONSchema(schema, { io: 'input' }) as JsonSchema);
}

/** Removes the nulls the model sent for properties that are optional in the Zod schema. */
export function stripOptionalNulls(value: unknown, schema: JsonSchema): unknown {
  if (Array.isArray(value)) return schema?.items ? value.map((v) => stripOptionalNulls(v, schema.items)) : value;
  if (value && typeof value === 'object' && schema?.properties) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const prop = schema.properties[k];
      if (v === null && prop?.['x-optional']) continue;
      out[k] = prop ? stripOptionalNulls(v, prop['x-optional'] ? prop.anyOf[0] : prop) : v;
    }
    return out;
  }
  return value;
}

/** Parses the model's text as JSON, tolerating a ```json fence around it. */
export function parseJsonText(text: string): unknown {
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text);
  try {
    return JSON.parse(fenced ? fenced[1] : text);
  } catch {
    return { unparseable: text.slice(0, 5000) };
  }
}

/** An HTTP failure with its status, so the gateway can tell an outage (429, 5xx) from a bad request. */
class OpenRouterError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
    this.name = status === undefined ? 'ConnectionError' : 'OpenRouterError';
  }
}

export function openrouterProvider(opts: { apiKey?: string; fetchImpl?: typeof fetch; appName?: string; appUrl?: string } = {}): Provider {
  const apiKey = opts.apiKey ?? process.env.OPENROUTER_API_KEY;
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    name: 'openrouter',
    serves: (model) => Boolean(apiKey) && model.includes('/'),
    async complete(req: ProviderRequest): Promise<ProviderResult> {
      if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set.');
      const schema = toStrictJsonSchema(req.schema);
      const body = {
        model: req.model,
        max_tokens: req.maxTokens,
        messages: [{ role: 'system', content: req.system }, {
          role: 'user',
          // With pictures, the user turn is a list of parts: the text, then each image as a data URL.
          content: req.images?.length
            ? [{ type: 'text', text: req.user }, ...req.images.map((im) => ({ type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.base64}` } }))]
            : req.user,
        }],
        response_format: { type: 'json_schema', json_schema: { name: req.task, strict: true, schema } },
        reasoning: { effort: EFFORT[req.task], exclude: true },
        provider: { data_collection: 'deny', require_parameters: true },
      };
      let res: Response;
      try {
        res = await fetchImpl(ENDPOINT, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'X-OpenRouter-Title': opts.appName ?? process.env.NEXT_PUBLIC_APP_NAME ?? 'Craft',
            ...(opts.appUrl ?? process.env.AIADS_PUBLIC_URL ? { 'HTTP-Referer': (opts.appUrl ?? process.env.AIADS_PUBLIC_URL)! } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10 * 60_000),
        });
      } catch (err) {
        const timedOut = err instanceof Error && err.name === 'TimeoutError';
        throw Object.assign(new OpenRouterError(`OpenRouter ${timedOut ? 'timed out' : 'could not be reached'}: ${err instanceof Error ? err.message : String(err)}`), timedOut ? { name: 'TimeoutError' } : {});
      }

      const text = await res.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* reported below */ }
      if (!res.ok) {
        const message = json?.error?.message ?? text.slice(0, 500);
        if (res.status === 402) throw new OpenRouterError(`The OpenRouter account is out of credits: ${message}`, 402);
        throw new OpenRouterError(`OpenRouter ${res.status}: ${message}`, res.status);
      }
      const choice = json?.choices?.[0];
      if (!choice) throw new OpenRouterError(`OpenRouter returned no answer: ${text.slice(0, 500)}`, 502);
      // A provider error in the middle of generation comes back inside the choice.
      if (choice.error) throw new OpenRouterError(`${req.model} failed: ${choice.error.message ?? 'unknown error'}`, Number(choice.error.code) >= 400 ? Number(choice.error.code) : 502);
      if (choice.finish_reason === 'content_filter' || choice.message?.refusal) {
        throw new ModelRefusal(choice.message?.refusal ?? `${req.model} declined (${choice.native_finish_reason ?? 'content filter'})`);
      }
      if (choice.finish_reason === 'length') throw new Error(`The ${req.task} output was cut off at ${req.maxTokens} tokens.`);

      const raw = parseJsonText(String(choice.message?.content ?? ''));
      const u = json.usage ?? {};
      const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
      const cacheWrite = u.prompt_tokens_details?.cache_write_tokens ?? 0;
      return {
        provider: 'openrouter',
        model: json.model ?? req.model,
        output: stripOptionalNulls(raw, schema),
        usage: { input: Math.max(0, (u.prompt_tokens ?? 0) - cached - cacheWrite), output: u.completion_tokens ?? 0, cacheWrite, cacheRead: cached },
        // OpenRouter reports what it charged, in credits (US dollars).
        ...(typeof u.cost === 'number' ? { costUsdMicro: Math.ceil(u.cost * 1e6) } : {}),
      };
    },
  };
}
