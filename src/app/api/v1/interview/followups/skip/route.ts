import { skipRemaining } from '../../../../../../core/followups.ts';
import { ok, requireApiSession, route } from '../../../../../../web/api.ts';
import { db } from '../../../../../../web/server.ts';

/** Skips the rest of the follow-up questions. */
export const POST = route(async (req) => {
  const s = await requireApiSession(req);
  await skipRemaining(await db(), s.clientId);
  return ok({ skipped: true });
});
