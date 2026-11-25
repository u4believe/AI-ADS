import { listPlans } from '../../../core/billing.ts';
import { usageFor } from '../../../core/usage.ts';
import { checkoutAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, Notice, Page } from '../../../web/components/ui.tsx';
import { db, naira, requireOwner } from '../../../web/server.ts';

export default async function Plan({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await requireOwner();
  const d = await db();
  const [{ error }, plans, usage] = await Promise.all([searchParams, listPlans(d), usageFor(d, s.clientId)]);
  const fake = process.env.AIADS_DEV_FAKE_PAYMENTS === '1' && process.env.NODE_ENV !== 'production';
  return (
    <Page title="Choose a plan" lead="Paid monthly in naira through Paystack. This pays for the campaigns we write — your ad spend goes straight to Meta.">
      <ErrorFromQuery error={error} />
      {usage.active && <Notice tone="good">You are on the {usage.plan} plan until {new Date(usage.period_end!).toLocaleDateString('en-NG', { day: 'numeric', month: 'long' })}.</Notice>}
      {fake && <Notice tone="warn">Test mode: payments are simulated on this machine. No money moves.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        {plans.map((p) => (
          <Card key={p.code}>
            <h2 className="font-semibold">{p.name}</h2>
            <p className="mt-2 text-3xl font-semibold tabular-nums">{naira(p.price_kobo / 100)}<span className="text-base font-normal text-muted"> / month</span></p>
            <p className="mt-2 text-sm text-muted">{p.campaigns_per_period} campaign packages a month</p>
            <form action={checkoutAction} className="mt-5">
              <input type="hidden" name="plan" value={p.code} />
              <Button type="submit" variant={usage.plan === p.code && usage.active ? 'secondary' : 'primary'}>
                {usage.plan === p.code && usage.active ? 'Renew early' : `Pay ${naira(p.price_kobo / 100)}`}
              </Button>
            </form>
          </Card>
        ))}
      </div>
    </Page>
  );
}
