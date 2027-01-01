import Link from 'next/link';
import { missingRequired } from '../../../core/interview.ts';
import { connections } from '../../../core/services.ts';
import { usageFor } from '../../../core/usage.ts';
import { CampaignList, TURN } from '../../../web/components/campaigns.tsx';
import { ButtonLink, Card, Featured, Notice, Page, Pill, Stat, Stepper, stepOf } from '../../../web/components/ui.tsx';
import { asOwnerOk, campaignsOf, db, naira, requireOwner, usd } from '../../../web/server.ts';

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Africa/Lagos' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export default async function Dashboard() {
  const s = await requireOwner();
  const [{ profile }, usage, rows, conns, ads] = await Promise.all([
    asOwnerOk(s, 'get_business_profile'), usageFor(await db(), s.clientId), campaignsOf(s),
    // Home still opens if the connections service is down; the ad figures just show a dash.
    connections().list(s.clientId).catch(() => []), connections().results(s.clientId).catch(() => []),
  ]);
  const left = missingRequired(profile).length;
  const m = left === 0 ? await asOwnerOk(s, 'get_margin_check') : null;
  const active = rows.find((c) => c.stage !== 'complete');
  const waiting = rows.find((c) => c.needsOwner);
  // Naira accounts only: spend in different currencies cannot be added together.
  const inNaira = new Set(conns.filter((c) => c.account_id && c.currency === 'NGN').map((c) => c.platform));
  const spend = inNaira.size ? ads.filter((a) => inNaira.has(a.platform)).reduce((n, a) => n + a.spend_micro, 0) / 1e6 : null;
  const health = !m ? null : m.margin_ngn <= 0 ? (['bad', 'Loss'] as const) : m.warning ? (['warn', 'Tight'] as const) : (['good', 'Healthy'] as const);

  return (
    <Page kicker={profile.business_name ?? 'Welcome'} title={greeting()} width="max-w-5xl"
      action={left === 0 && usage.active ? <ButtonLink href="/margin" variant="secondary">New campaign</ButtonLink> : undefined}>
      {!usage.active && <Notice tone="warn">You don&apos;t have an active plan yet. <Link href="/plan" className="font-semibold underline">Choose a plan</Link> to have campaigns written.</Notice>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="You keep per sale" value={m ? naira(m.margin_ngn) : '—'} tone={m ? (m.margin_ngn > 0 ? 'good' : 'bad') : undefined} />
        <Stat label="Ad spend, 30 days" value={spend === null ? '—' : naira(spend)} />
        <Stat label="Campaign step" value={active ? `${Math.min(stepOf(active.stage) + 1, 4)} of 4` : '—'} />
        <Stat label="Margin" value={health ? <Pill tone={health[0]}>{health[1]}</Pill> : '—'} />
      </div>

      {left > 0 ? (
        <Featured>
          <p className="text-[11px] font-bold tracking-[0.08em] uppercase">Start here</p>
          <h2 className="serif mt-2 text-[24px] leading-tight">Tell Craft about your business</h2>
          <p className="mt-1.5 text-sm">{left} question{left > 1 ? 's' : ''} left before your first campaign. Type or speak your answers, and stop whenever you like.</p>
          <ButtonLink href="/interview" className="mt-4">Continue the interview</ButtonLink>
        </Featured>
      ) : waiting ? (
        <Featured>
          <p className="text-[11px] font-bold tracking-[0.08em] uppercase">{waiting.failed ? 'Needs your attention' : 'Needs your approval'}</p>
          <h2 className="serif mt-2 text-[24px] leading-tight">{waiting.failed ? 'A step could not be finished' : TURN[waiting.stage]}</h2>
          <p className="mt-1.5 text-sm">{waiting.goal || 'Your campaign'} · {waiting.failed ? 'Open it to try again.' : 'Craft drafts the options, but only you can approve one.'}</p>
          <ButtonLink href={waiting.href} className="mt-4">{waiting.failed ? 'Open campaign' : 'Choose now'}</ButtonLink>
        </Featured>
      ) : rows.length === 0 && (
        <Featured>
          <p className="text-[11px] font-bold tracking-[0.08em] uppercase">You&apos;re ready</p>
          <h2 className="serif mt-2 text-[24px] leading-tight">Start your first campaign</h2>
          <p className="mt-1.5 text-sm">See what one sale is worth to you, then Craft writes three offers.</p>
          <ButtonLink href="/margin" className="mt-4">Check my margin</ButtonLink>
        </Featured>
      )}

      {active && (
        <Card>
          <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-bold">{active.goal || 'Current campaign'}</h2><Link href={active.href} className="shrink-0 text-sm font-semibold text-accent hover:underline">Open</Link></div>
          <Stepper step={stepOf(active.stage)} />
        </Card>
      )}

      {rows.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between"><h2 className="font-bold">Your campaigns</h2>{rows.length > 3 && <Link href="/campaigns" className="text-sm font-semibold text-accent hover:underline">See all {rows.length}</Link>}</div>
          <CampaignList rows={rows.slice(0, 3)} />
        </section>
      )}
      <p className="pt-2 text-center text-xs text-muted">Craft never moves your ad money. You pay Meta, TikTok and Google directly.</p>
      {s.isAdmin && <p className="text-center text-xs text-muted">AI spend this period: {usd(usage.ai_used_usd_micro)} of {usd(usage.ai_cap_usd_micro)}</p>}
    </Page>
  );
}
