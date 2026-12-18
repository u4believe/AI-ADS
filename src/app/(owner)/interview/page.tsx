import Link from 'next/link';
import { redirect } from 'next/navigation';
import { answerLabel, multiValues, questionsFor } from '../../../core/interview.ts';
import { saveAnswerAction } from '../../../web/actions.ts';
import { DictateButton } from '../../../web/components/client.tsx';
import { Button, ButtonLink, Card, ErrorFromQuery, inputClass, Page } from '../../../web/components/ui.tsx';
import { asOwnerOk, requireOwner } from '../../../web/server.ts';

/** One question per screen. Saves as it goes, so the owner can stop and resume. */
export default async function Interview({ searchParams }: { searchParams: Promise<{ q?: string; error?: string; review?: string }> }) {
  const s = await requireOwner();
  const { q, error, review } = await searchParams;
  const { profile } = await asOwnerOk(s, 'get_business_profile');
  const questions = questionsFor(profile.business_type as string | undefined);
  const answered = questions.filter((x) => x.key in profile).length;

  const current = q ? questions.find((x) => x.key === q) : review ? undefined : questions.find((x) => !(x.key in profile));
  if (!current) {
    const requiredDone = questions.filter((x) => x.required).every((x) => x.key in profile);
    if (!review && requiredDone) redirect('/margin');
    const firstUnanswered = questions.find((x) => !(x.key in profile));
    const firstRequiredUnanswered = questions.find((x) => x.required && !(x.key in profile));
    // Always a way on from here: answer what is left, or go on to the margin check.
    const next = (
      <div className="flex flex-wrap items-center gap-3">
        {requiredDone
          ? <ButtonLink href="/margin">Continue to margin check</ButtonLink>
          : <ButtonLink href={`/interview?q=${firstRequiredUnanswered!.key}`}>Continue answering</ButtonLink>}
        {requiredDone && firstUnanswered && <ButtonLink href={`/interview?q=${firstUnanswered.key}`} variant="secondary">Answer the rest</ButtonLink>}
        <span className="text-sm text-muted">{answered} of {questions.length} answered{!requiredDone ? ' · the margin check opens once the required questions are done' : ''}</span>
      </div>
    );
    return (
      <Page title="Your business" lead="Everything you told us. Change any answer — new campaigns use the latest.">
        <Card>
          <dl className="divide-y divide-line">
            {questions.map((x) => (
              <div key={x.key} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <dt className="text-sm text-muted">{x.ask}</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap">{x.key in profile ? answerLabel(x, profile[x.key]) : <span className="text-muted">Not answered</span>}</dd>
                </div>
                <Link href={`/interview?q=${x.key}`} className="text-sm font-medium text-brand hover:underline">Change</Link>
              </div>
            ))}
          </dl>
        </Card>
        {next}
      </Page>
    );
  }

  const index = questions.findIndex((x) => x.key === current.key);
  // The next question in order, answered or not: "Save and continue" and "Skip" both go there.
  const nextQuestion = questions[index + 1];
  const value = current.key in profile ? String(profile[current.key]) : '';
  return (
    <Page title="Your business">
      <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-label={`${answered} of ${questions.length} answered`}>
        <div className="bg-gradient-brand h-full transition-all" style={{ width: `${Math.round((answered / questions.length) * 100)}%` }} />
      </div>
      <ErrorFromQuery error={error} />
      <Card>
        <form action={saveAnswerAction} className="space-y-5">
          <input type="hidden" name="question" value={current.key} />
          {/* After the last question: on to the margin check if the required answers are in, otherwise back to the first gap. */}
          <input type="hidden" name="next" value={nextQuestion ? `/interview?q=${nextQuestion.key}` : '/interview'} />
          <div>
            <p className="text-sm text-muted">Question {index + 1} of {questions.length}</p>
            <h2 className="mt-1 text-xl font-semibold">{current.ask}</h2>
            {current.hint && <p className="mt-1 text-sm text-muted">{current.hint}</p>}
          </div>
          {current.kind === 'multi_choice' ? (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm text-muted">Choose all that apply.</legend>
              {current.choices!.map((c) => (
                <label key={c.value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                  <input type="checkbox" name="answer" value={c.value} defaultChecked={multiValues(value).includes(c.value)} className="accent-[var(--color-brand)]" />
                  <span>{c.label}</span>
                </label>
              ))}
            </fieldset>
          ) : current.kind === 'choice' ? (
            <fieldset className="space-y-2">
              <legend className="sr-only">{current.ask}</legend>
              {current.choices!.map((c) => (
                <label key={c.value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                  <input type="radio" name="answer" value={c.value} defaultChecked={value === c.value} required className="accent-[var(--color-brand)]" />
                  <span>{c.label}</span>
                </label>
              ))}
            </fieldset>
          ) : current.kind === 'naira' ? (
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">₦</span>
              <input id="answer" name="answer" inputMode="numeric" defaultValue={value} required={current.required} autoFocus className={`${inputClass} pl-8 tabular-nums`} placeholder="0" />
            </div>
          ) : (
            <div className="space-y-2">
              {current.kind === 'long_text'
                ? <textarea id="answer" name="answer" rows={4} defaultValue={value} required={current.required} autoFocus className={inputClass} />
                : <input id="answer" name="answer" defaultValue={value} required={current.required} autoFocus className={inputClass} />}
              <DictateButton target="answer" />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit">{nextQuestion ? 'Save and continue' : 'Save and finish'}</Button>
            {nextQuestion && <ButtonLink href={`/interview?q=${nextQuestion.key}`} variant="secondary">Skip</ButtonLink>}
            <Link href="/interview?review=1" className="ml-auto text-sm text-muted hover:text-ink">See all answers</Link>
          </div>
        </form>
      </Card>
    </Page>
  );
}
