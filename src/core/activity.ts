/**
 * How owners use Craft, measured apart for the web app and the mobile app: traffic and speed per screen, active users
 * per day, the screens they open most, and the businesses that come back most. Counted in memory and saved once a
 * minute as totals, so it adds almost nothing to the load.
 *
 * Privacy (Nigeria's Data Protection Act): first-party only; Craft's own user and business ids, the client and app
 * version, the screen and the day; no IP addresses, devices or anything owners type; daily rows kept 13 months, then
 * only monthly totals; removed with "Delete my data"; seen only by admins.
 */
import type { Db, Q } from './db.ts';
import { SLOW_MS } from '../platform/observe.ts';

export type Client = 'web' | 'android' | 'ios' | 'unknown';

/** "android/0.1.0" (the app's x-craft-client header) → client and version. */
export function parseClient(header: string | null | undefined, fallback: Client = 'unknown'): { client: Client; version: string | null } {
  const m = /^(web|android|ios)(?:\/([\w.\-]{1,20}))?$/i.exec(String(header ?? '').trim());
  return m ? { client: m[1].toLowerCase() as Client, version: m[2] ?? null } : { client: fallback, version: null };
}

/** A path or screen name without ids or query, so screens add up: /campaigns/cmp_1a2b/studio → /campaigns/:id/studio. */
export function screenName(raw: string): string {
  const path = String(raw).split('?')[0].slice(0, 200);
  return path.split('/').map((seg) => (/^(\d+|[a-z]{2,6}_[A-Za-z0-9]{6,}|[0-9a-f-]{16,}|\{\w+\})$/i.test(seg) ? ':id' : seg)).join('/').slice(0, 120) || '/';
}

interface Hit { client: Client; screen: string; status: number; ms: number; userId?: string | null; businessId?: string | null; version?: string | null }

const hourly = new Map<string, { views: number; errors: number; slow: number; ms: number }>();
const daily = new Map<string, { businessId: string | null; version: string | null; views: number }>();
const hourOf = (d = new Date()) => new Date(Math.floor(d.getTime() / 3_600_000) * 3_600_000).toISOString();
const dayOf = (d = new Date()) => d.toISOString().slice(0, 10);

/** Counts one screen view or request. */
export function recordActivity(h: Hit) {
  const screen = screenName(h.screen);
  const k = `${hourOf()}|${h.client}|${screen}`;
  const c = hourly.get(k) ?? { views: 0, errors: 0, slow: 0, ms: 0 };
  c.views++;
  if (h.status >= 500) c.errors++;
  if (h.ms > SLOW_MS) c.slow++;
  c.ms += Math.max(0, Math.round(h.ms));
  hourly.set(k, c);
  if (h.userId) {
    const dk = `${dayOf()}|${h.client}|${h.userId}`;
    const d = daily.get(dk) ?? { businessId: h.businessId ?? null, version: null, views: 0 };
    d.views++;
    if (h.version) d.version = h.version;
    daily.set(dk, d);
  }
}

/** Saves what has been counted so far. Counts that fail to save are kept for the next try. */
export async function flushActivity(db: Db): Promise<void> {
  const hours = [...hourly.entries()];
  const days = [...daily.entries()];
  hourly.clear();
  daily.clear();
  for (const [k, c] of hours) {
    const [hour, client, screen] = k.split('|');
    await db.run(`INSERT INTO usage_hourly (hour, client, screen, views, errors, slow, total_ms) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (hour, client, screen) DO UPDATE SET views = usage_hourly.views + excluded.views, errors = usage_hourly.errors + excluded.errors,
        slow = usage_hourly.slow + excluded.slow, total_ms = usage_hourly.total_ms + excluded.total_ms`, [hour, client, screen, c.views, c.errors, c.slow, c.ms])
      .catch(() => { const b = hourly.get(k) ?? { views: 0, errors: 0, slow: 0, ms: 0 }; hourly.set(k, { views: b.views + c.views, errors: b.errors + c.errors, slow: b.slow + c.slow, ms: b.ms + c.ms }); });
  }
  for (const [k, d] of days) {
    const [day, client, userId] = k.split('|');
    await db.run(`INSERT INTO usage_daily (day, client, user_id, business_id, version, views) VALUES (?,?,?,?,?,?)
      ON CONFLICT (day, client, user_id) DO UPDATE SET views = usage_daily.views + excluded.views, version = COALESCE(excluded.version, usage_daily.version),
        business_id = COALESCE(excluded.business_id, usage_daily.business_id)`, [day, client, userId, d.businessId, d.version, d.views])
      .catch(() => { const b = daily.get(k); daily.set(k, { ...d, views: d.views + (b?.views ?? 0) }); });
  }
}

/** Daily rows older than 13 months become monthly totals per business; hourly totals are kept 13 months. */
export async function pruneActivity(db: Db): Promise<void> {
  await db.tx(async (q) => {
    await q.run(`INSERT INTO usage_monthly (month, client, business_id, active_days, views)
      SELECT date_trunc('month', day)::date, client, business_id, COUNT(DISTINCT day)::int, SUM(views)::int FROM usage_daily
       WHERE day < (current_date - interval '13 months') AND business_id IS NOT NULL GROUP BY 1, 2, 3
      ON CONFLICT (month, client, business_id) DO UPDATE SET active_days = usage_monthly.active_days + excluded.active_days, views = usage_monthly.views + excluded.views`);
    await q.run("DELETE FROM usage_daily WHERE day < (current_date - interval '13 months')");
    await q.run("DELETE FROM usage_hourly WHERE hour < (now() - interval '13 months')");
  });
}

