import { listPlans, renewalFor } from '../../../core/billing.ts';
import { plansEnabled, usageFor } from '../../../core/usage.ts';
import { cancelRenewalAction, checkoutAction, resumeRenewalAction, updateCardAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, Notice, Page } from '../../../web/components/ui.tsx';
import { db, naira, requireOwner } from '../../../web/server.ts';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', timeZone: 'Africa/Lagos' });

export default async function Plan({ searchParams }: { searchParams: Promise<{ error?: string; cancelled?: string; resumed?: string }> }) {
  const s = await requireOwner();
  if (!plansEnabled()) {
    return (
      <Page title="Plans" lead="Craft is free while it is being tested. Every feature is open, with no card needed.">
        <Notice tone="good">Nothing to pay for now. Paid plans come later; you will be told before anything changes.</Notice>
      </Page>
    );
  }
  const d = await db();
  const [{ error, cancelled, resumed }, plans, usage, renewal] = await Promise.all([searchParams, listPlans(d), usageFor(d, s.clientId), renewalFor(d, s.clientId)]);
  const current = plans.find((p) => p.code === usage.plan);
  const failed = renewal?.status === 'attention';
  const renews = (usage.active || failed) && Boolean(renewal?.renews);
  const fake = process.env.AIADS_DEV_FAKE_PAYMENTS === '1' && process.env.NODE_ENV !== 'production';
  return (
    <Page title="Choose a plan" lead="Renews monthly in naira through Paystack. Cancel any time: your plan keeps working to the end of the month you paid for. This pays for the campaigns we write — your ad spend goes straight to Meta.">
      <ErrorFromQuery error={error} />
      {cancelled && <Notice tone="good">Renewal cancelled. You won&apos;t be charged again{usage.active ? `, and your plan keeps working until ${day(usage.period_end!)}` : ''}.</Notice>}
      {resumed && <Notice tone="good">Renewal is back on.</Notice>}
      {(usage.active || failed) && (
        <Card>
          <h2 className="font-semibold">Your plan: {current?.name ?? usage.plan}</h2>
          {renews ? (
            failed
              ? <p className="mt-2 text-sm text-bad">Your renewal payment did not go through, so your plan is paused. Update your card and Paystack will try again.</p>
              : <p className="mt-2 text-sm text-muted">Renews on {day(renewal!.next_payment_date ?? usage.period_end!)}{current ? ` for ${naira(current.price_kobo / 100)}` : ''}.</p>
          ) : (
            <p className="mt-2 text-sm text-muted">Works until {day(usage.period_end!)}. It will not renew{renewal ? '' : ' by itself'}.</p>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            {renews && (
              <>
                <form action={updateCardAction}><Button type="submit" variant="secondary">Update card</Button></form>
                <form action={cancelRenewalAction}><Button type="submit" variant="secondary">Cancel renewal</Button></form>
              </>
            )}
            {!renews && renewal && <form action={resumeRenewalAction}><Button type="submit" variant="secondary">Turn renewal back on</Button></form>}
          </div>
        </Card>
      )}
      {fake && <Notice tone="warn">Test mode: payments are simulated on this machine. No money moves.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        {plans.map((p) => (
          <Card key={p.code}>
            <h2 className="font-semibold">{p.name}</h2>
            <p className="mt-2 text-3xl font-semibold tabular-nums">{naira(p.price_kobo / 100)}<span className="text-base font-normal text-muted"> / month</span></p>
            <p className="mt-2 text-sm text-muted">{p.campaigns_per_period} campaign packages a month</p>
            {renews && usage.plan === p.code ? (
              <p className="mt-5 text-sm font-medium text-good">Your current plan</p>
            ) : (
              <form action={checkoutAction} className="mt-5">
                <input type="hidden" name="plan" value={p.code} />
                <Button type="submit">
                  {renews ? `Switch to ${p.name}` : usage.plan === p.code && usage.active ? 'Pay now and renew monthly' : `Pay ${naira(p.price_kobo / 100)} monthly`}
                </Button>
                {renews && <p className="mt-2 text-xs text-muted">Your {current?.name ?? 'current'} plan stops renewing, and you pay {naira(p.price_kobo / 100)} now.</p>}
              </form>
            )}
          </Card>
        ))}
      </div>
    </Page>
  );
}
