/**
 * Background jobs in Postgres. A stage can take minutes, so the screens enqueue a job and poll;
 * a worker process (npm run worker) runs them. Rows are claimed with SKIP LOCKED, so several
 * workers can run side by side without taking the same job.
 */
import { notifyOwner, stageMessage } from '../push.ts';
import { CapReached, ModelRefusal, type Gateway } from '../ai/gateway.ts';
import type { Db } from '../db.ts';
import { Refusal, type Platform } from '../gate.ts';
import { STAGES, StageFailure, type StageName } from './stages.ts';
import { generateFollowups } from '../followups.ts';
import { suggestFromMeta } from '../prefill.ts';
import { learnPreferences, runCreative } from '../creative.ts';
import { runPublish } from '../publish.ts';
import { runBanners } from '../openweb/banners.ts';
import { runDisplay } from '../openweb/display.ts';

const MAX_ATTEMPTS = 3;

export interface Job {
  id: number;
  client_id: string;
  campaign_id: string | null;
  /** A campaign stage, or 'interview_followup' (business-level, no campaign). */
  stage: StageName | 'interview_followup' | 'interview_prefill' | 'creative' | 'creative_learn' | 'publish' | 'banners' | 'publish_display';
  payload?: { creative_id?: number; publication_id?: number; banner_set_id?: number; web_campaign_id?: number } | null;
  status: 'queued' | 'running' | 'done' | 'failed';
  attempts: number;
  owner_message: string | null;
}

/** Queues a stage. If the same stage is already queued or running for this campaign, returns that job instead. */
export async function enqueue(db: Db, opts: { clientId: string; campaignId: string; stage: StageName; requestedBy?: 'owner' | 'admin' }): Promise<number> {
  return db.tx(async (q) => {
    // Serialise enqueues per campaign so a double click cannot queue the stage twice.
    await q.one('SELECT id FROM campaigns WHERE id = ? AND client_id = ? FOR UPDATE', [opts.campaignId, opts.clientId]);
    const open = await q.one<{ id: number }>("SELECT id FROM jobs WHERE campaign_id = ? AND stage = ? AND status IN ('queued', 'running')", [opts.campaignId, opts.stage]);
    if (open) return open.id;
    const row = await q.one<{ id: number }>('INSERT INTO jobs (client_id, campaign_id, stage, requested_by) VALUES (?,?,?,?) RETURNING id',
      [opts.clientId, opts.campaignId, opts.stage, opts.requestedBy ?? 'owner']);
    return row!.id;
  });
}

export const latestJob = (db: Db, campaignId: string) =>
  db.one<Job>('SELECT id, client_id, campaign_id, stage, status, attempts, owner_message FROM jobs WHERE campaign_id = ? ORDER BY id DESC LIMIT 1', [campaignId]);

/** Claims and runs one ready job. Returns false when there was nothing to do. */
export async function runNextJob(platform: Platform, gateway: Gateway): Promise<boolean> {
  const { db } = platform;
  const job = await db.one<Job>(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = now()
     WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_after <= now() ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, client_id, campaign_id, stage, status, attempts, owner_message, payload`);
  if (!job) return false;

  try {
    if (job.stage === 'interview_followup') await generateFollowups(db, gateway, job.client_id);
    else if (job.stage === 'interview_prefill') await suggestFromMeta(db, gateway, job.client_id);
    else if (job.stage === 'creative') await runCreative(db, gateway, job.client_id, Number(job.payload?.creative_id));
    else if (job.stage === 'creative_learn') await learnPreferences(db, gateway, job.client_id);
    else if (job.stage === 'publish') await runPublish(db, job.client_id, Number(job.payload?.publication_id));
    else if (job.stage === 'banners') await runBanners(db, gateway, job.client_id, Number(job.payload?.banner_set_id));
    else if (job.stage === 'publish_display') await runDisplay(db, job.client_id, Number(job.payload?.web_campaign_id));
    else await STAGES[job.stage]({ platform, gateway, clientId: job.client_id, campaignId: job.campaign_id! });
    await db.run("UPDATE jobs SET status = 'done', updated_at = now() WHERE id = ?", [job.id]);
    await tellOwner(db, job, true);
  } catch (err) {
    const technical = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    // An answer, not an outage: do not retry, and tell the owner why.
    const final = err instanceof StageFailure || err instanceof CapReached || err instanceof ModelRefusal || err instanceof Refusal;
    if (!final && job.attempts < MAX_ATTEMPTS) {
      const backoffSeconds = 30 * 2 ** (job.attempts - 1);
      await db.run(`UPDATE jobs SET status = 'queued', error = ?, run_after = now() + make_interval(secs => ${backoffSeconds}), updated_at = now() WHERE id = ?`, [technical, job.id]);
    } else {
      const ownerMessage =
        err instanceof StageFailure || err instanceof CapReached ? err.message
        : err instanceof ModelRefusal ? 'We could not write this part for your business. Our team has been told and will look at it.'
        : 'Something went wrong while writing this part. Our team has been told. You can try again.';
      await db.run("UPDATE jobs SET status = 'failed', error = ?, owner_message = ?, updated_at = now() WHERE id = ?", [technical, ownerMessage, job.id]);
      await tellOwner(db, job, false, ownerMessage);
    }
  }
  return true;
}

/** A push to the owner's phone when a campaign stage they are waiting for finishes or fails. Never throws. */
async function tellOwner(db: Db, job: Job, ok: boolean, ownerMessage?: string) {
  if (!job.campaign_id || !(job.stage in STAGES)) return;
  const m = stageMessage(job.stage, job.campaign_id, ok, ownerMessage);
  if (m) await notifyOwner(db, job.client_id, m, { kind: `stage_${job.stage}`, dedupeKey: `job:${job.id}:${ok ? 'done' : 'failed'}` });
}

/** Jobs left "running" by a worker that died are put back in the queue. */
export const requeueStale = (db: Db) =>
  db.run("UPDATE jobs SET status = 'queued', updated_at = now() WHERE status = 'running' AND updated_at < now() - interval '30 minutes'");