/** "Delete my data": the owner's own usage rows (totals per screen hold no user and stay). */
export async function forgetActivity(q: Q, userId: string, businessIds: string[]): Promise<void> {
  await q.run('DELETE FROM usage_daily WHERE user_id = ?', [userId]);
  for (const b of businessIds) await q.run('DELETE FROM usage_monthly WHERE business_id = ?', [b]);
}

export interface ClientUsage {
  client: string; dau: number; wau: number; mau: number; returning_pct: number | null;
  views_7d: number; error_pct: number | null; avg_ms: number | null; slow_pct: number | null;
  /** What owners open: pages on the web, screens in the app. */
  top_screens: { screen: string; views: number; avg_ms: number | null }[];
  /** The app's calls to the API, busiest first, with their speed and errors. */
  top_endpoints: { screen: string; views: number; avg_ms: number | null; error_pct: number | null }[];
  versions: { version: string; users: number }[];
}

/** The back office's usage page: each client on its own, then the businesses that use Craft most. */
export async function usageReport(db: Db): Promise<{ clients: ClientUsage[]; businesses: { business_id: string; name: string | null; clients: string; active_days: number; views: number; last_day: string }[]; daily: { day: string; client: string; users: number }[] }> {
  const clients = (await db.all<{ client: string }>("SELECT DISTINCT client FROM usage_hourly WHERE hour > now() - interval '30 days' UNION SELECT DISTINCT client FROM usage_daily WHERE day > current_date - 30")).map((r) => r.client).sort();
  const out: ClientUsage[] = [];
  for (const client of clients) {
    const a = await db.one<{ dau: number; wau: number; mau: number; last_week: number; back: number }>(
      `SELECT COUNT(DISTINCT user_id) FILTER (WHERE day = current_date)::int AS dau,
              COUNT(DISTINCT user_id) FILTER (WHERE day > current_date - 7)::int AS wau,
              COUNT(DISTINCT user_id) FILTER (WHERE day > current_date - 30)::int AS mau,
              COUNT(DISTINCT user_id) FILTER (WHERE day BETWEEN current_date - 13 AND current_date - 7)::int AS last_week,
              COUNT(DISTINCT user_id) FILTER (WHERE day > current_date - 7 AND user_id IN (SELECT user_id FROM usage_daily d2 WHERE d2.client = usage_daily.client AND d2.day BETWEEN current_date - 13 AND current_date - 7))::int AS back
         FROM usage_daily WHERE client = ?`, [client]);
    const t = await db.one<{ views: number; errors: number; slow: number; ms: number }>(
      "SELECT COALESCE(SUM(views), 0)::int AS views, COALESCE(SUM(errors), 0)::int AS errors, COALESCE(SUM(slow), 0)::int AS slow, COALESCE(SUM(total_ms), 0)::bigint AS ms FROM usage_hourly WHERE client = ? AND hour > now() - interval '7 days'", [client]);
    const top = await db.all<{ screen: string; views: number; ms: number }>(
      "SELECT screen, SUM(views)::int AS views, SUM(total_ms)::bigint AS ms FROM usage_hourly WHERE client = ? AND hour > now() - interval '7 days' AND screen NOT LIKE 'api %' GROUP BY screen ORDER BY SUM(views) DESC LIMIT 10", [client]);
    const api = await db.all<{ screen: string; views: number; ms: number; errors: number }>(
      "SELECT substr(screen, 5) AS screen, SUM(views)::int AS views, SUM(total_ms)::bigint AS ms, SUM(errors)::int AS errors FROM usage_hourly WHERE client = ? AND hour > now() - interval '7 days' AND screen LIKE 'api %' GROUP BY screen ORDER BY SUM(views) DESC LIMIT 10", [client]);
    const versions = await db.all<{ version: string; users: number }>(
      "SELECT version, COUNT(DISTINCT user_id)::int AS users FROM usage_daily WHERE client = ? AND day > current_date - 7 AND version IS NOT NULL GROUP BY version ORDER BY 2 DESC LIMIT 5", [client]);
    const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
    out.push({
      client, dau: a!.dau, wau: a!.wau, mau: a!.mau, returning_pct: pct(a!.back, a!.last_week),
      views_7d: t!.views, error_pct: pct(t!.errors, t!.views), avg_ms: t!.views ? Math.round(Number(t!.ms) / t!.views) : null, slow_pct: pct(t!.slow, t!.views),
      top_screens: top.map((s) => ({ screen: s.screen, views: s.views, avg_ms: s.views ? Math.round(Number(s.ms) / s.views) : null })),
      top_endpoints: api.map((s) => ({ screen: s.screen, views: s.views, avg_ms: s.views ? Math.round(Number(s.ms) / s.views) : null, error_pct: pct(s.errors, s.views) })), versions,
    });
  }
  const businesses = await db.all<any>(
    `SELECT d.business_id, b.name, string_agg(DISTINCT d.client, ', ') AS clients, COUNT(DISTINCT d.day)::int AS active_days, SUM(d.views)::int AS views, MAX(d.day)::text AS last_day
       FROM usage_daily d LEFT JOIN businesses b ON b.id = d.business_id WHERE d.day > current_date - 30 AND d.business_id IS NOT NULL
      GROUP BY d.business_id, b.name ORDER BY COUNT(DISTINCT d.day) DESC, SUM(d.views) DESC LIMIT 25`);
  const days = await db.all<{ day: string; client: string; users: number }>(
    "SELECT day::text, client, COUNT(DISTINCT user_id)::int AS users FROM usage_daily WHERE day > current_date - 30 GROUP BY day, client ORDER BY day");
  return { clients: out, businesses, daily: days };
}
