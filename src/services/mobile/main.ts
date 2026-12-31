/**
 * The mobile API service: the Android (and later iOS) app's own backend, owned by the mobile team and deployed on its
 * own. It keeps no data: it signs the app in and answers through core's operations (CORE_URL, over signed calls), and
 * shapes the answers for the app. Run with: npm run mobile-api (PORT, CORE_URL, CRAFT_SERVICE_SECRET).
 * Without CORE_URL (a developer's machine) it runs core's operations in its own process.
 */
import { createServer, type Server } from 'node:http';
import { migrateAll } from '../../core/services.ts';
import { openDb } from '../../core/db.ts';
import { openPlatform } from '../../core/platform.ts';
import { httpCoreOps, localCoreOps, type CoreOps } from '../../core/ownerops.ts';
import { captureError, discardStats, flushStats, recordRequest, requestId, setServiceName, withRequest } from '../../platform/observe.ts';
import { stopOnSignal } from '../../platform/runner.ts';
import { handleMobile } from './router.ts';

/** Sign-in requests per address per minute: enough for a person, not for a script guessing codes. */
const AUTH_PER_MINUTE = 10;
const hits = new Map<string, { minute: number; n: number }>();
function limited(ip: string): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  const h = hits.get(ip);
  if (!h || h.minute !== minute) { hits.set(ip, { minute, n: 1 }); if (hits.size > 50_000) hits.clear(); return false; }
  return ++h.n > AUTH_PER_MINUTE;
}

export function startMobileServer(core: CoreOps, port: number): Server {
  const server = createServer((req, res) => withRequest(String(req.headers['x-request-id'] ?? ''), async () => {
    const started = Date.now();
    const path = new URL(req.url ?? '/', 'http://mobile').pathname;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-request-id': requestId() ?? '' });
      res.end(JSON.stringify(body));
      if (path !== '/health') recordRequest('api_v1', status, Date.now() - started);
    };
    if (path === '/health') return send(200, { ok: true, service: 'mobile' });
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    if (path.startsWith('/api/v1/auth/') && limited(ip)) return send(429, { error: { code: 'slow_down', message: 'Too many tries. Wait a minute and try again.' } });
    const parts: Buffer[] = [];
    let size = 0;
    for await (const c of req) { size += (c as Buffer).length; if (size > 65_536) return send(413, { error: { code: 'too_large', message: 'That request is too large.' } }); parts.push(c as Buffer); }
    try {
      const r = await handleMobile(core, { method: req.method ?? 'GET', path, headers: req.headers, body: Buffer.concat(parts).toString('utf8') });
      send(r.status, r.body);
    } catch (err) {
      await captureError(err, { route: path });
      send(500, { error: { code: 'error', message: 'Something went wrong. Please try again.' } });
    }
  }));
  server.listen(port);
  return server;
}

if (import.meta.main) {
  setServiceName('mobile');
  let core: CoreOps;
  if (process.env.CORE_URL) {
    core = httpCoreOps(process.env.CORE_URL);
    // No database of its own: core counts these requests as they reach it, so the local counts are dropped.
    setInterval(discardStats, 60_000).unref();
  } else {
    const db = openDb();
    await migrateAll(db);
    core = localCoreOps(openPlatform(db));
    const { flushActivity } = await import('../../core/activity.ts');
    setInterval(() => { void flushStats(db); void flushActivity(db); }, 60_000).unref();
  }
  const port = Number(process.env.PORT ?? 4300);
  stopOnSignal('mobile api', { server: startMobileServer(core, port) });
  console.log(`mobile api: listening on ${port}${process.env.CORE_URL ? `, core at ${process.env.CORE_URL}` : ' (core runs in this process)'}`);
}
