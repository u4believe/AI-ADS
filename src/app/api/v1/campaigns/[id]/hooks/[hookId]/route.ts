import { body, ok, requireApiSession, route, tool } from '../../../../../../../web/api.ts';

/** Stars or unstars a hook: { "selected": true | false }. */
export const POST = route(async (req, { params }: { params: Promise<{ id: string; hookId: string }> }) => {
  const s = await requireApiSession(req);
  const { id, hookId } = await params;
  await tool(s, 'record_selection', { campaign_id: id, hook_id: hookId, selected: (await body(req)).selected === true });
  return ok({ saved: true });
});
