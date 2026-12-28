/**
 * Sign-in for the mobile app and other API clients. Cookies suit browsers; an app holds tokens instead:
 * - an access token (1 hour), sent as "Authorization: Bearer …" on every call;
 * - a refresh token (60 days), swapped for a new pair when the access token runs out. Each refresh token works once:
 *   if a used one comes back, someone copied it, so the whole sign-in (its "family") is ended at once.
 * Only hashes are stored, so a database leak gives no working tokens.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db.ts';
import { AuthError, checkCode, type Session } from './auth.ts';

export const ACCESS_SECONDS = 60 * 60;
const REFRESH_DAYS = 60;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`;

export interface TokenPair { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: number }

async function issue(db: Db, userId: string, family: string, device: string | null): Promise<TokenPair> {
  const access = token('cat');
  const refresh = token('crt');
  await db.run(`INSERT INTO api_access_tokens (token_hash, family, user_id, expires_at) VALUES (?,?,?, now() + make_interval(secs => ${ACCESS_SECONDS}))`, [sha(access), family, userId]);
  await db.run(`INSERT INTO api_refresh_tokens (token_hash, family, user_id, device, expires_at) VALUES (?,?,?,?, now() + make_interval(days => ${REFRESH_DAYS}))`,
    [sha(refresh), family, userId, device]);
  return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: ACCESS_SECONDS };
}

/** Checks the emailed code (the same codes as the web sign-in) and starts a new signed-in device. */
export async function signInWithCode(db: Db, email: string, code: string, device?: string | null): Promise<TokenPair> {
  const { userId } = await checkCode(db, email, code);
  return issue(db, userId, randomBytes(12).toString('base64url'), cleanDevice(device));
}

/** Swaps a refresh token for a new pair. A refresh token that was already used ends the whole sign-in. */
export async function refreshTokens(db: Db, refreshToken: string): Promise<TokenPair> {
  const row = await db.tx(async (q) => {
    const r = await q.one<{ family: string; user_id: string; device: string | null; used: boolean; live: boolean }>(
      'SELECT family, user_id, device, used, expires_at > now() AS live FROM api_refresh_tokens WHERE token_hash = ? FOR UPDATE', [sha(String(refreshToken))]);
    if (!r) return null;
    if (r.used) {
      await endFamilyIn(q, r.family);
      return 'reused' as const;
    }
    await q.run('UPDATE api_refresh_tokens SET used = true WHERE token_hash = ?', [sha(String(refreshToken))]);
    return r.live ? r : null;
  });
  if (row === 'reused') throw new AuthError('This sign-in was ended for safety. Please sign in again.');
  if (!row) throw new AuthError('Your sign-in has expired. Please sign in again.');
  return issue(db, row.user_id, row.family, row.device);
}

type Q = Pick<Db, 'run'>;
async function endFamilyIn(q: Q, family: string) {
  await q.run('DELETE FROM api_access_tokens WHERE family = ?', [family]);
  await q.run('UPDATE api_refresh_tokens SET used = true WHERE family = ?', [family]);
  await q.run('DELETE FROM push_devices WHERE family = ?', [family]);
}

/** Signs this device out: its tokens stop working and it stops getting push notifications. */
export async function signOut(db: Db, accessToken: string): Promise<void> {
  const r = await db.one<{ family: string }>('SELECT family FROM api_access_tokens WHERE token_hash = ?', [sha(accessToken)]);
  if (r) await db.tx((q) => endFamilyIn(q, r.family));
}

/** The signed-in owner for an access token, in the same shape as a web session. */
export async function sessionForAccessToken(db: Db, accessToken: string | null | undefined): Promise<(Session & { family: string }) | null> {
  if (!accessToken) return null;
  const row = await db.one<{ user_id: string; email: string | null; is_admin: boolean; client_id: string; name: string; family: string }>(
    'SELECT u.id AS user_id, u.email, u.is_admin, b.id AS client_id, b.name, t.family FROM api_access_tokens t JOIN users u ON u.id = t.user_id JOIN businesses b ON b.user_id = u.id ' +
    'WHERE t.token_hash = ? AND t.expires_at > now()', [sha(accessToken)]);
  return row ? { userId: row.user_id, email: row.email, isAdmin: row.is_admin, clientId: row.client_id, businessName: row.name, family: row.family } : null;
}

/** Old tokens are removed from time to time (the worker runs this daily). */
export async function pruneTokens(db: Db): Promise<void> {
  await db.run('DELETE FROM api_access_tokens WHERE expires_at < now()');
  await db.run("DELETE FROM api_refresh_tokens WHERE expires_at < now() - interval '7 days'");
}

const cleanDevice = (d: string | null | undefined) => (d ? String(d).replace(/[^\w .,()+-]/g, '').slice(0, 80) || null : null);
