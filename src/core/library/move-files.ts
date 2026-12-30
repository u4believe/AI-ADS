/**
 * Moves ad pictures that are still inside the learning database into the learning bucket. Safe to stop and run again:
 * a picture leaves the database only once storage has it. Run with: npm run learning:move-files
 */
import type { Db } from '../db.ts';
import { learningStore } from './store.ts';

export async function movePicturesToStorage(db: Db, fetchImpl: typeof fetch = fetch): Promise<number> {
  if (!await learningStore.ensureBucket(fetchImpl)) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first: there is nowhere to move the pictures to.');
  let moved = 0;
  for (;;) {
    const rows = await db.all<{ id: string; source: string; screenshot: Buffer; type: string | null }>(
      'SELECT id, source, screenshot, screenshot_type AS type FROM library_ads WHERE screenshot IS NOT NULL AND blob_key IS NULL ORDER BY id LIMIT 25');
    if (!rows.length) return moved;
    for (const r of rows) {
      const s = await learningStore.saveBytes(r.source, r.type ?? 'image/png', Buffer.from(r.screenshot), fetchImpl);
      await db.run('UPDATE library_ads SET blob_key = ?, screenshot = NULL WHERE id = ? AND blob_key IS NULL', [s.blob_key, r.id]);
      moved++;
    }
  }
}

if (import.meta.main) {
  const { migrateAll, learning } = await import('../services.ts');
  const { openDb } = await import('../db.ts');
  const core = openDb();
  await migrateAll(core);
  console.log(`Done: ${await movePicturesToStorage(learning())} ad pictures moved to the learning bucket.`);
  await learning().close();
  await core.close();
}
