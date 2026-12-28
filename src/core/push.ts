/**
 * Push notifications to the owner's phone: Firebase Cloud Messaging (HTTP v1) for the Android app, with a
 * Firebase service-account key in FIREBASE_SERVICE_ACCOUNT_JSON. iPhone (APNs) comes with the iOS app.
 * Without a key, on a developer's machine, the notification is printed instead, as emails are.
 * A push is a nudge, never the only record: everything it says is also on the owner's screens.
 */
import { createSign } from 'node:crypto';
import type { Db } from './db.ts';

export class PushError extends Error {}

export interface PushMessage {
  title: string;
  body: string;
  /** Where the app opens when tapped, e.g. { screen: 'campaign', campaign_id: 'cmp_…' }. Strings only. */
  data?: Record<string, string>;
}

interface Key { client_email: string; private_key: string; project_id: string; token_uri?: string }

const cache: { token?: string; until?: number; email?: string } = {};

function keyFromEnv(): Key | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  let k: Key;
  try { k = JSON.parse(raw); } catch { throw new PushError('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.'); }
  if (!k.client_email || !k.private_key || !k.project_id) throw new PushError('FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email, private_key or project_id.');
  return k;
}

export const pushReady = () => { try { return keyFromEnv() !== null; } catch { return false; } };

async function accessToken(key: Key, fetchImpl: typeof fetch): Promise<string> {
  if (cache.token && cache.email === key.client_email && cache.until! > Date.now() + 60_000) return cache.token;
  const tokenUri = key.token_uri ?? 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
  const res = await fetchImpl(tokenUri, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  });
  const body = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !body.access_token) throw new PushError(`Firebase sign-in: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
  Object.assign(cache, { token: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000, email: key.client_email });
  return body.access_token;
}

// ---- Devices ----------------------------------------------------------------------------------------------

/** Remembers a phone's push token for this owner (moves it here if another account had it on this phone). */
export async function registerDevice(db: Db, userId: string, token: string, platform: 'android' | 'ios', family: string | null): Promise<void> {
  const t = String(token).trim();
  if (!/^[\w:.\-]{20,4096}$/.test(t)) throw new PushError('That is not a valid push token.');
  await db.run(`INSERT INTO push_devices (token, user_id, platform, family) VALUES (?,?,?,?)
                ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, family = EXCLUDED.family, last_seen_at = now()`,
    [t, userId, platform, family]);
}

export const forgetDevice = (db: Db, userId: string, token: string) =>
  db.run('DELETE FROM push_devices WHERE token = ? AND user_id = ?', [String(token), userId]);

// ---- Sending ----------------------------------------------------------------------------------------------

/**
 * Sends one notification to every phone of the business's owner. With a dedupeKey it goes out once only, however
 * often it is called. Never throws: a push that fails is logged, and the work it was about carries on.
 */
export async function notifyOwner(db: Db, clientId: string, m: PushMessage, o: { kind: string; dedupeKey?: string; fetchImpl?: typeof fetch } = { kind: 'other' }): Promise<'sent' | 'none' | 'already' | 'failed' | 'printed'> {
  try {
    const owner = await db.one<{ user_id: string }>('SELECT user_id FROM businesses WHERE id = ?', [clientId]);
    if (!owner) return 'none';
    const devices = await db.all<{ token: string; platform: string }>('SELECT token, platform FROM push_devices WHERE user_id = ?', [owner.user_id]);
    if (!devices.length) return 'none';
    if (o.dedupeKey && await db.one("SELECT 1 FROM push_log WHERE dedupe_key = ?", [o.dedupeKey])) return 'already';

    const key = keyFromEnv();
    if (!key) {
      if (process.env.NODE_ENV === 'production') throw new PushError('Push notifications are not set up: FIREBASE_SERVICE_ACCOUNT_JSON is empty.');
      console.log(`[push] to ${devices.length} device(s) of ${owner.user_id}: ${m.title} — ${m.body}${m.data ? ` ${JSON.stringify(m.data)}` : ''}`);
      await log(db, owner.user_id, o.kind, o.dedupeKey, 'printed', devices.length, null);
      return 'printed';
    }
    const fetchImpl = o.fetchImpl ?? fetch;
    const token = await accessToken(key, fetchImpl);
    let sent = 0;
    let lastError: string | null = null;
    for (const d of devices.filter((x) => x.platform === 'android')) {
      const res = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(key.project_id)}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token: d.token, notification: { title: m.title, body: m.body }, data: m.data ?? {}, android: { priority: 'high', notification: { channel_id: 'campaigns' } } } }),
      });
      if (res.ok) { sent++; continue; }
      const body = await res.json().catch(() => ({})) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } };
      const code = body.error?.details?.find((x) => x.errorCode)?.errorCode ?? body.error?.status;
      // The app was removed or the token replaced: forget this phone.
      if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') await db.run('DELETE FROM push_devices WHERE token = ?', [d.token]);
      lastError = `${code ?? `HTTP ${res.status}`}: ${body.error?.message ?? ''}`.slice(0, 500);
    }
    await log(db, owner.user_id, o.kind, o.dedupeKey, sent ? 'sent' : 'failed', sent, lastError);
    return sent ? 'sent' : 'failed';
  } catch (err) {
    console.error(`Push "${o.kind}" failed: ${err instanceof Error ? err.message : String(err)}`);
    return 'failed';
  }
}

async function log(db: Db, userId: string, kind: string, dedupeKey: string | undefined, status: 'sent' | 'failed' | 'printed', devices: number, error: string | null) {
  await db.run(`INSERT INTO push_log (user_id, kind, dedupe_key, status, devices, error) VALUES (?,?,?,?,?,?)
                ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`, [userId, kind, dedupeKey ?? null, status, devices, error]);
}

/** What the owner is told when a campaign stage finishes, and where the tap takes them. */
export function stageMessage(stage: string, campaignId: string, ok: boolean, ownerMessage?: string | null): PushMessage | null {
  const data = { screen: 'campaign', campaign_id: campaignId };
  if (!ok) return { title: 'Craft could not finish a step', body: ownerMessage ?? 'Open the campaign to try again.', data };
  const done: Record<string, [string, string]> = {
    offers: ['Your offers are ready', 'Three offers for your business are waiting. Pick one to continue.'],
    angles: ['Your angles are ready', 'Five angles are waiting. Keep the three you like best.'],
    hooks: ['Your hooks are ready', 'The best 10 opening lines are waiting. Star your favourites.'],
    copy: ['Your ads are ready', 'Your finished campaign package is ready to copy into your ad accounts.'],
  };
  const t = done[stage];
  return t ? { title: t[0], body: t[1], data } : null;
}
