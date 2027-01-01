/** Where a campaign is: one rule for the step, and a light list of a business's campaigns for menus and lists. */
import type { Db } from '../db.ts';

export type Stage = 'offers' | 'offer_approval' | 'angles' | 'angle_approval' | 'hooks' | 'critic' | 'selection' | 'copy_and_briefs' | 'tracking_plan' | 'complete';

/** What exists so far. Hooks leave out the discarded ones. */
export interface Progress { offers: number; offer_ok: boolean; angles: number; angle_ok: boolean; hooks: number; unscored: boolean; starred: boolean; copy: boolean; tracking: boolean }

export function stageOf(p: Progress): Stage {
  if (!p.offers) return 'offers';
  if (!p.offer_ok) return 'offer_approval';
  if (!p.angles) return 'angles';
  if (!p.angle_ok) return 'angle_approval';
  if (!p.hooks) return 'hooks';
  if (p.unscored) return 'critic';
  if (!p.starred) return 'selection';
  if (!p.copy) return 'copy_and_briefs';
  return p.tracking ? 'complete' : 'tracking_plan';
}

/**
 * The step to show an owner. A campaign counts as ready for its ads from the first starred hook, but the owner may
 * still be starring: they stay on that step until they press "Write my ads", which queues the copy job.
 */
export const shownStage = (stage: string, job: { stage: string } | null | undefined): string =>
  stage === 'copy_and_briefs' && job?.stage !== 'copy' ? 'selection' : stage;

export interface CampaignListItem { id: string; goal: string | null; created_at: Date; stage: string; job_status: string | null }

/**
 * A business's campaigns, newest first, with the step to show. One query, read on every page by the menu, so it does
 * not go through the tools, whose hourly limit is there for real work.
 */
export async function listCampaigns(db: Db, clientId: string, limit = 100): Promise<CampaignListItem[]> {
  const rows = await db.all<Progress & { id: string; goal: string | null; created_at: Date; job_stage: string | null; job_status: string | null }>(
    `SELECT c.id, c.goal, c.created_at, c.copy_and_briefs IS NOT NULL AS copy, c.tracking_plan IS NOT NULL AS tracking,
            o.n AS offers, o.ok AS offer_ok, a.n AS angles, a.ok AS angle_ok, h.n AS hooks, h.unscored, h.starred, j.stage AS job_stage, j.status AS job_status
       FROM campaigns c
       CROSS JOIN LATERAL (SELECT count(*)::int AS n, coalesce(bool_or(approved), false) AS ok FROM offers WHERE campaign_id = c.id AND client_id = c.client_id) o
       CROSS JOIN LATERAL (SELECT count(*)::int AS n, coalesce(bool_or(approved), false) AS ok FROM angles WHERE campaign_id = c.id AND client_id = c.client_id) a
       CROSS JOIN LATERAL (SELECT count(*)::int AS n, coalesce(bool_or(critic_score IS NULL), false) AS unscored, coalesce(bool_or(selected), false) AS starred
                             FROM hooks WHERE campaign_id = c.id AND client_id = c.client_id AND NOT discarded) h
       LEFT JOIN LATERAL (SELECT stage, status FROM jobs WHERE campaign_id = c.id ORDER BY id DESC LIMIT 1) j ON true
      WHERE c.client_id = ? ORDER BY c.created_at DESC LIMIT ?`, [clientId, limit]);
  return rows.map((r) => ({ id: r.id, goal: r.goal, created_at: r.created_at, job_status: r.job_status, stage: shownStage(stageOf(r), r.job_stage ? { stage: r.job_stage } : null) }));
}
