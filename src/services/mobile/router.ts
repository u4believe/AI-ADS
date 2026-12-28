/**
 * The mobile API (/api/v1), as the app sees it: each route signs the caller in from "Authorization: Bearer …", asks core
 * for the data (src/core/ownerops.ts) and shapes it for the app (src/services/mobile/view.ts). The same router serves the
 * mobile service and, in one-process mode, the web app's /api/v1 routes.
 * The shapes are the app's contract (./contract.ts): add fields freely, never rename or remove one an app relies on.
 */
import { missingRequired } from '../../core/interview.ts';
import { campaignView, interviewQuestions, packageSections } from './view.ts';
import type { CoreOps } from '../../core/ownerops.ts';
import { ServiceError } from '../../platform/internal.ts';

export const API_VERSION = 1;

export interface MobileRequest { method: string; path: string; headers: Record<string, string | string[] | undefined>; body: string }
export interface MobileResponse { status: number; body: unknown }

const bearer = (h: MobileRequest['headers']) => {
  const m = /^Bearer\s+(\S+)$/i.exec(String(h.authorization ?? ''));
  return m ? m[1] : null;
};

function parse(raw: string): Record<string, unknown> {
  if (raw.length > 65_536) throw new ServiceError(413, 'too_large', 'That request is too large.');
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* falls through */ }
  throw new ServiceError(400, 'bad_json', 'The request body must be a JSON object.');
}

type Handler = (core: CoreOps, token: string | null, body: Record<string, unknown>, params: Record<string, string>) => Promise<MobileResponse | unknown>;

const ROUTES: [string, RegExp, Handler, string][] = [];
/** Every route as "METHOD /api/v1/path/{param}", for checking the written contract covers them all. */
export const ROUTE_LIST: string[] = [];
const on = (method: string, pattern: string, h: Handler) => {
  ROUTE_LIST.push(`${method} /api/v1${pattern.replace(/:(\w+)/g, '{$1}')}`);
  ROUTES.push([method, new RegExp(`^/api/v1${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), h, `${method} ${pattern.replace(/:(\w+)/g, '{$1}')}`]);
};

on('POST', '/auth/code', (c, _t, b) => c.call('auth.code', null, b));
on('POST', '/auth/token', (c, _t, b) => c.call('auth.token', null, b));
on('POST', '/auth/refresh', (c, _t, b) => c.call('auth.refresh', null, b));
on('POST', '/auth/logout', async (c, t) => (t ? c.call('auth.logout', t).catch(() => ({ signed_out: true })) : { signed_out: true }));

on('GET', '/me', async (c, t) => {
  const r = await c.call('me', t);
  return {
    api_version: API_VERSION, user: r.user,
    business: { id: r.business.id, name: r.profile.business_name ?? r.business.name, type: r.profile.business_type ?? null },
    interview: { missing_required: missingRequired(r.profile) }, plan: r.plan,
  };
});
on('GET', '/interview', async (c, t) => {
  const r = await c.call('interview', t);
  const questions = interviewQuestions(r.profile);
  return { questions, required_done: questions.filter((q) => q.required).every((q) => q.answered), followups: r.followups };
});
on('POST', '/interview/answers', async (c, t, b) => ({ saved: true, questions: interviewQuestions((await c.call('interview.answer', t, b)).profile) }));
on('POST', '/interview/followups/skip', (c, t) => c.call('interview.skip_followups', t));
on('POST', '/interview/followups/:id', (c, t, b, p) => c.call('interview.followup', t, { ...b, id: Number(p.id) }));
on('GET', '/margin', (c, t) => c.call('margin', t));

on('GET', '/campaigns', (c, t) => c.call('campaigns', t));
on('POST', '/campaigns', async (c, t, b) => ({ status: 201, body: await c.call('campaigns.start', t, b) }));
on('GET', '/campaigns/:id', async (c, t, _b, p) => { const r = await c.call('campaign', t, { id: p.id }); return campaignView(r.campaign, r.job ?? undefined); });
on('POST', '/campaigns/:id/offer', (c, t, b, p) => c.call('campaign.offer', t, { ...b, id: p.id }));
on('POST', '/campaigns/:id/angles', (c, t, b, p) => c.call('campaign.angles', t, { ...b, id: p.id }));
on('POST', '/campaigns/:id/hooks/:hookId', (c, t, b, p) => c.call('campaign.star', t, { ...b, id: p.id, hook_id: p.hookId }));
on('POST', '/campaigns/:id/ads', (c, t, _b, p) => c.call('campaign.ads', t, { id: p.id }));
on('POST', '/campaigns/:id/retry', (c, t, b, p) => c.call('campaign.retry', t, { ...b, id: p.id }));
on('GET', '/campaigns/:id/package', async (c, t, _b, p) => packageSections(await c.call('campaign.package', t, { id: p.id })));

on('GET', '/results', async (c, t) => {
  const r = await c.call('results', t);
  return {
    accounts: r.accounts,
    ads: r.ads.map((a: any) => {
      const spend = Number(a.spend_micro) / 1_000_000;
      return { platform: a.platform, ad_id: a.ad_id, ad_name: a.ad_name, spend: Math.round(spend * 100) / 100, impressions: Number(a.impressions), clicks: Number(a.clicks),
        results: Number(a.results), cost_per_result: a.results > 0 ? Math.round((spend / a.results) * 100) / 100 : null };
    }),
  };
});
on('POST', '/push/devices', (c, t, b) => c.call('push.register', t, b));
on('DELETE', '/push/devices', (c, t, b) => c.call('push.forget', t, b));
/** The app says which screen the owner opened: { screen: "Home" }. For usage measured per app; nothing else is sent. */
on('POST', '/usage/screens', (c, t, b) => c.call('usage.screen', t, { screen: String(b.screen ?? '').replace(/[^\w .-]/g, '').slice(0, 60) || 'unknown' }));

/** Answers one /api/v1 request. Refusals carry a message the app shows as it stands. */
export async function handleMobile(core: CoreOps, req: MobileRequest): Promise<MobileResponse> {
  try {
    for (const [method, re, h, name] of ROUTES) {
      const m = re.exec(req.path);
      if (!m || method !== req.method) continue;
      // Every call to core says which app asked and for which route, so usage is measured per client.
      const meta = { client: String(req.headers['x-craft-client'] ?? ''), route: name };
      const withMeta: CoreOps = { call: (op, t, b, _m) => core.call(op, t, b, meta) };
      const out = await h(withMeta, bearer(req.headers), parse(req.body), Object.fromEntries(Object.entries(m.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)])));
      return out && typeof out === 'object' && 'status' in out && 'body' in out ? (out as MobileResponse) : { status: 200, body: out };
    }
    return { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } } };
  } catch (err) {
    if (err instanceof ServiceError) return { status: err.status, body: { error: { code: err.code, message: err.message } } };
    throw err;
  }
}
