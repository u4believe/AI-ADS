/**
 * The gate. Every tool call — from an MCP client or from the app's own agents —
 * goes through runTool(). It enforces the rules in section 6 of the design:
 * per-caller tool lists, usage caps, idempotent request IDs, and the append-only log.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db, Q } from './db.ts';
import { usageFor } from './usage.ts';

export const ROLES = ['owner_ui', 'admin', 'developer', 'strategist', 'copywriter', 'critic', 'compliance'] as const;
export type Role = (typeof ROLES)[number];

/** Who is calling. Always built from the login (or local config) — never from a tool input. */
export interface Caller {
  clientId: string;
  role: Role;
}

export interface Platform {
  db: Db;
  /** Where exported PDFs are written. */
  exportDir: string;
  /** Calls allowed per client per hour. */
  callsPerHour: number;
}

export interface ToolContext {
  /** The open transaction for this call. Everything a tool saves commits together or not at all. */
  q: Q;
  caller: Caller;
  exportDir: string;
  callsPerHour: number;
}

/** An expected "no": the message is shown to the model/owner as-is, so write it for them. */
export class Refusal extends Error {}

export interface ToolDef {
  name: string;
  group: 'business' | 'campaign' | 'patterns' | 'compliance_account' | 'open_web';
  description: string;
  /** true = saves something. Changing tools automatically take a request_id. */
  changes: boolean;
  input: z.ZodObject;
  /**
   * Slow outside work (fetching websites) done before the transaction opens, so no database connection is held
   * while waiting on the internet. Its result is handed to run. Not called when a request_id is replayed.
   */
  prefetch?(ctx: ToolContext, input: any): Promise<unknown>;
  run(ctx: ToolContext, input: any, prefetched?: any): Promise<unknown> | unknown;
}

export function defineTool<S extends z.ZodObject, P = undefined>(def: Omit<ToolDef, 'input' | 'run' | 'prefetch'> & {
  input: S;
  prefetch?(ctx: ToolContext, input: z.infer<S>): Promise<P>;
  run(ctx: ToolContext, input: z.infer<S>, prefetched: P): Promise<unknown> | unknown;
}): ToolDef {
  return def;
}

export const REQUEST_ID = z
  .string()
  .min(8)
  .max(100)
  .describe('A unique ID you make up for this one action (a UUID is ideal). Sending the same request_id again returns the first result instead of repeating the action. Use a new one for every new action.');

/** The schema a caller actually sees: changing tools get request_id added. */
export function inputSchemaOf(tool: ToolDef): z.ZodObject {
  return tool.changes ? tool.input.extend({ request_id: REQUEST_ID }) : tool.input;
}

// ---------------------------------------------------------------------------
// Per-caller tool lists (design section 3). Anything not listed is refused.
// ---------------------------------------------------------------------------
const BUSINESS = ['get_business_profile', 'save_interview_answer', 'get_margin_check'];
const PATTERN_READS = ['search_patterns', 'get_pattern', 'check_similarity', 'get_saturation', 'get_policy_lessons'];
const ACCOUNT = ['get_plan_and_usage', 'get_ad_account_setup', 'save_ad_account_id'];
/** Buying on open websites: reading, checking and planning. Committing or moving money is separate (owner, admin). */
const OPEN_WEB_READS = [
  'site_gate_check', 'site_resolve_seller', 'buying_routes_catalog', 'media_plan_build', 'creative_brief_build',
  'tracking_plan_build', 'benchmarks_get', 'open_web_capabilities', 'payment_intent_get',
];
const PIPELINE = [
  'start_campaign', 'get_campaign', 'save_offers', 'save_angles', 'save_hooks', 'save_critic_scores',
  'record_selection', 'save_copy_and_briefs', 'save_tracking_plan', 'get_campaign_package', 'export_package_pdf',
];

/** Tools no agent may ever call, whatever its list says. */
export const NEVER_AGENT = [
  'approve_offer', 'approve_angles', 'add_pattern',
  // What a person verified, and every decision about money: never an agent's.
  'site_record_manual_checks', 'payment_intent_create', 'payment_mark_funded', 'payment_release_milestone', 'payment_refund',
];

export const ALLOWED: Record<Role, readonly string[]> = {
  // get_campaign is added to the design's Strategist list: it cannot write angles without reading the approved offer.
  strategist: [...BUSINESS, 'search_patterns', 'get_campaign', 'save_offers', 'save_angles'],
  // get_business_profile and save_tracking_plan are added to the design's Copywriter list: it writes ads and the tracking plan from the interview.
  copywriter: ['get_business_profile', 'get_campaign', ...PATTERN_READS, 'save_hooks', 'save_copy_and_briefs', 'save_tracking_plan'],
  // search_patterns and get_policy_lessons are added to the design's Critic list: it judges hooks against what the library has learned.
  critic: ['get_campaign', 'check_similarity', 'get_saturation', 'search_patterns', 'get_policy_lessons', 'save_critic_scores'],
  compliance: ['get_campaign', 'check_ad_policy'],
  // You, testing from Claude: every agent's tools, but still none of the owner/admin-only ones.
  developer: [...BUSINESS, ...PIPELINE, ...PATTERN_READS, 'check_ad_policy', ...ACCOUNT, ...OPEN_WEB_READS, 'site_full_report', 'campaign_audit'],
  // The owner's logged-in screen. The only caller that can approve.
  owner_ui: [
    ...BUSINESS, 'start_campaign', 'get_campaign', 'approve_offer', 'approve_angles', 'record_selection',
    'get_campaign_package', 'export_package_pdf', ...ACCOUNT,
    ...OPEN_WEB_READS, 'site_full_report', 'site_record_manual_checks', 'campaign_audit', 'payment_intent_create',
  ],
  admin: [
    'add_pattern', 'search_patterns', 'get_pattern', 'get_policy_lessons',
    // Moving held money: only you, from the back office.
    ...OPEN_WEB_READS, 'site_full_report', 'site_record_manual_checks', 'campaign_audit', 'payment_mark_funded', 'payment_release_milestone', 'payment_refund',
  ],
};

