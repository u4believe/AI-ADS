/** Core's SLIs, from its own tables, plus billing's and media's through their contracts: one list for the back office. */
import type { Db } from './db.ts';
import { billing, connections, media } from './services.ts';
import { commonSlis, pct, sli, type Sli } from '../platform/slo.ts';
import { bus, MemoryBus } from '../platform/bus.ts';

const CAMPAIGN_STAGES = `{offers,angles,hooks,copy}`;

export async function coreSlis(db: Db): Promise<Sli[]> {
  const steps = await db.one<{ done: number; failed: number; p95: number | null }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'done')::int AS done,
            -- A step refused for the owner's own reasons (no allowance, nothing to write) is not a failure of Craft.
            COUNT(*) FILTER (WHERE status = 'failed' AND error NOT LIKE 'CapReached%' AND error NOT LIKE 'StageFailure%')::int AS failed,
            (PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM updated_at - created_at)) FILTER (WHERE status = 'done'))::int AS p95
       FROM jobs WHERE stage = ANY (?::text[]) AND created_at > now() - interval '7 days'`, [CAMPAIGN_STAGES]);
  const login = await db.one<{ sent: number; failed: number }>(
    "SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed FROM email_log WHERE kind = 'login_code' AND created_at > now() - interval '7 days'");
  const pubs = await db.one<{ done: number; failed: number }>(
    "SELECT COUNT(*) FILTER (WHERE status = 'done')::int AS done, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed FROM publications WHERE created_at > now() - interval '30 days'");
  const push = await db.one<{ sent: number; failed: number }>(
    "SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed FROM push_log WHERE created_at > now() - interval '7 days'");
  const dead = await deadLetters();
  // The web app and the mobile app measured apart, from their own usage counts.
  const perClient = await db.all<{ client: string; views: number; errors: number; slow: number }>(
    "SELECT client, SUM(views)::int AS views, SUM(errors)::int AS errors, SUM(slow)::int AS slow FROM usage_hourly WHERE hour > now() - interval '7 days' AND client IN ('web', 'android', 'ios') GROUP BY client");
  const clientSlis = perClient.flatMap((c) => {
    const label = c.client === 'web' ? 'Web app' : c.client === 'android' ? 'Android app' : 'iPhone app';
    return [
      sli({ key: `${c.client}.availability`, service: c.client, name: `${label}: views and calls without a server error`, why: `${label} fails for owners.`, value: pct(c.views - c.errors, c.views), unit: '%', target: 99.5, kind: 'min', window: '7 days', sample: c.views }),
      sli({ key: `${c.client}.speed`, service: c.client, name: `${label}: answered or loaded within 1.5 s`, why: `${label} feels slow.`, value: pct(c.views - c.slow, c.views), unit: '%', target: 95, kind: 'min', window: '7 days', sample: c.views }),
    ];
  });
  return [
    ...(await commonSlis(db, 'core', { worker: 'core' })),
    sli({ key: 'core.login_email', service: 'core', name: 'Login codes emailed without an error', why: 'Owners cannot sign in.', value: pct(login!.sent, login!.sent + login!.failed), unit: '%', target: 99, kind: 'min', window: '7 days', sample: login!.sent + login!.failed }),
    sli({ key: 'core.steps_succeed', service: 'core', name: 'Campaign steps that finish', why: 'Offers, angles, hooks or ads never arrive.', value: pct(steps!.done, steps!.done + steps!.failed), unit: '%', target: 99, kind: 'min', window: '7 days', sample: steps!.done + steps!.failed }),
    sli({ key: 'core.steps_p95', service: 'core', name: 'Campaign step, from asking to done (95% within)', why: 'Owners wait too long for each step.', value: steps!.p95, unit: 's', target: 120, kind: 'max', window: '7 days', sample: steps!.done }),
    sli({ key: 'core.publish', service: 'core', name: 'Publishes to ad accounts that succeed', why: 'Ads do not reach Meta, TikTok or Google.', value: pct(pubs!.done, pubs!.done + pubs!.failed), unit: '%', target: 98, kind: 'min', window: '30 days', sample: pubs!.done + pubs!.failed }),
    sli({ key: 'core.push', service: 'core', name: 'Push notifications delivered to Firebase', why: 'Owners are not told a step is ready.', value: pct(push!.sent, push!.sent + push!.failed), unit: '%', target: 98, kind: 'min', window: '7 days', sample: push!.sent + push!.failed }),
    ...clientSlis,
    sli({ key: 'events.dead_letters', service: 'events', name: 'Events that failed every retry', why: 'A cost, reminder or deletion did not happen.', value: dead, unit: 'count', target: 0, kind: 'max', window: 'all time', sample: null }),
  ];
}

async function deadLetters(): Promise<number | null> {
  const b = bus();
  if (b instanceof MemoryBus) return b.dead.length;
  try {
    const { createClient } = await import('redis');
    const c = createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 2000, reconnectStrategy: false } });
    c.on('error', () => {});
    await c.connect();
    const n = await c.xLen('craft:events:dead');
    await c.quit();
    return n;
  } catch { return null; }
}

/** Every service's SLIs. A service that cannot be reached shows as one failed SLI instead of breaking the page. */
export async function allSlis(db: Db): Promise<Sli[]> {
  const reach = async (service: string, f: () => Promise<Sli[]>): Promise<Sli[]> => {
    try { return await f(); } catch {
      return [sli({ key: `${service}.reachable`, service, name: 'Service answers', why: 'Everything this service does stops.', value: 0, unit: '%', target: 100, kind: 'min', window: 'now', sample: null })];
    }
  };
  return [...(await coreSlis(db)), ...(await reach('billing', () => billing().slis())), ...(await reach('media', () => media().slis())), ...(await reach('connections', () => connections().slis()))];
}
