/**
 * Where media keeps file bytes. With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set, new files go to a private
 * Supabase Storage bucket (MEDIA_BUCKET, default "craft-media") and the row keeps only the file's key; otherwise the
 * bytes stay in the row, as before. Files saved either way are read back the same way, so the two can coexist while
 * older files are moved across.
 */
import { randomUUID } from 'node:crypto';

export interface Stored { data: Buffer | null; blob_key: string | null }

const cfg = () => {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? { url, key, bucket: process.env.MEDIA_BUCKET?.trim() || 'craft-media' } : null;
};

export const objectStorage = () => cfg() !== null;

/** Saves bytes: to object storage when it is set up (returning the key), otherwise to be kept in the row. */
export async function saveBytes(clientId: string, mime: string, data: Buffer, fetchImpl: typeof fetch = fetch): Promise<Stored> {
  const c = cfg();
  if (!c) return { data, blob_key: null };
  const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
  const key = `${clientId}/${randomUUID()}.${ext}`;
  const res = await fetchImpl(`${c.url}/storage/v1/object/${c.bucket}/${key}`, {
    method: 'POST', headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': mime, 'x-upsert': 'false' }, body: new Uint8Array(data),
  });
  if (!res.ok) throw new Error(`Storage refused the file: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return { data: null, blob_key: key };
}

/** Reads bytes saved by saveBytes. */
export async function loadBytes(s: { data?: Buffer | null; blob_key?: string | null }, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  if (s.data) return Buffer.from(s.data);
  if (!s.blob_key) return null;
  const c = cfg();
  if (!c) throw new Error('This file is in object storage, but SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set.');
  const res = await fetchImpl(`${c.url}/storage/v1/object/authenticated/${c.bucket}/${s.blob_key}`, { headers: { Authorization: `Bearer ${c.key}` } });
  if (!res.ok) throw new Error(`Storage could not return the file: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Removes stored files (when a business is deleted, or an upload is removed). Missing files are fine. */
export async function deleteBytes(keys: (string | null | undefined)[], fetchImpl: typeof fetch = fetch): Promise<void> {
  const c = cfg();
  const list = keys.filter((k): k is string => !!k);
  if (!c || !list.length) return;
  await fetchImpl(`${c.url}/storage/v1/object/${c.bucket}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: list }),
  }).catch(() => {});
}