/** Roles driven by a model. These can never be handed an owner/admin-only tool. */
export const MODEL_ROLES: readonly Role[] = ['developer', 'strategist', 'copywriter', 'critic', 'compliance'];

export function isAllowed(role: Role, tool: string): boolean {
  if (MODEL_ROLES.includes(role) && NEVER_AGENT.includes(tool)) return false;
  return ALLOWED[role].includes(tool);
}

// ---------------------------------------------------------------------------

export type ToolOutcome =
  | { ok: true; result: unknown; replayed: boolean }
  | { ok: false; kind: 'refused' | 'error'; message: string; /** Set when the business has no active plan or no AI allowance left. */ cap?: true };

async function log(db: Db, caller: Caller, tool: string, input: unknown, outcome: string, detail: string | null) {
  let inputJson: string;
  try {
    inputJson = JSON.stringify(input ?? null);
    if (inputJson.length > 20_000) inputJson = JSON.stringify({ truncated: inputJson.slice(0, 20_000) });
  } catch {
    inputJson = '"<unserialisable>"';
  }
  await db.run('INSERT INTO call_log (caller_role, client_id, tool, input, outcome, detail) VALUES (?,?,?,?::jsonb,?,?)',
    [caller.role, caller.clientId, tool, inputJson, outcome, detail]);
}

export async function callsInLastHour(q: Q, clientId: string): Promise<number> {
  const row = await q.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM call_log WHERE client_id = ? AND at >= now() - interval '1 hour'", [clientId]);
  return row!.n;
}

export async function runTool(
  platform: Platform,
  tools: ReadonlyMap<string, ToolDef>,
  caller: Caller,
  name: string,
  rawInput: unknown,
): Promise<ToolOutcome> {
  const { db } = platform;
  const refuse = async (message: string, cap?: true): Promise<ToolOutcome> => {
    await log(db, caller, name, rawInput, 'refused', message);
    return { ok: false, kind: 'refused', message, ...(cap ? { cap } : {}) };
  };

  const tool = tools.get(name);
  if (!tool || !isAllowed(caller.role, name)) {
    return refuse(`The tool "${name}" is not available to this caller (${caller.role}).`);
  }
  if (!(await db.one('SELECT 1 FROM businesses WHERE id = ?', [caller.clientId]))) {
    return refuse('This login is not linked to a business on the platform.');
  }
  if ((await callsInLastHour(db, caller.clientId)) >= platform.callsPerHour) {
    return refuse(`Hourly limit reached (${platform.callsPerHour} calls per hour for this business). Try again later.`);
  }
  // The app's agents only work for a business with a paid plan and AI allowance left. (You, testing as developer, are exempt.)
  if (MODEL_ROLES.includes(caller.role) && caller.role !== 'developer') {
    const usage = await usageFor(db, caller.clientId);
    if (!usage.active) return refuse('This business has no active plan. The owner needs to choose a plan and pay before a campaign can be generated.', true);
    if (usage.ai_left_usd_micro <= 0) return refuse('This business has used all of its AI allowance for the current billing period. The owner can upgrade the plan or wait for it to renew.', true);
  }

  const parsed = inputSchemaOf(tool).strict().safeParse(rawInput ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    return refuse(`Invalid input for ${name} — ${problems}`);
  }
  const { request_id, ...input } = parsed.data as Record<string, unknown> & { request_id?: string };

  let inputHash = '';
  if (tool.changes) {
    inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const seen = await db.one<{ input_hash: string; result: unknown }>(
      'SELECT input_hash, result FROM idempotency WHERE client_id = ? AND tool = ? AND request_id = ?', [caller.clientId, name, request_id]);
    if (seen) {
      if (seen.input_hash !== inputHash) {
        return refuse('This request_id was already used for a different action. Use a new request_id for a new action.');
      }
      await log(db, caller, name, rawInput, 'replayed', null);
      return { ok: true, result: seen.result, replayed: true };
    }
  }

  try {
    const prefetched = tool.prefetch
      ? await tool.prefetch({ q: db, caller, exportDir: platform.exportDir, callsPerHour: platform.callsPerHour }, input)
      : undefined;
    const result = await db.tx(async (q) => {
      const value = (await tool.run({ q, caller, exportDir: platform.exportDir, callsPerHour: platform.callsPerHour }, input, prefetched)) ?? null;
      if (tool.changes) {
        await q.run('INSERT INTO idempotency (client_id, tool, request_id, input_hash, result) VALUES (?,?,?,?,?::jsonb)',
          [caller.clientId, name, request_id, inputHash, JSON.stringify(value)]);
      }
      return value;
    });
    await log(db, caller, name, rawInput, 'ok', null);
    return { ok: true, result, replayed: false };
  } catch (err) {
    if (err instanceof Refusal) return refuse(err.message);
    // Internal details go to the log, not to the model.
    await log(db, caller, name, rawInput, 'error', err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    return { ok: false, kind: 'error', message: `${name} failed because of a problem on the server. Nothing was saved. It is safe to retry with the same request_id.` };
  }
}
