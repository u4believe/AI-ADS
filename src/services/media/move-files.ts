/**
 * Moves media files that are still inside the database into object storage (Supabase Storage), a batch at a time,
 * and empties their database copies. Safe to stop and run again: each file is moved in its own step, and a file is
 * only removed from the database once storage has it. Run with: npm run media:move-files
 */
import type { Db } from '../../core/db.ts';
import { ensureBucket, objectStorage, saveBytes } from './store.ts';

const TABLES: { table: string; key: string; id: string; data: string; blob: string; mime: string; client: string }[] = [
  { table: 'brand_assets', key: 'id', id: 'id', data: 'data', blob: 'blob_key', mime: 'mime', client: 'client_id' },
  { table: 'creatives', key: 'id', id: 'id', data: 'data', blob: 'blob_key', mime: 'mime', client: 'client_id' },
  { table: 'banner_sets', key: 'id', id: 'id', data: 'base_data', blob: 'base_blob_key', mime: 'base_mime', client: 'client_id' },
];

export async function moveFilesToStorage(db: Db, o: { batch?: number; log?: (s: string) => void; fetchImpl?: typeof fetch } = {}): Promise<number> {
  if (!objectStorage()) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first: there is nowhere to move the files to.');
  await ensureBucket(o.fetchImpl);
  const batch = o.batch ?? 50;
  let moved = 0;
  for (const t of TABLES) {
    for (;;) {
      const rows = await db.all<{ id: number; data: Buffer; mime: string | null; client: string }>(
        `SELECT ${t.id} AS id, ${t.data} AS data, ${t.mime} AS mime, ${t.client} AS client FROM ${t.table} WHERE ${t.data} IS NOT NULL AND ${t.blob} IS NULL ORDER BY ${t.id} LIMIT ?`, [batch]);
      if (!rows.length) break;
      for (const r of rows) {
        const s = await saveBytes(r.client, r.mime ?? 'application/octet-stream', Buffer.from(r.data), o.fetchImpl);
        await db.run(`UPDATE ${t.table} SET ${t.blob} = ?, ${t.data} = NULL WHERE ${t.id} = ? AND ${t.blob} IS NULL`, [s.blob_key, r.id]);
        moved++;
      }
      o.log?.(`${t.table}: ${moved} files moved so far`);
    }
  }
  // Banners: keyed by set and size.
  for (;;) {
    const rows = await db.all<{ set_id: number; size: string; data: Buffer; mime: string; client: string }>(
      `SELECT b.set_id, b.size, b.data, b.mime, s.client_id AS client FROM banners b JOIN banner_sets s ON s.id = b.set_id WHERE b.data IS NOT NULL AND b.blob_key IS NULL LIMIT ?`, [batch]);
    if (!rows.length) break;
    for (const r of rows) {
      const s = await saveBytes(r.client, r.mime, Buffer.from(r.data), o.fetchImpl);
      await db.run('UPDATE banners SET blob_key = ?, data = NULL WHERE set_id = ? AND size = ? AND blob_key IS NULL', [s.blob_key, r.set_id, r.size]);
      moved++;
    }
    o.log?.(`banners: ${moved} files moved so far`);
  }
  return moved;
}

if (import.meta.main) {
  const { openMediaDb } = await import('./main.ts');
  const db = openMediaDb();
  const n = await moveFilesToStorage(db, { log: (s) => console.log(s) });
  console.log(`Done: ${n} files moved to object storage. Reclaim the database space afterwards with VACUUM (FULL) on the media tables in a quiet hour.`);
  await db.close();
}
