import { answerFollowup } from '../../../../../../core/followups.ts';
import { ApiError, body, ok, requireApiSession, route, str } from '../../../../../../web/api.ts';
import { db } from '../../../../../../web/server.ts';

/** Answers (or, with { "skip": true }, skips) one of Craft's follow-up questions. */
export const POST = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const s = await requireApiSession(req);
  const b = await body(req);
  const skip = b.skip === true;
  const answer = skip ? null : str(b, 'answer');
  if (!skip && !answer) throw new ApiError(400, 'missing', 'Please answer before saving, or skip this question.');
  try {
    await answerFollowup(await db(), s.clientId, Number((await params).id), answer);
  } catch {
    throw new ApiError(404, 'not_found', 'That question is no longer available.');
  }
  return ok({ saved: true });
});
