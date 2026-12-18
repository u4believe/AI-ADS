/**
 * Encrypting tokens at rest: AES-256-GCM with AIADS_TOKEN_KEY (32 random bytes, base64 or hex). A token never sits in
 * the database readable, and a changed or tampered value fails to decrypt instead of being used.
 * Make a key with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export class SecretsError extends Error {}

function key(): Buffer {
  const raw = process.env.AIADS_TOKEN_KEY?.trim();
  if (!raw) throw new SecretsError('AIADS_TOKEN_KEY is not set, so account connections cannot be stored safely.');
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (k.length !== 32) throw new SecretsError('AIADS_TOKEN_KEY must be 32 bytes (base64 or 64 hex characters).');
  return k;
}

export const secretsReady = () => { try { key(); return true; } catch { return false; } };

export function seal(value: unknown): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}

export function open<T = unknown>(box: string): T {
  const [v, iv, tag, body] = box.split('.');
  if (v !== 'v1' || !iv || !tag || !body) throw new SecretsError('Unreadable stored token.');
  try {
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8')) as T;
  } catch {
    throw new SecretsError('A stored token could not be decrypted (was AIADS_TOKEN_KEY changed?).');
  }
}
