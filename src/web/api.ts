/**
 * Helpers for the versioned mobile API (/api/v1/…). Every route answers JSON, signs the caller in from
 * "Authorization: Bearer <access token>", and goes through the same tool gate as the web screens: the business
 * always comes from the token, never from the request.
 * Errors are { error: { code, message } }, with a message the app can show the owner as it stands.
 */
import { AuthError, type Session } from '../core/auth.ts';
import { sessionForAccessToken } from '../core/apiauth.ts';
import { asOwner, db } from './server.ts';

export const API_VERSION = 1;

export type ApiSession = Session & { family: string };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' };

export const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
export const fail = (status: number, code: string, message: string) => ok({ error: { code, message } }, status);

/** Reads a JSON body (at most 64 KB) into an object; anything else is a 400. */
export async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 65_536) throw new ApiError(413, 'too_large', 'That request is too large.');
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch { /* falls through */ }
  throw new ApiError(400, 'bad_json', 'The request body must be a JSON object.');
}

export const str = (b: Record<string, unknown>, k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

export async function requireApiSession(req: Request): Promise<ApiSession> {
  const s = await sessionForAccessToken(await db(), bearer(req));
  if (!s) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
  return s;
}

/** Calls a tool as the owner; a refusal becomes a 4xx the app shows as it stands. */
export async function tool<T = any>(s: Session, name: string, input: Record<string, unknown> = {}): Promise<T> {
  const out = await asOwner(s, name, input);
  if (out.ok) return out.result as T;
  if (out.cap) throw new ApiError(402, 'allowance', out.message);
  if (out.kind === 'refused') throw new ApiError(/^No campaign|not one of this campaign|does not exist/i.test(out.message) ? 404 : 409, 'refused', out.message);
  throw new ApiError(500, 'error', 'Something went wrong. Please try again.');
}

/** Wraps a route: known errors become JSON answers; anything else is logged and answered plainly. */
export function route<A extends unknown[]>(fn: (req: Request, ...rest: A) => Promise<Response>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    try {
      return await fn(req, ...rest);
    } catch (err) {
      if (err instanceof ApiError) return fail(err.status, err.code, err.message);
      if (err instanceof AuthError) return fail(400, 'auth', err.message);
      console.error('API error:', err);
      return fail(500, 'error', 'Something went wrong. Please try again.');
    }
  };
}
