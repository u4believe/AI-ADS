/**
 * Private file buckets in Supabase Storage. A store without settings keeps bytes in the database row instead: saveBytes
 * returns either the bytes or a key, and loadBytes reads back whichever the row has, so both can coexist while older
 * files are moved across. Two stores use this: owners' media (services/media/store.ts) and the pictures of ads Craft
 * learns from (core/library/store.ts), each with a bucket of its own.
 */
import { randomUUID } from 'node:crypto';

export interface Stored { data: Buffer | null; blob_key: string | null }
export interface BucketConfig { url: string; key: string; bucket: string }

/** Settings for a bucket, or null when the address or key is missing or blank. */
export function bucketConfig(url: string | undefined, key: string | undefined, bucket: string): BucketConfig | null {
  const u = url?.trim().replace(/\/$/, '');
  const k = key?.trim();
  return u && k ? { url: u, key: k, bucket } : null;
}

export function objectStore(cfg: () => BucketConfig | null) {
  return {
    objectStorage: () => cfg() !== null,

    /** Saves bytes: to object storage when it is set up (returning the key), otherwise to be kept in the row. */
    async saveBytes(folder: string, mime: string, data: Buffer, fetchImpl: typeof fetch = fetch): Promise<Stored> {
      const c = cfg();
      if (!c) return { data, blob_key: null };
      const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
      const key = `${folder}/${randomUUID()}.${ext}`;
      const res = await fetchImpl(`${c.url}/storage/v1/object/${c.bucket}/${key}`, {
        method: 'POST', headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': mime, 'x-upsert': 'false' }, body: new Uint8Array(data),
      });
      if (!res.ok) throw new Error(`Storage refused the file: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      return { data: null, blob_key: key };
    },

    /** Reads bytes saved by saveBytes. */
    async loadBytes(s: { data?: Buffer | null; blob_key?: string | null }, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
      if (s.data) return Buffer.from(s.data);
      if (!s.blob_key) return null;
      const c = cfg();
      if (!c) throw new Error('This file is in object storage, but SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set.');
      const res = await fetchImpl(`${c.url}/storage/v1/object/authenticated/${c.bucket}/${s.blob_key}`, { headers: { Authorization: `Bearer ${c.key}` } });
      if (!res.ok) throw new Error(`Storage could not return the file: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },

    /** Removes stored files. Missing files are fine. */
    async deleteBytes(keys: (string | null | undefined)[], fetchImpl: typeof fetch = fetch): Promise<void> {
      const c = cfg();
      const list = keys.filter((k): k is string => !!k);
      if (!c || !list.length) return;
      await fetchImpl(`${c.url}/storage/v1/object/${c.bucket}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: list }),
      }).catch(() => {});
    },

    /**
     * Makes sure the private bucket exists (created on first start, never public). Returns false when object storage is
     * not set up, so files stay in the database.
     */
    async ensureBucket(fetchImpl: typeof fetch = fetch): Promise<boolean> {
      const c = cfg();
      if (!c) return false;
      const h = { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' };
      const got = await fetchImpl(`${c.url}/storage/v1/bucket/${c.bucket}`, { headers: h });
      if (got.ok) {
        const b = await got.json().catch(() => ({})) as { public?: boolean };
        if (b.public) throw new Error(`The storage bucket "${c.bucket}" is public. Make it private in Supabase: its pictures must not be open to anyone with the link.`);
        return true;
      }
      // No size limit of its own: Supabase refuses a bucket whose limit is above the project's (50 MB unless raised).
      const made = await fetchImpl(`${c.url}/storage/v1/bucket`, { method: 'POST', headers: h, body: JSON.stringify({ id: c.bucket, name: c.bucket, public: false }) });
      if (!made.ok && made.status !== 409) throw new Error(`Could not create the storage bucket: HTTP ${made.status} ${(await made.text()).slice(0, 200)}`);
      return true;
    },
  };
}
