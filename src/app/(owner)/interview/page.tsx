import Link from 'next/link';
import { redirect } from 'next/navigation';
import { answerLabel, multiValues, questionsFor } from '../../../core/interview.ts';
import { askMoreFollowupsAction, saveAnswerAction, saveFollowupAction, skipFollowupsAction } from '../../../web/actions.ts';
import { AutoRefresh, DictateButton } from '../../../web/components/client.tsx';
import { currentFollowups, followupState, MAX_ROUNDS, requestFollowups } from '../../../core/followups.ts';
import { suggestionsFor } from '../../../core/prefill.ts';
import { connections } from '../../../core/services.ts';
import { Button, ButtonLink, Card, ErrorFromQuery, inputClass, Notice, Page } from '../../../web/components/ui.tsx';
import { asOwnerOk, db, requireOwner } from '../../../web/server.ts';

/** One question per screen. Saves as it goes, so the owner can stop and resume. */
export default async function Interview({ searchParams }: { searchParams: Promise<{ q?: string; error?: string; review?: string; followup?: string; connected?: string }> }) {
  const s = await requireOwner();
  const { q, error, review, followup, connected } = await searchParams;
  const { profile } = await asOwnerOk(s, 'get_business_profile');
  const questions = questionsFor(profile.business_type as string | undefined);
  const answered = questions.filter((x) => x.key in profile).length;

  // One AI follow-up question on its own screen.
  if (followup) {
    const list = await currentFollowups(await db(), s.clientId);
    const f = list.find((x) => x.id === Number(followup));
    if (!f) redirect('/interview?review=1');
    const from = review ? 'review' : '';
    return (
      <Page title="A few questions about your business" lead="Craft read your answers and has a few questions just for your business. Each answer makes your offers and ads more specific.">
        <ErrorFromQuery error={error} />
        <Card>
          <form action={saveFollowupAction} className="space-y-5">
            <input type="hidden" name="id" value={f!.id} />
            <input type="hidden" name="from" value={from} />
            <div>
              <p className="text-sm text-muted">Question {list.indexOf(f!) + 1} of {list.length}</p>
              <h2 className="mt-1 text-xl font-semibold">{f!.question}</h2>
              {f!.why && <p className="mt-1 text-sm text-muted">{f!.why}</p>}
            </div>
            <div className="space-y-2">
              <textarea id="answer" name="answer" rows={3} defaultValue={f!.answer ?? ''} autoFocus className={inputClass} />
              <DictateButton target="answer" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit">Save and continue</Button>
              <Button type="submit" name="skip" value="1" variant="secondary" formNoValidate>Skip</Button>
            </div>
          </form>
        </Card>
        {!from && (
          <form action={skipFollowupsAction} className="text-right">
            <button type="submit" className="text-sm text-muted hover:text-ink">Skip the rest and continue</button>
          </form>
        )}
      </Page>
    );
  }

  // Without a question named: the first required one still unanswered. Optional ones are offered in order as the owner
  // goes through (and stay on the answers page), so a skipped optional question never pulls the owner back.
  const current = q ? questions.find((x) => x.key === q) : review ? undefined : questions.find((x) => x.required && !(x.key in profile));
  if (!current) {
    const requiredDone = questions.filter((x) => x.required).every((x) => x.key in profile);
    // The standard questions are done: Craft's own follow-up questions for this business, then the margin check.
    if (!review && requiredDone) {
      let state = await followupState(await db(), s.clientId);
      if (state.status === 'none' && (await requestFollowups(await db(), s.clientId))) state = await followupState(await db(), s.clientId);
      if (state.status === 'ask') redirect(`/interview?followup=${state.next.id}`);
      if (state.status !== 'preparing') redirect('/margin');
      return (
        <Page title="A few questions about your business" lead="Craft is reading your answers and preparing a few questions just for your business. This takes a few seconds.">
          {!state.stuck && <AutoRefresh every={3000} />}
          <Card>
            <p className="text-sm text-muted">{state.stuck ? 'This is taking longer than it should. You can carry on now and answer them later from “Your business”.' : 'Preparing your questions…'}</p>
            <form action={skipFollowupsAction} className="mt-4">
              <Button type="submit" variant={state.stuck ? 'primary' : 'secondary'}>Skip and continue</Button>
            </form>
          </Card>
        </Page>
      );
    }
    const firstUnanswered = questions.find((x) => !(x.key in profile));
    const followups = await currentFollowups(await db(), s.clientId);
    const suggestionMap = await suggestionsFor(await db(), s.clientId);
    const suggested = questions.filter((x) => suggestionMap.has(x.key));
    const rounds = (await (await db()).one<{ n: number }>("SELECT COUNT(*)::int AS n FROM jobs WHERE client_id = ? AND stage = 'interview_followup'", [s.clientId]))!.n;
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
      <Page title="Business interview" lead="Everything you told us. Change any answer — new campaigns use the latest.">
        {suggested.length > 0 && <Notice>Craft found answers in your Meta ads for {suggested.length} question{suggested.length > 1 ? 's' : ''}. <Link href={`/interview?q=${suggested[0].key}`} className="underline">Check them</Link> — nothing is saved until you do.</Notice>}
        <Card>
          <dl className="divide-y divide-line">
            {questions.map((x) => (
              <div key={x.key} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <dt className="text-sm text-muted">{x.ask}</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap">{x.key in profile ? answerLabel(x, profile[x.key]) : suggestionMap.has(x.key) ? <span className="text-muted">Suggestion from your Meta ads: {answerLabel(x, suggestionMap.get(x.key)!.value)}</span> : <span className="text-muted">Not answered</span>}</dd>
                </div>
                <Link href={`/interview?q=${x.key}`} className="text-sm font-medium text-accent hover:underline">Change</Link>
              </div>
            ))}
          </dl>
        </Card>
        {followups.length > 0 && (
          <Card>
            <h2 className="font-semibold">Craft's questions for your business</h2>
            <dl className="mt-2 divide-y divide-line">
              {followups.map((f) => (
                <div key={f.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <dt className="text-sm text-muted">{f.question}</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap">{f.answer ?? <span className="text-muted">{f.skipped ? 'Skipped' : 'Not answered'}</span>}</dd>
                  </div>
                  <Link href={`/interview?followup=${f.id}&review=1`} className="text-sm font-medium text-accent hover:underline">Change</Link>
                </div>
              ))}
            </dl>
          </Card>
        )}
        {requiredDone && rounds < MAX_ROUNDS && (
          <form action={askMoreFollowupsAction}>
            <button type="submit" className="text-sm text-muted hover:text-ink">{followups.length ? 'Changed your answers? Ask me new questions' : 'Ask me a few questions about my business'}</button>
          </form>
        )}
        {next}
      </Page>
    );
  }

  const index = questions.findIndex((x) => x.key === current.key);
  // The next question in order, answered or not: "Save and continue" and "Skip" both go there.
  const nextQuestion = questions[index + 1];
  // An unanswered question may have a suggestion from the owner's own Meta ads: pre-filled, never saved for them.
  const suggestion = current.key in profile ? undefined : (await suggestionsFor(await db(), s.clientId)).get(current.key);
  const value = current.key in profile ? String(profile[current.key]) : suggestion?.value ?? '';
  // Early in the interview, owners who already advertise can connect Meta and have answers suggested from their ads.
  const offerMeta = answered < 4 && connected !== 'meta' && (await connections().setup('meta')).ready
    && !(await connections().list(s.clientId)).some((c) => c.platform === 'meta');
  return (
    <Page title="Business interview">
      <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-label={`${answered} of ${questions.length} answered`}>
        <div className="h-full bg-ink transition-all" style={{ width: `${Math.round((answered / questions.length) * 100)}%` }} />
      </div>
      <ErrorFromQuery error={error} />
      {connected === 'meta' && <Notice tone="good">Meta connected. Craft is reading your recent ads: answers it can suggest will appear pre-filled as you go.</Notice>}
      {offerMeta && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-line p-4">
          <p className="min-w-0 flex-1 text-sm text-body"><span className="font-medium text-ink">Already advertise on Facebook or Instagram?</span> Connect your Meta account and Craft fills in what it can from your ads — you check each answer before it is saved. It changes nothing in your ad account.</p>
          <a href="/api/connections/meta/start?return=interview" className="shrink-0 rounded-lg bg-[#1877F2] px-4 py-2 text-sm font-medium text-[#fff] hover:opacity-90">Connect Meta</a>
        </div>
      )}
      <Card>
        <form action={saveAnswerAction} className="space-y-5">
          <input type="hidden" name="question" value={current.key} />
          {/* After the last question: on to the margin check if the required answers are in, otherwise back to the first gap. */}
          <input type="hidden" name="next" value={nextQuestion ? `/interview?q=${nextQuestion.key}` : '/interview'} />
          <div>
            <p className="text-sm text-muted">Question {index + 1} of {questions.length}</p>
            <h2 className="serif mt-1 text-[24px] leading-tight">{current.ask}</h2>
            {current.hint && <p className="mt-1 text-sm text-muted">{current.hint}</p>}
          </div>
          {suggestion && <Notice>Suggested from your Meta ads — check it, then save. <span className="text-muted">{suggestion.evidence}</span></Notice>}
          {current.kind === 'multi_choice' ? (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm text-muted">Choose all that apply.</legend>
              {current.choices!.map((c) => (
                <label key={c.value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 has-[:checked]:border-ink has-[:checked]:bg-card has-[:checked]:ring-1 has-[:checked]:ring-ink">
                  <input type="checkbox" name="answer" value={c.value} defaultChecked={multiValues(value).includes(c.value)} className="accent-[var(--color-brand)]" />
                  <span>{c.label}</span>
                </label>
              ))}
            </fieldset>
          ) : current.kind === 'choice' ? (
            <fieldset className="space-y-2">
              <legend className="sr-only">{current.ask}</legend>
              {current.choices!.map((c) => (
                <label key={c.value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 has-[:checked]:border-ink has-[:checked]:bg-card has-[:checked]:ring-1 has-[:checked]:ring-ink">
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
