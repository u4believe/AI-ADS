import { packageSections } from '../../../../../../core/mobileview.ts';
import { ok, requireApiSession, route, tool } from '../../../../../../web/api.ts';

/** The finished package as sections of copyable items. Refused until the campaign is complete. */
export const GET = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  return ok(packageSections(await tool(s, 'get_campaign_package', { campaign_id: (await params).id })));
});
