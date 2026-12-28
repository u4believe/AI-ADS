import { enqueue } from '../../../../../../core/pipeline/jobs.ts';
import { ApiError, body, ok, requireApiSession, route, str, tool } from '../../../../../../web/api.ts';
import { db } from '../../../../../../web/server.ts';

const RETRYABLE = new Set(['offers', 'angles', 'hooks', 'copy']);

/** Runs a failed step again: { "stage": "offers" | "angles" | "hooks" | "copy" }. */
export const POST = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  const { id } = await params;
  const stage = str(await body(req), 'stage');
  if (!RETRYABLE.has(stage)) throw new ApiError(400, 'invalid', 'That step cannot be run again.');
  await tool(s, 'get_campaign', { campaign_id: id });   // the campaign must be this business's
  await enqueue(await db(), { clientId: s.clientId, campaignId: id, stage: stage as 'offers' });
  return ok({ queued: stage });
});
