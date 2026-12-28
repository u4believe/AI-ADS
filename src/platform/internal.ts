/**
 * Calls between Craft's services, over Railway's private network. Every request is signed with CRAFT_SERVICE_SECRET
 * (HMAC-SHA256 over the caller, time, method, path and body) and refused if the signature is wrong or more than five
 * minutes old, so nothing outside Craft can call a service even if it found the address.
 * Answers are JSON; a refusal is { error: { code, message } } with a message an owner can read as it stands.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { captureError, newRequestId, recordRequest, requestId, withRequest } from './observe.ts';

const WINDOW_MS = 5 * 60_000;

function secret(): string {
  const s = process.env.CRAFT_SERVICE_SECRET?.trim();
  if (s) return s;
  if (process.env.NODE_ENV === 'production') throw new Error('CRAFT_SERVICE_SECRET is not set: services cannot call each other safely.');
  return 'craft-dev-only-service-secret';
}

const digest = (body: string) => createHash('sha256').update(body).digest('hex');
const sign = (caller: string, ts: string, method: string, path: string, body: string) =>
  createHmac('sha256', secret()).update(`${caller}\n${ts}\n${method}\n${path}\n${digest(body)}`).digest('hex');

export class ServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

// ---- Calling another service ---------------------------------------------------------------------------------------

export function serviceClient(base: string, caller: string, fetchImpl: typeof fetch = fetch) {
  return async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const text = body === undefined ? '' : JSON.stringify(body);
    const ts = String(Date.now());
    let res: Response;
    try {
      res = await fetchImpl(base.replace(/\/$/, '') + path, {
        method,
        headers: { 'content-type': 'application/json', 'x-request-id': requestId() ?? newRequestId(), 'x-craft-caller': caller, 'x-craft-ts': ts, 'x-craft-sig': sign(caller, ts, method, path, text) },
        ...(method === 'GET' ? {} : { body: text }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new ServiceError(503, 'unavailable', 'Part of Craft is not responding just now. Please try again in a minute.');
    }
    const out = await res.json().catch(() => ({})) as any;
    if (!res.ok) throw new ServiceError(res.status, out?.error?.code ?? 'error', out?.error?.message ?? 'Something went wrong. Please try again.');
    return out as T;
  };
}

// ---- Being called --------------------------------------------------------------------------------------------------

export type Route = (body: any, query: URLSearchParams, caller: string) => Promise<unknown>;
export type Routes = Record<string, Route>;   // "POST /usage" → handler

/** Checks a request's signature; returns the calling service's name, or null. */
export function verifyRequest(method: string, path: string, body: string, h: Record<string, string | string[] | undefined>): string | null {
  const caller = String(h['x-craft-caller'] ?? '');
  const ts = String(h['x-craft-ts'] ?? '');
  const sig = String(h['x-craft-sig'] ?? '');
  if (!caller || !/^\d+$/.test(ts) || Math.abs(Date.now() - Number(ts)) > WINDOW_MS) return null;
  const want = Buffer.from(sign(caller, ts, method, path, body));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? caller : null;
}

const readBody = (req: IncomingMessage) => new Promise<string>((resolve, reject) => {
  let size = 0;
  const parts: Buffer[] = [];
  req.on('data', (c: Buffer) => { size += c.length; if (size > 10_000_000) { reject(new ServiceError(413, 'too_large', 'Too large.')); req.destroy(); } else parts.push(c); });
  req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
  req.on('error', reject);
});

/**
 * An HTTP server for a service. `routes` need a valid signature; `open` routes (the Paystack webhook, the health check)
 * get the raw body and headers and check what they need themselves.
 */
export function serve(port: number, routes: Routes, open: Record<string, (raw: string, headers: Record<string, string | string[] | undefined>) => Promise<{ status: number; body: unknown }>> = {}): Server {
  const server = createServer((req, res) => withRequest(String(req.headers['x-request-id'] ?? ''), async () => {
    const url = new URL(req.url ?? '/', 'http://service');
    const key = `${req.method} ${url.pathname}`;
    const started = Date.now();
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'x-request-id': requestId() ?? '' });
      res.end(JSON.stringify(body));
      if (!key.endsWith(' /health')) recordRequest(open[key] ? 'public' : 'internal', status, Date.now() - started);
    };
    try {
      const raw = await readBody(req);
      if (open[key]) { const r = await open[key](raw, req.headers); return send(r.status, r.body); }
      const route = routes[key];
      if (!route) return send(404, { error: { code: 'not_found', message: 'Not found.' } });
      const pathWithQuery = url.pathname + url.search;
      const caller = verifyRequest(req.method ?? 'GET', pathWithQuery, raw, req.headers);
      if (!caller) return send(401, { error: { code: 'unauthorized', message: 'Not allowed.' } });
      const body = raw ? JSON.parse(raw) : {};
      send(200, (await route(body, url.searchParams, caller)) ?? {});
    } catch (err) {
      if (err instanceof ServiceError) return send(err.status, { error: { code: err.code, message: err.message } });
      await captureError(err, { route: key });
      send(500, { error: { code: 'error', message: 'Something went wrong. Please try again.' } });
    }
  }));
  server.listen(port);
  return server;
}
