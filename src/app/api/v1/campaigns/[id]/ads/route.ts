import { enqueue } from '../../../../../../core/pipeline/jobs.ts';
import { ApiError, ok, requireApiSession, route, tool } from '../../../../../../web/api.ts';
import { db } from '../../../../../../web/server.ts';

/** With at least one hook starred, Craft writes the ads and the tracking plan. */
export const POST = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  const { id } = await params;
  const c = await tool(s, 'get_campaign', { campaign_id: id });
  if (!c.hooks.some((h: { selected: boolean }) => h.selected)) throw new ApiError(409, 'refused', 'Star at least one hook first.');
  await enqueue(await db(), { clientId: s.clientId, campaignId: id, stage: 'copy' });
  return ok({ next: 'copy' });
});
