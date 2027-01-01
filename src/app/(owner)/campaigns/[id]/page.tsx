import { redirect } from 'next/navigation';
import { latestJob } from '../../../../core/pipeline/jobs.ts';
import { shownStage } from '../../../../core/pipeline/step.ts';
import { approveAnglesAction, approveOfferAction, retryStageAction, starHookAction, writeAdsAction } from '../../../../web/actions.ts';
import { AutoRefresh, ChooseThree } from '../../../../web/components/client.tsx';
import { Button, Card, ErrorFromQuery, inputClass, Notice, Page, Pill, Stepper, stepOf } from '../../../../web/components/ui.tsx';
import { asOwner, db, naira, requireOwner } from '../../../../web/server.ts';

const WRITING: Record<string, [string, string]> = {
  offers: ['Writing your offers', 'Checking your margin and building three offers that keep your profit. About a minute.'],
  angles: ['Writing your angles', 'Turning what makes customers hesitate into five ideas for your ads. About a minute.'],
  hooks: ['Writing your hooks', 'Writing thirty hooks, scoring every one, and replacing the weakest half. A few minutes.'],
  copy: ['Writing your ads', 'Ad text, video scripts and shot lists for each platform, then your tracking plan. A few minutes.'],
};

const STYLE_LABEL: Record<string, string> = { english: 'English', pidgin: 'Pidgin', mixed: 'Mixed' };

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const s = await requireOwner();
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const out = await asOwner(s, 'get_campaign', { campaign_id: id });
  if (!out.ok) redirect('/dashboard');
  const c = (out as { result: any }).result;
  if (c.stage === 'complete') redirect(`/campaigns/${id}/package`);
  const job = await latestJob(await db(), id);
  c.stage = shownStage(c.stage, job);
  const steps = <Stepper step={stepOf(c.stage)} />;
  const busy = job && (job.status === 'queued' || job.status === 'running');

  if (busy || (job?.status === 'done' && ['offers', 'angles', 'hooks', 'critic', 'copy_and_briefs', 'tracking_plan'].includes(c.stage))) {
    const [title, body] = WRITING[job!.stage] ?? ['Working on it', ''];
    return (
      <Page title={title} lead={body}>
        {steps}
        <AutoRefresh />
        <Card>
          <div className="flex items-center gap-3">
            <span className="h-3 w-3 animate-pulse rounded-full bg-brand" aria-hidden />
            <span className="text-sm text-muted">This page updates by itself. You can leave and come back.</span>
          </div>
        </Card>
      </Page>
    );
  }

  if (job?.status === 'failed') {
    return (
      <Page title="We hit a problem">
        {steps}
        <Notice tone="bad">{job.owner_message ?? 'Something went wrong while writing this part.'}</Notice>
        <form action={retryStageAction}>
          <input type="hidden" name="campaign_id" value={id} />
          <input type="hidden" name="stage" value={job.stage} />
          <Button type="submit">Try again</Button>
        </form>
      </Page>
    );
  }

  if (c.stage === 'offer_approval') {
    return (
      <Page title="Choose your offer" width="max-w-6xl" lead="Three different ways to make buying feel easy. The numbers show what each one leaves you per sale. Change anything before you choose.">
        {steps}
        <ErrorFromQuery error={error} />
        <div className="grid items-start gap-4 lg:grid-cols-3">
        {c.offers.map((o: any, i: number) => (
          <Card key={o.id}>
            <form action={approveOfferAction} className="space-y-4">
              <input type="hidden" name="campaign_id" value={id} />
              <input type="hidden" name="offer_id" value={o.id} />
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div><p className="text-[11px] font-bold tracking-[0.08em] text-muted uppercase">Offer {i + 1}</p><h2 className="serif text-[22px] leading-tight">{o.title}</h2></div>
                <span className="text-lg font-bold tabular-nums">{naira(o.price_ngn)}</span>
              </div>
              <p>{o.what_customer_gets}</p>
              <p className="text-sm text-muted">{o.rationale}</p>
              <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm">
                <div><dt className="text-muted">Costs you</dt><dd className="font-bold tabular-nums">{naira(o.numbers.cost_per_sale_ngn)}</dd></div>
                <div><dt className="text-muted">You keep</dt><dd className={`font-bold tabular-nums ${o.numbers.margin_ngn > 0 ? 'text-good' : 'text-bad'}`}>{naira(o.numbers.margin_ngn)}</dd></div>
                <div><dt className="text-muted">Max per customer</dt><dd className="font-bold tabular-nums">{naira(o.numbers.max_cost_per_customer_ngn)}</dd></div>
                <div><dt className="text-muted">Aim for</dt><dd className="font-bold tabular-nums">{naira(o.numbers.target_cost_per_customer_ngn)}</dd></div>
              </dl>
              {o.numbers.warning && <Notice tone="warn">{o.numbers.warning}</Notice>}
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-medium">Change this offer before choosing it</summary>
                <div className="mt-3 grid gap-3">
                  <label className="text-sm">Name<input name="title" defaultValue={o.title} className={inputClass} /></label>
                  <label className="text-sm">What the customer gets<textarea name="what_customer_gets" rows={3} defaultValue={o.what_customer_gets} className={inputClass} /></label>
                  <label className="text-sm">Price (₦)<input name="price_ngn" inputMode="numeric" defaultValue={o.price_ngn} className={inputClass} /></label>
                  <label className="text-sm">Extra cost to you per sale (₦)<input name="extra_cost_ngn" inputMode="numeric" defaultValue={o.extra_cost_ngn} className={inputClass} /></label>
                </div>
              </details>
              <Button type="submit" className="w-full">Choose this offer</Button>
            </form>
          </Card>
        ))}
        </div>
      </Page>
    );
  }

  if (c.stage === 'angle_approval') {
    return (
      <Page title="Choose three angles" lead="Each angle is a different reason to buy. The best ones speak strongly to some people — and put others off. Pick the three that fit your customers.">
        {steps}
        <ErrorFromQuery error={error} />
        <form action={approveAnglesAction}>
          <input type="hidden" name="campaign_id" value={id} />
          <ChooseThree>
            <div className="space-y-3">
              {c.angles.map((a: any) => (
                <label key={a.id} className="block cursor-pointer rounded-[14px] border border-line bg-card p-4 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" name="angle_id" value={a.id} className="mt-1.5 h-4 w-4 accent-[var(--color-brand)]" />
                    <div className="space-y-2">
                      <h2 className="font-semibold">{a.title}</h2>
                      <p>{a.description}</p>
                      <dl className="grid gap-2 text-sm sm:grid-cols-3">
                        <div><dt className="text-muted">For</dt><dd>{a.who_it_is_for}</dd></div>
                        <div><dt className="text-muted">Puts off</dt><dd>{a.who_it_repels}</dd></div>
                        <div><dt className="text-muted">Answers</dt><dd>{a.objection_answered}</dd></div>
                      </dl>
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </ChooseThree>
        </form>
      </Page>
    );
  }

  if (c.stage === 'selection') {
    const best = c.best_hook_ids.map((hid: string) => c.hooks.find((h: any) => h.id === hid));
    const angles = c.angles.filter((a: any) => a.approved);
    const starred = c.hooks.filter((h: any) => h.selected).length;
    return (
      <Page title="Star the hooks you like" lead="We wrote thirty, threw out the weakest half and replaced them. These are the best ten, grouped by angle. Star the ones that sound like your business — we write full ads for each.">
        {steps}
        <ErrorFromQuery error={error} />
        {angles.map((a: any) => {
          const hooks = best.filter((h: any) => h.angle_id === a.id);
          if (!hooks.length) return null;
          return (
            <section key={a.id} className="space-y-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{a.title}</h2>
              {hooks.map((h: any) => (
                <Card key={h.id} className={h.selected ? 'border-ink ring-1 ring-ink' : ''}>
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-2">
                      <p className="serif text-[20px] leading-snug">{h.text}</p>
                      <div className="flex flex-wrap gap-1.5">
                        <Pill tone="brand">{STYLE_LABEL[h.language_style] ?? h.language_style}</Pill>
                        <Pill>{h.platform}</Pill>
                        <Pill>Score {Math.round(h.critic_score * 10) / 10}</Pill>
                      </div>
                      <p className="text-sm text-muted">{h.critic_reason}</p>
                    </div>
                    <form action={starHookAction}>
                      <input type="hidden" name="campaign_id" value={id} />
                      <input type="hidden" name="hook_id" value={h.id} />
                      <input type="hidden" name="selected" value={h.selected ? 'false' : 'true'} />
                      <button aria-label={h.selected ? 'Remove star' : 'Star this hook'} aria-pressed={h.selected}
                        className={`text-2xl leading-none ${h.selected ? 'text-accent' : 'text-faint hover:text-ink'}`}>★</button>
                    </form>
                  </div>
                </Card>
              ))}
            </section>
          );
        })}
        <div className="sticky bottom-20 flex items-center justify-between gap-3 border-t border-line bg-page/95 py-3 backdrop-blur lg:bottom-0">
          <span className="text-sm text-muted">{starred} starred</span>
          <form action={writeAdsAction}>
            <input type="hidden" name="campaign_id" value={id} />
            <Button type="submit" disabled={!starred}>Write my ads</Button>
          </form>
        </div>
      </Page>
    );
  }

  // A stage is due but no job is queued (for example, after a deploy). Offer to carry on.
  const due = { offers: 'offers', angles: 'angles', hooks: 'hooks', critic: 'hooks', copy_and_briefs: 'copy', tracking_plan: 'copy' }[c.stage as string];
  return (
    <Page title="Ready to continue">
      {steps}
      <form action={retryStageAction}>
        <input type="hidden" name="campaign_id" value={id} />
        <input type="hidden" name="stage" value={due ?? 'offers'} />
        <Button type="submit">Continue</Button>
      </form>
    </Page>
  );
}
