import { enqueue } from '../../../../../../core/pipeline/jobs.ts';
import { body, ok, requireApiSession, route, str, tool } from '../../../../../../web/api.ts';
import { db } from '../../../../../../web/server.ts';

/** The owner chooses an offer (optionally edited); Craft starts on the angles. */
export const POST = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  const { id } = await params;
  const b = await body(req);
  const edits: Record<string, unknown> = {};
  for (const k of ['title', 'what_customer_gets'] as const) if (str(b, k)) edits[k] = str(b, k);
  for (const k of ['price_ngn', 'extra_cost_ngn'] as const) if (typeof b[k] === 'number') edits[k] = Math.round(b[k] as number);
  await tool(s, 'approve_offer', { campaign_id: id, offer_id: str(b, 'offer_id'), ...(Object.keys(edits).length ? { edits } : {}) });
  await enqueue(await db(), { clientId: s.clientId, campaignId: id, stage: 'angles' });
  return ok({ next: 'angles' });
});
