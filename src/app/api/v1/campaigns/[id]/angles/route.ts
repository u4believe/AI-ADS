import { enqueue } from '../../../../../../core/pipeline/jobs.ts';
import { ApiError, body, ok, requireApiSession, route, tool } from '../../../../../../web/api.ts';
import { db } from '../../../../../../web/server.ts';

/** The owner keeps exactly three angles; Craft starts on the hooks. */
export const POST = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  const { id } = await params;
  const ids = (await body(req)).angle_ids;
  if (!Array.isArray(ids) || ids.length !== 3) throw new ApiError(400, 'invalid', `Choose exactly three angles.`);
  await tool(s, 'approve_angles', { campaign_id: id, angle_ids: ids.map(String) });
  await enqueue(await db(), { clientId: s.clientId, campaignId: id, stage: 'hooks' });
  return ok({ next: 'hooks' });
});
