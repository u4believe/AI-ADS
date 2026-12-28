import { interviewQuestions } from '../../../../../core/mobileview.ts';
import { ApiError, body, ok, requireApiSession, route, str, tool } from '../../../../../web/api.ts';

/** Saves one answer. A multiple-choice answer is a list of values; the rest are text. */
export const POST = route(async (req) => {
  const s = await requireApiSession(req);
  const b = await body(req);
  const raw = b.answer;
  const answer = Array.isArray(raw) ? raw.map((v) => String(v).trim()).filter(Boolean).join(',') : typeof raw === 'number' ? String(raw) : str(b, 'answer');
  if (!answer) throw new ApiError(400, 'missing', 'Please answer before saving, or skip this question.');
  await tool(s, 'save_interview_answer', { question: str(b, 'question'), answer }).catch((e) => {
    if (e instanceof ApiError) throw new ApiError(400, 'invalid', e.message.replace(/^Invalid input for save_interview_answer — answer: /, ''));
    throw e;
  });
  const { profile } = await tool(s, 'get_business_profile');
  return ok({ saved: true, questions: interviewQuestions(profile) });
});
