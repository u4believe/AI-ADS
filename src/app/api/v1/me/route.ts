import { missingRequired } from '../../../../core/interview.ts';
import { plansEnabled, usageFor } from '../../../../core/usage.ts';
import { API_VERSION, ok, requireApiSession, route, tool } from '../../../../web/api.ts';
import { db } from '../../../../web/server.ts';

/** Who is signed in, their business, where they are in the interview, and their AI allowance. */
export const GET = route(async (req) => {
  const s = await requireApiSession(req);
  const { profile } = await tool(s, 'get_business_profile');
  const u = await usageFor(await db(), s.clientId);
  return ok({
    api_version: API_VERSION,
    user: { id: s.userId, email: s.email },
    business: { id: s.clientId, name: (profile.business_name as string | undefined) ?? s.businessName, type: (profile.business_type as string | undefined) ?? null },
    interview: { missing_required: missingRequired(profile) },
    plan: { plans_enabled: plansEnabled(), active: u.active, name: u.plan ?? null, ai_left_usd: Math.round(u.ai_left_usd_micro / 10_000) / 100 },
  });
});
