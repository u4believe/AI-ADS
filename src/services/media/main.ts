/**
 * The media service: the creative studio (pictures, videos, reference uploads) and website banners, with its own
 * schema, queue and workers. Run with: npm run media (PORT, MEDIA_DATABASE_URL or DATABASE_URL, REDIS_URL,
 * CRAFT_SERVICE_SECRET, OPENROUTER_API_KEY, and optionally SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for file storage).
 */
import { join } from 'node:path';
import { createGateway } from '../../core/ai/gateway.ts';
import { providersFromEnv } from '../../core/ai/providers.ts';
import { migrate, onCoreServer, openDb, serviceSchemaNames, type Db } from '../../core/db.ts';
import { migrationsDir } from '../../core/root.ts';
import { bus } from '../../platform/bus.ts';
import { setServiceName } from '../../platform/observe.ts';
import { startLoops, stopOnSignal } from '../../platform/runner.ts';
import { AI_LOG_MONTHS, partitionUpkeep } from '../../platform/partitions.ts';
import { LocalMedia } from './api.ts';
import { pollRenders } from './creative.ts';
import { mediaHandlers } from './handlers.ts';
import { requeueStaleMedia, runNextMediaJob } from './jobs.ts';
import { startMediaServer } from './server.ts';

export const openMediaDb = () => openDb(process.env.MEDIA_DATABASE_URL || process.env.DATABASE_URL, serviceSchemaNames().media, { only: true });
export const migrateMedia = (db: Db) => migrate(db, { dir: join(migrationsDir(), 'media'), schema: serviceSchemaNames().media });

export function mediaTimed(db: Db) {
  return [
    { name: 'stuck media jobs', everyMs: 60_000, run: () => requeueStaleMedia(db) },
    // Video clips render on the model's side; finished ones are collected here.
    { name: 'video renders', everyMs: 60_000, run: () => pollRenders(db) },
    partitionUpkeep(db, 'ai_requests', AI_LOG_MONTHS),
  ];
}

/** Runs media jobs until stopped. */
export function startMediaWorker(db: Db, gateway: ReturnType<typeof createGateway>): { stop: () => Promise<void> } {
  let running = true;
  const loop = (async () => {
    while (running) {
      const worked = await runNextMediaJob(db, gateway).catch((err) => { console.error('media worker:', err); return false; });
      if (!worked) await new Promise((r) => setTimeout(r, 1000));
    }
  })();
  return { stop: async () => { running = false; await loop; } };
}

if (import.meta.main) {
  setServiceName('media');
  const db = openMediaDb();
  // On core's server, media's tables arrive from core's migration 022: wait for them. On its own database, media
  // creates them itself (migrations/media/000_tables.sql).
  if (onCoreServer(process.env.MEDIA_DATABASE_URL)) {
    for (let i = 0; !(await db.one("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'creatives'").catch(() => undefined)); i++) {
      if (i === 0) console.log('media: waiting for core to move the media tables (start the web app or worker once)…');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  await migrateMedia(db);
  const fake = process.env.AIADS_FAKE_AI === '1' && process.env.NODE_ENV !== 'production';
  const gateway = createGateway(db, providersFromEnv({ fake }));
  const { ensureBucket } = await import('./store.ts');
  console.log(await ensureBucket() ? 'media: files go to object storage' : 'media: no object storage set up (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY): files stay in the database');
  const port = Number(process.env.PORT ?? 4200);
  const server = startMediaServer(new LocalMedia(db), port);
  const loops = startLoops({ service: 'media', db, bus: bus(), handlers: mediaHandlers(db), timed: mediaTimed(db) });
  const worker = startMediaWorker(db, gateway);
  stopOnSignal('media', { server, stop: [loops, worker], db, bus: bus(), graceMs: 110_000 });
  console.log(`media: listening on ${port}${process.env.REDIS_URL ? ', events through Redis' : ' (no REDIS_URL: events stay in this process)'}`);
}
