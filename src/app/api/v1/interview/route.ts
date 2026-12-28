import { followupState, requestFollowups } from '../../../../core/followups.ts';
import { interviewQuestions } from '../../../../core/mobileview.ts';
import { ok, requireApiSession, route, tool } from '../../../../web/api.ts';
import { db } from '../../../../web/server.ts';

/**
 * The business's questions (worded for its type), the answers so far, and the AI follow-up questions. Once every
 * required question is answered, the first round of follow-ups is asked for, as on the website.
 */
export const GET = route(async (req) => {
  const s = await requireApiSession(req);
  const { profile } = await tool(s, 'get_business_profile');
  const questions = interviewQuestions(profile);
  const requiredDone = questions.filter((q) => q.required).every((q) => q.answered);
  const d = await db();
  let followups = await followupState(d, s.clientId);
  if (requiredDone && followups.status === 'none' && (await requestFollowups(d, s.clientId))) followups = await followupState(d, s.clientId);
  return ok({ questions, required_done: requiredDone, followups });
});
