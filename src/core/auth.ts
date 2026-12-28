/** Login by one-time code. No passwords. Signing up creates the user and their one business. */
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { emit } from '../platform/outbox.ts';
import { forgetActivity } from './activity.ts';
import { EmailError, loginCodeEmail, sendEmail } from './email.ts';

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const CODES_PER_HOUR = 5;
const SESSION_DAYS = 30;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export class AuthError extends Error {}

/** Accepts an email address. Phone login needs an SMS provider and is not wired up yet. */
export function normaliseIdentifier(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) throw new AuthError('Enter a valid email address.');
  return email;
}

export type SendCode = (identifier: string, code: string) => Promise<void>;

/** Emails the code through the provider in settings (see src/core/email.ts); prints it on a developer's machine. */
export const emailSender = (db: Db): SendCode => async (identifier, code) => {
  await sendEmail(db, loginCodeEmail(identifier, code, CODE_MINUTES), { kind: 'login_code' });
};

export async function requestCode(db: Db, rawIdentifier: string, send: SendCode = emailSender(db)): Promise<void> {
  const identifier = normaliseIdentifier(rawIdentifier);
  const recent = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM login_codes WHERE identifier = ? AND created_at > now() - interval '1 hour'", [identifier]);
  if (recent!.n >= CODES_PER_HOUR) throw new AuthError('Too many codes requested. Try again in an hour.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db.run(`INSERT INTO login_codes (identifier, code_hash, expires_at) VALUES (?, ?, now() + make_interval(mins => ${CODE_MINUTES}))`, [identifier, sha(`${identifier}:${code}`)]);
  try {
    await send(identifier, code);
  } catch (err) {
    // The code was never delivered: retire it, so it does not count against the hourly limit, and say so plainly.
    await db.run('DELETE FROM login_codes WHERE identifier = ? AND code_hash = ?', [identifier, sha(`${identifier}:${code}`)]);
    console.error(`Login code email to ${identifier.replace(/^(.).*@/, '$1…@')} failed: ${err instanceof Error ? err.message : String(err)}`);
    throw new AuthError(err instanceof EmailError && /not set up/.test(err.message)
      ? 'Sign-in by email is not available yet. Please try again later.'
      : 'We could not send your code just now. Please try again in a minute.');
  }
}

/** Checks a code. On success returns a session token (store it in an http-only cookie) and creates the account on first login. */
export async function verifyCode(db: Db, rawIdentifier: string, code: string): Promise<{ token: string; userId: string; clientId: string }> {
  const who = await checkCode(db, rawIdentifier, code);
  const token = randomBytes(32).toString('base64url');
  await db.run(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, now() + make_interval(days => ${SESSION_DAYS}))`, [sha(token), who.userId]);
  return { token, ...who };
}

/**
 * Checks a one-time code and uses it up, creating the account and its business on first login. Shared by the web
 * sign-in (which then makes a cookie session) and the mobile API (which then issues tokens: src/core/apiauth.ts).
 */
export async function checkCode(db: Db, rawIdentifier: string, code: string): Promise<{ userId: string; clientId: string }> {
  const identifier = normaliseIdentifier(rawIdentifier);
  const result = await db.tx(async (q) => {
    const row = await q.one<{ id: number; code_hash: string; attempts: number }>(
      'SELECT id, code_hash, attempts FROM login_codes WHERE identifier = ? AND NOT used AND expires_at > now() ORDER BY id DESC LIMIT 1 FOR UPDATE', [identifier]);
    if (!row || row.attempts >= MAX_ATTEMPTS) return 'expired' as const;
    if (row.code_hash !== sha(`${identifier}:${code.trim()}`)) {
      // Counted inside this transaction, which commits; the error is raised after the commit.
      await q.run('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      return 'wrong' as const;
    }
    await q.run('UPDATE login_codes SET used = true WHERE id = ?', [row.id]);

    let user = await q.one<{ id: string }>('SELECT id FROM users WHERE email = ?', [identifier]);
    if (!user) {
      user = { id: `usr_${randomUUID().replace(/-/g, '').slice(0, 16)}` };
      await q.run('INSERT INTO users (id, email) VALUES (?,?)', [user.id, identifier]);
    }
    let business = await q.one<{ id: string }>('SELECT id FROM businesses WHERE user_id = ?', [user.id]);
    if (!business) {
      business = { id: `biz_${randomUUID().replace(/-/g, '').slice(0, 16)}` };
      await q.run('INSERT INTO businesses (id, user_id, name) VALUES (?,?,?)', [business.id, user.id, 'My business']);
    }
    return { userId: user.id, clientId: business.id };
  });
  if (result === 'expired') throw new AuthError('That code has expired. Request a new one.');
  if (result === 'wrong') throw new AuthError('That code is not right. Check it and try again.');
  return result;
}

export interface Session {
  userId: string;
  email: string | null;
  isAdmin: boolean;
  clientId: string;
  businessName: string;
}

export async function sessionFor(db: Db, token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const row = await db.one<{ user_id: string; email: string | null; is_admin: boolean; client_id: string; name: string }>(
    'SELECT u.id AS user_id, u.email, u.is_admin, b.id AS client_id, b.name FROM sessions s JOIN users u ON u.id = s.user_id JOIN businesses b ON b.user_id = u.id ' +
    'WHERE s.token_hash = ? AND s.expires_at > now()', [sha(token)]);
  return row ? { userId: row.user_id, email: row.email, isAdmin: row.is_admin, clientId: row.client_id, businessName: row.name } : null;
}

export const logout = (db: Db, token: string) => db.run('DELETE FROM sessions WHERE token_hash = ?', [sha(token)]);

/** "Delete my data": removes the user and everything hanging off their business. Ledger rows stay, as the law and the books require. */
/** Deletes the user (businesses, campaigns and plan reminders go with it) and every login email sent to their address. */
export const deleteAccount = (db: Db, userId: string) => db.tx(async (q) => {
  const user = await q.one<{ email: string | null }>('SELECT email FROM users WHERE id = ?', [userId]);
  if (user?.email) {
    await q.run('DELETE FROM email_log WHERE to_address = ?', [user.email]);
    await q.run('DELETE FROM login_codes WHERE identifier = ?', [user.email]);
  }
  // Billing and media hear about it and remove what they hold for the business (the ledger stays, as the books require).
  const owned = await q.all<{ id: string }>('SELECT id FROM businesses WHERE user_id = ?', [userId]);
  for (const b of owned) {
    await emit(q, 'core', 'business.deleted', { client_id: b.id }, `business.deleted:${b.id}`);
  }
  await forgetActivity(q, userId, owned.map((b) => b.id));
  await q.run('DELETE FROM users WHERE id = ?', [userId]);
});
