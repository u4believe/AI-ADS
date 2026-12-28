/**
 * What an owner's app can do, as core offers it to the mobile API service (src/services/mobile). Each operation takes
 * the caller's access token and resolves the owner from it here, in core: the mobile service never names a business
 * itself, so even a compromised mobile service cannot act for a business without that owner's token.
 * Data comes back as core holds it; the mobile service shapes it for the app (src/services/mobile/view.ts).
 */
import { randomUUID } from 'node:crypto';
import { AuthError, requestCode } from './auth.ts';
import { refreshTokens, sessionForAccessToken, signInWithCode, signOut } from './apiauth.ts';
import { connections } from './services.ts';
import { answerFollowup, followupState, requestFollowups, skipRemaining } from './followups.ts';
import { questionsFor } from './interview.ts';
import { runTool, type Platform } from './gate.ts';
import { enqueue, latestJob } from './pipeline/jobs.ts';
import { forgetDevice, registerDevice } from './push.ts';
import { TOOLS } from './tools/index.ts';
import { campaignStartBlock, plansEnabled, usageFor } from './usage.ts';
import { serviceClient, ServiceError } from '../platform/internal.ts';
import { parseClient, recordActivity } from './activity.ts';

/** Which app asked, and for which of its routes: for usage measured per client (src/core/activity.ts). */
export interface CallMeta { client?: string | null; route?: string | null }

export interface CoreOps {
  /** One operation. `token` is the app's access token (null for the sign-in operations). */
  call<T = any>(op: string, token: string | null, body?: Record<string, unknown>, meta?: CallMeta): Promise<T>;
}

