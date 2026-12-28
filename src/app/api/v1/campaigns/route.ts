import { latestJob, enqueue } from '../../../../core/pipeline/jobs.ts';
import { campaignStartBlock } from '../../../../core/usage.ts';
import { ApiError, body, ok, requireApiSession, route, str, tool } from '../../../../web/api.ts';
import { db } from '../../../../web/server.ts';

/** The business's campaigns, newest first, with where each one stands. */
export const GET = route(async (req) => {
  const s = await requireApiSession(req);
  const d = await db();
  const rows = await d.all<{ id: string; goal: string | null; created_at: Date }>('SELECT id, goal, created_at FROM campaigns WHERE client_id = ? ORDER BY created_at DESC LIMIT 100', [s.clientId]);
  const campaigns = [];
  for (const r of rows) {
    const c = await tool(s, 'get_campaign', { campaign_id: r.id });
    const job = await latestJob(d, r.id);
    campaigns.push({ campaign_id: r.id, goal: r.goal, created_at: r.created_at, stage: c.stage, job_status: job?.status ?? null });
  }
  return ok({ campaigns });
});

/** Starts a campaign and queues its first step (offers). */
export const POST = route(async (req) => {
  const s = await requireApiSession(req);
  const b = await body(req);
  const blocked = await campaignStartBlock(await db(), s.clientId);
  if (blocked) throw new ApiError(402, 'plan', blocked);
  const { campaign_id } = await tool<{ campaign_id: string }>(s, 'start_campaign', str(b, 'goal') ? { goal: str(b, 'goal') } : {});
  await enqueue(await db(), { clientId: s.clientId, campaignId: campaign_id, stage: 'offers' });
  return ok({ campaign_id }, 201);
});
