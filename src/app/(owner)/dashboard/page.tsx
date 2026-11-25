import Link from 'next/link';
import { missingRequired } from '../../../core/interview.ts';
import { latestJob } from '../../../core/pipeline/jobs.ts';
import { usageFor } from '../../../core/usage.ts';
import { ButtonLink, Card, Notice, Page, Pill, Stat } from '../../../web/components/ui.tsx';
import { asOwnerOk, db, requireOwner, usd } from '../../../web/server.ts';

const STAGE_LABEL: Record<string, string> = {
  offers: 'Writing offers', offer_approval: 'Choose an offer', angles: 'Writing angles', angle_approval: 'Choose three angles',
  hooks: 'Writing hooks', critic: 'Scoring hooks', selection: 'Star your hooks', copy_and_briefs: 'Writing ads', tracking_plan: 'Writing tracking plan', complete: 'Package ready',
};

export default async function Dashboard() {
  const s = await requireOwner();
  const d = await db();
  const [{ profile }, usage, campaigns] = await Promise.all([
    asOwnerOk(s, 'get_business_profile'),
    usageFor(d, s.clientId),
    d.all<{ id: string; goal: string | null; created_at: Date }>('SELECT id, goal, created_at FROM campaigns WHERE client_id = ? ORDER BY created_at DESC', [s.clientId]),
  ]);
  const rows = await Promise.all(campaigns.map(async (c) => ({ ...c, state: await asOwnerOk(s, 'get_campaign', { campaign_id: c.id }), job: await latestJob(d, c.id) })));
  const interviewLeft = missingRequired(profile).length;

  return (
    <Page title={profile.business_name ? `${profile.business_name}` : 'Welcome'} width="max-w-5xl">
      {!usage.active && <Notice tone="warn">You don&apos;t have an active plan yet. <Link href="/plan" className="font-medium underline">Choose a plan</Link> to have campaigns written.</Notice>}
      {interviewLeft > 0 && (
        <Card>
          <h2 className="font-semibold">Tell us about your business</h2>
          <p className="mt-1 text-sm text-muted">{interviewLeft} questions left. Answer by typing or by voice; you can stop and come back.</p>
          <div className="mt-4"><ButtonLink href="/interview">Continue the interview</ButtonLink></div>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Plan" value={usage.plan ? `${usage.plan[0].toUpperCase()}${usage.plan.slice(1)}${usage.active ? '' : ` (${usage.status})`}` : 'None'} />
        <Stat label="Renews" value={usage.period_end ? new Date(usage.period_end).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' }) : '—'} />
        <Stat label="AI allowance left" value={usage.plan ? `${Math.round((usage.ai_left_usd_micro / Math.max(1, usage.ai_cap_usd_micro)) * 100)}%` : '—'} tone={usage.plan && usage.ai_left_usd_micro <= 0 ? 'bad' : undefined} />
      </div>

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Campaigns</h2>
        {interviewLeft === 0 && usage.active && <ButtonLink href="/margin">New campaign</ButtonLink>}
      </div>
      {rows.length === 0 ? (
        <Card><p className="text-sm text-muted">No campaigns yet. When your interview is done and your plan is active, start one from the margin check.</p></Card>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={c.state.stage === 'complete' ? `/campaigns/${c.id}/package` : `/campaigns/${c.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-paper">
                <div>
                  <div className="font-medium">{c.goal || 'Campaign'}</div>
                  <div className="text-sm text-muted">Started {new Date(c.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}</div>
                </div>
                {c.job?.status === 'failed' ? <Pill tone="warn">Needs attention</Pill>
                  : <Pill tone={c.state.stage === 'complete' ? 'brand' : 'neutral'}>{STAGE_LABEL[c.state.stage] ?? c.state.stage}</Pill>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {s.isAdmin && <p className="text-xs text-muted">AI spend this period: {usd(usage.ai_used_usd_micro)} of {usd(usage.ai_cap_usd_micro)}</p>}
    </Page>
  );
}