const RETRYABLE = new Set(['offers', 'angles', 'hooks', 'copy']);
const str = (b: Record<string, unknown>, k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const bad = (message: string, code = 'invalid') => new ServiceError(400, code, message);

type Owner = NonNullable<Awaited<ReturnType<typeof sessionForAccessToken>>>;
type Op = (p: Platform, s: Owner, b: Record<string, unknown>) => Promise<unknown>;
type AuthOp = (p: Platform, b: Record<string, unknown>) => Promise<unknown>;

/** Runs a tool as the owner's own screen (the same gate as the website); a refusal keeps its plain message. */
async function tool<T = any>(p: Platform, s: Owner, name: string, input: Record<string, unknown> = {}): Promise<T> {
  const changes = TOOLS.get(name)?.changes;
  const out = await runTool(p, TOOLS, { clientId: s.clientId, role: 'owner_ui' }, name, changes ? { request_id: randomUUID(), ...input } : input);
  if (out.ok) return out.result as T;
  if (out.cap) throw new ServiceError(402, 'allowance', out.message);
  if (out.kind === 'refused') throw new ServiceError(/^No campaign|not one of this campaign|does not exist/i.test(out.message) ? 404 : 409, 'refused', out.message);
  throw new ServiceError(500, 'error', 'Something went wrong. Please try again.');
}

const AUTH: Record<string, AuthOp> = {
  'auth.code': async (p, b) => { await requestCode(p.db, str(b, 'email')); return { sent: true }; },
  'auth.token': (p, b) => signInWithCode(p.db, str(b, 'email'), str(b, 'code'), str(b, 'device') || null),
  'auth.refresh': (p, b) => { if (!str(b, 'refresh_token')) throw bad('Please sign in again.', 'auth'); return refreshTokens(p.db, str(b, 'refresh_token')); },
};

const OPS: Record<string, Op> = {
  'auth.logout': async (p, s, b) => { await signOut(p.db, str(b, 'access_token')); return { signed_out: true }; },

  me: async (p, s) => {
    const { profile } = await tool(p, s, 'get_business_profile');
    const u = await usageFor(p.db, s.clientId);
    return { user: { id: s.userId, email: s.email }, business: { id: s.clientId, name: s.businessName }, profile,
      plan: { plans_enabled: plansEnabled(), active: u.active, name: u.plan ?? null, ai_left_usd: Math.round(u.ai_left_usd_micro / 10_000) / 100 } };
  },

  interview: async (p, s) => {
    const { profile } = await tool(p, s, 'get_business_profile');
    const requiredDone = questionsFor(profile.business_type).filter((q) => q.required).every((q) => q.key in profile);
    let followups = await followupState(p.db, s.clientId);
    // Once every required question is answered, the first round of follow-ups is asked for, as on the website.
    if (requiredDone && followups.status === 'none' && (await requestFollowups(p.db, s.clientId))) followups = await followupState(p.db, s.clientId);
    return { profile, followups };
  },
  'interview.answer': async (p, s, b) => {
    const raw = b.answer;
    const answer = Array.isArray(raw) ? raw.map((v) => String(v).trim()).filter(Boolean).join(',') : typeof raw === 'number' ? String(raw) : str(b, 'answer');
    if (!answer) throw bad('Please answer before saving, or skip this question.', 'missing');
    await tool(p, s, 'save_interview_answer', { question: str(b, 'question'), answer }).catch((e) => {
      if (e instanceof ServiceError && e.status < 500) throw bad(e.message.replace(/^Invalid input for save_interview_answer — answer: /, ''));
      throw e;
    });
    return { profile: (await tool(p, s, 'get_business_profile')).profile };
  },
  'interview.followup': async (p, s, b) => {
    const skip = b.skip === true;
    const answer = skip ? null : str(b, 'answer');
    if (!skip && !answer) throw bad('Please answer before saving, or skip this question.', 'missing');
    try { await answerFollowup(p.db, s.clientId, Number(b.id), answer); } catch { throw new ServiceError(404, 'not_found', 'That question is no longer available.'); }
    return { saved: true };
  },
  'interview.skip_followups': async (p, s) => { await skipRemaining(p.db, s.clientId); return { skipped: true }; },
  margin: (p, s) => tool(p, s, 'get_margin_check'),

  campaigns: async (p, s) => {
    const rows = await p.db.all<{ id: string; goal: string | null; created_at: Date }>('SELECT id, goal, created_at FROM campaigns WHERE client_id = ? ORDER BY created_at DESC LIMIT 100', [s.clientId]);
    const out = [];
    for (const r of rows) {
      const c = await tool(p, s, 'get_campaign', { campaign_id: r.id });
      out.push({ campaign_id: r.id, goal: r.goal, created_at: r.created_at, stage: c.stage, job_status: (await latestJob(p.db, r.id))?.status ?? null });
    }
    return { campaigns: out };
  },
  'campaigns.start': async (p, s, b) => {
    const blocked = await campaignStartBlock(p.db, s.clientId);
    if (blocked) throw new ServiceError(402, 'plan', blocked);
    const { campaign_id } = await tool<{ campaign_id: string }>(p, s, 'start_campaign', str(b, 'goal') ? { goal: str(b, 'goal') } : {});
    await enqueue(p.db, { clientId: s.clientId, campaignId: campaign_id, stage: 'offers' });
    return { campaign_id };
  },
  campaign: async (p, s, b) => {
    const c = await tool(p, s, 'get_campaign', { campaign_id: str(b, 'id') });
    return { campaign: c, job: await latestJob(p.db, str(b, 'id')) ?? null };
  },
  'campaign.offer': async (p, s, b) => {
    const edits: Record<string, unknown> = {};
    for (const k of ['title', 'what_customer_gets'] as const) if (str(b, k)) edits[k] = str(b, k);
    for (const k of ['price_ngn', 'extra_cost_ngn'] as const) if (typeof b[k] === 'number') edits[k] = Math.round(b[k] as number);
    await tool(p, s, 'approve_offer', { campaign_id: str(b, 'id'), offer_id: str(b, 'offer_id'), ...(Object.keys(edits).length ? { edits } : {}) });
    await enqueue(p.db, { clientId: s.clientId, campaignId: str(b, 'id'), stage: 'angles' });
    return { next: 'angles' };
  },
  'campaign.angles': async (p, s, b) => {
    if (!Array.isArray(b.angle_ids) || b.angle_ids.length !== 3) throw bad('Choose exactly three angles.');
    await tool(p, s, 'approve_angles', { campaign_id: str(b, 'id'), angle_ids: b.angle_ids.map(String) });
    await enqueue(p.db, { clientId: s.clientId, campaignId: str(b, 'id'), stage: 'hooks' });
    return { next: 'hooks' };
  },
  'campaign.star': async (p, s, b) => {
    await tool(p, s, 'record_selection', { campaign_id: str(b, 'id'), hook_id: str(b, 'hook_id'), selected: b.selected === true });
    return { saved: true };
  },
  'campaign.ads': async (p, s, b) => {
    const c = await tool(p, s, 'get_campaign', { campaign_id: str(b, 'id') });
    if (!c.hooks.some((h: { selected: boolean }) => h.selected)) throw new ServiceError(409, 'refused', 'Star at least one hook first.');
    await enqueue(p.db, { clientId: s.clientId, campaignId: str(b, 'id'), stage: 'copy' });
    return { next: 'copy' };
  },
  'campaign.retry': async (p, s, b) => {
    const stage = str(b, 'stage');
    if (!RETRYABLE.has(stage)) throw bad('That step cannot be run again.');
    await tool(p, s, 'get_campaign', { campaign_id: str(b, 'id') });   // the campaign must be this business's
    await enqueue(p.db, { clientId: s.clientId, campaignId: str(b, 'id'), stage: stage as 'offers' });
    return { queued: stage };
  },
  'campaign.package': (p, s, b) => tool(p, s, 'get_campaign_package', { campaign_id: str(b, 'id') }),

  results: async (p, s) => {
    const accounts = (await connections().list(s.clientId)).map(({ platform, label, status, account_name, currency, last_synced_at, ends_soon }) => ({ platform, label, status, account_name, currency, last_synced_at, ends_soon }));
    return { accounts, ads: await connections().results(s.clientId) };
  },

  'push.register': async (p, s, b) => {
    const platform = str(b, 'platform') || 'android';
    if (platform !== 'android' && platform !== 'ios') throw bad('Unknown platform.');
    await registerDevice(p.db, s.userId, str(b, 'token'), platform, s.family).catch((e) => { throw bad(e.message); });
    return { registered: true };
  },
  'push.forget': async (p, s, b) => { await forgetDevice(p.db, s.userId, str(b, 'token')); return { removed: true }; },
  // The app tells which screen the owner opened (counted with the other usage, below).
  'usage.screen': async () => ({ counted: true }),
};

export const OP_NAMES = [...Object.keys(AUTH), ...Object.keys(OPS)];

/** Core's operations in this process. */
export function localCoreOps(p: Platform): CoreOps {
  return {
    async call(op, token, body = {}, meta = {}) {
      const started = Date.now();
      const { client, version } = parseClient(meta.client, 'unknown');
      const count = (status: number, s?: { userId: string; clientId: string }) => recordActivity({
        client, version, status, ms: Date.now() - started, userId: s?.userId, businessId: s?.clientId,
        screen: op === 'usage.screen' ? String(body.screen ?? 'unknown').slice(0, 60) : `api ${meta.route ?? op}`,
      });
      if (AUTH[op]) {
        try { const out = await AUTH[op](p, body) as any; count(200); return out; } catch (e) {
          count(e instanceof ServiceError || e instanceof AuthError ? 400 : 500);
          if (e instanceof AuthError) throw new ServiceError(400, 'auth', e.message);
          throw e;
        }
      }
      const fn = OPS[op];
      if (!fn) throw new ServiceError(404, 'not_found', 'Not found.');
      const s = await sessionForAccessToken(p.db, token);
      if (!s) throw new ServiceError(401, 'unauthorized', 'Please sign in again.');
      try {
        const out = await fn(p, s, { ...body, ...(op === 'auth.logout' ? { access_token: token } : {}) });
        count(200, s);
        return out as any;
      } catch (e) {
        count(e instanceof ServiceError ? e.status : 500, s);
        throw e;
      }
    },
  };
}

/** Core's operations over the private network (the mobile service, with CORE_URL set). */
export function httpCoreOps(base: string, fetchImpl?: typeof fetch): CoreOps {
  const call = serviceClient(base, 'mobile', fetchImpl);
  return { call: (op, token, body = {}, meta = {}) => call('POST', '/api/internal/ops', { op, token, body, meta }) };
}
