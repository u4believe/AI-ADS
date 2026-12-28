import { campaignView } from '../../../../../core/mobileview.ts';
import { latestJob } from '../../../../../core/pipeline/jobs.ts';
import { ok, requireApiSession, route, tool } from '../../../../../web/api.ts';
import { db } from '../../../../../web/server.ts';

/** One campaign: its step, what the owner must do (wait, act, retry or done), and the offers, angles and best hooks. */
export const GET = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  const { id } = await params;
  const c = await tool(s, 'get_campaign', { campaign_id: id });
  return ok(campaignView(c, await latestJob(await db(), id)));
});
