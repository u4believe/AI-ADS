/** Media's own job queue: pictures and videos, preference learning, and banners. Claimed with SKIP LOCKED, so several media workers can run. */
import type { Gateway } from '../../core/ai/gateway.ts';
import { CapReached } from '../../core/ai/gateway.ts';
import type { Db } from '../../core/db.ts';
import { BannerError, runBanners } from './banners.ts';
import { CreativeError, learnPreferences, runCreative } from './creative.ts';

const MAX_ATTEMPTS = 3;

export async function runNextMediaJob(db: Db, gateway: Gateway, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const job = await db.one<{ id: number; client_id: string; kind: string; payload: any; attempts: number }>(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = now()
     WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_after <= now() ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, client_id, kind, payload, attempts`);
  if (!job) return false;
  try {
    if (job.kind === 'creative') await runCreative(db, gateway, job.client_id, Number(job.payload?.creative_id), fetchImpl);
    else if (job.kind === 'creative_learn') await learnPreferences(db, gateway, job.client_id);
    else if (job.kind === 'banners') await runBanners(db, gateway, job.client_id, Number(job.payload?.banner_set_id), fetchImpl);
    await db.run("UPDATE jobs SET status = 'done', updated_at = now() WHERE id = ?", [job.id]);
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const final = err instanceof CreativeError || err instanceof BannerError || err instanceof CapReached;
    if (!final && job.attempts < MAX_ATTEMPTS) {
      await db.run(`UPDATE jobs SET status = 'queued', error = ?, run_after = now() + make_interval(secs => ${30 * 2 ** (job.attempts - 1)}), updated_at = now() WHERE id = ?`, [message, job.id]);
    } else {
      await db.run("UPDATE jobs SET status = 'failed', error = ?, updated_at = now() WHERE id = ?", [message, job.id]);
    }
  }
  return true;
}

/** Jobs left "running" by a worker that died go back in the queue. */
export const requeueStaleMedia = (db: Db) =>
  db.run("UPDATE jobs SET status = 'queued', updated_at = now() WHERE status = 'running' AND updated_at < now() - interval '30 minutes'");
