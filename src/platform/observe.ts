/**
 * Observability for every Craft service:
 * - a request id that follows one request through every service it touches (x-request-id), in every log line;
 * - one-line JSON logs, so Railway's log search can filter by service, request id or level;
 * - errors reported to Sentry when SENTRY_DSN is set (sent over Sentry's plain HTTP API: no extra library);
 * - request counts per minute (total, server errors, slow), saved to the service's own http_stats table, which the
 *   SLI page reads to measure availability and latency.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Db } from '../core/db.ts';

const ctx = new AsyncLocalStorage<{ requestId: string }>();
let serviceName = process.env.CRAFT_SERVICE ?? 'core';
export const setServiceName = (n: string) => { serviceName = n; };
export const instance = () => process.env.RAILWAY_REPLICA_ID ?? `${hostname()}:${process.pid}`;

export const newRequestId = () => randomUUID().replace(/-/g, '').slice(0, 16);
export const requestId = () => ctx.getStore()?.requestId;
/** Runs fn with this request id, so every log line and outgoing call inside it carries it. */
export const withRequest = <T>(id: string | null | undefined, fn: () => T): T =>
  ctx.run({ requestId: id && /^[\w-]{6,64}$/.test(id) ? id : newRequestId() }, fn);

export function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, service: serviceName, request_id: requestId(), msg, ...fields });
  (level === 'error' ? console.error : console.log)(line);
}

// ---- Errors to Sentry -----------------------------------------------------------------------------------------------

function dsn() {
  const raw = process.env.SENTRY_DSN?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const project = u.pathname.replace(/^\//, '');
    return { url: `${u.protocol}//${u.host}/api/${project}/envelope/`, key: u.username, raw };
  } catch { return null; }
}

/** Logs an unexpected error and, with SENTRY_DSN set, reports it to Sentry. Never throws. */
export async function captureError(err: unknown, extra: Record<string, unknown> = {}, fetchImpl: typeof fetch = fetch): Promise<void> {
  const e = err instanceof Error ? err : new Error(String(err));
  log('error', e.message, { error: e.name, stack: e.stack?.split('\n').slice(0, 8).join('\n'), ...extra });
  const d = dsn();
  if (!d) return;
  const eventId = randomUUID().replace(/-/g, '');
  const event = {
    event_id: eventId, timestamp: Date.now() / 1000, platform: 'node', level: 'error',
    environment: process.env.CRAFT_ENV ?? process.env.NODE_ENV ?? 'development', server_name: instance(),
    tags: { service: serviceName, request_id: requestId() ?? 'none' }, extra,
    exception: { values: [{ type: e.name, value: e.message, stacktrace: { frames: (e.stack ?? '').split('\n').slice(1, 30).reverse().map((l) => ({ function: l.trim() })) } }] },
  };
  const body = `${JSON.stringify({ event_id: eventId, dsn: d.raw })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`;
  await fetchImpl(d.url, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${d.key}, sentry_client=craft/1.0` },
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

// ---- Request counts --------------------------------------------------------------------------------------------------

/** A request slower than this counts as slow for the latency SLI. */
export const SLOW_MS = 1500;
const counts = new Map<string, { total: number; errors: number; slow: number; ms: number }>();
const minute = (d = new Date()) => new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString();

/** Counts one answered request. `route` is a group such as "api_v1" or "internal", never a raw path. */
export function recordRequest(route: string, status: number, ms: number) {
  const key = `${minute()}|${route}`;
  const c = counts.get(key) ?? { total: 0, errors: 0, slow: 0, ms: 0 };
  c.total++;
  if (status >= 500) c.errors++;
  if (ms > SLOW_MS) c.slow++;
  c.ms += ms;
  counts.set(key, c);
}

/** Drops the counts gathered so far: for a service with no database (the mobile API; core counts its calls). */
export const discardStats = () => counts.clear();

/** Saves the counts gathered so far to the service's http_stats table (its own schema). */
export async function flushStats(db: Db): Promise<void> {
  const rows = [...counts.entries()];
  counts.clear();
  for (const [key, c] of rows) {
    const [at, route] = key.split('|');
    await db.run(
      `INSERT INTO http_stats (minute, service, instance, route, total, errors, slow, total_ms) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT (minute, service, instance, route) DO UPDATE SET total = http_stats.total + excluded.total, errors = http_stats.errors + excluded.errors,
         slow = http_stats.slow + excluded.slow, total_ms = http_stats.total_ms + excluded.total_ms`,
      [at, serviceName, instance(), route, c.total, c.errors, c.slow, c.ms]).catch(() => {
      // Never lose the counts to a database blip: put them back for the next flush.
      const back = counts.get(key) ?? { total: 0, errors: 0, slow: 0, ms: 0 };
      counts.set(key, { total: back.total + c.total, errors: back.errors + c.errors, slow: back.slow + c.slow, ms: back.ms + c.ms });
    });
  }
}

/** Says this process is alive (for health checks and the SLI page). */
export const heartbeat = (db: Db, what: string, info: Record<string, unknown> = {}) =>
  db.run(`INSERT INTO heartbeats (service, instance, beat_at, info) VALUES (?,?, now(), ?::jsonb)
          ON CONFLICT (service, instance) DO UPDATE SET beat_at = now(), info = excluded.info`, [what, instance(), JSON.stringify(info)]).catch(() => {});

