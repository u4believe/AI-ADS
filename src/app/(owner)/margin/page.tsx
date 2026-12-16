import Link from 'next/link';
import { redirect } from 'next/navigation';
import { missingRequired } from '../../../core/interview.ts';
import { usageFor } from '../../../core/usage.ts';
import { startCampaignAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page, Stat } from '../../../web/components/ui.tsx';
import { asOwnerOk, db, naira, requireOwner } from '../../../web/server.ts';

export default async function Margin({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await requireOwner();
  const { error } = await searchParams;
  const { profile } = await asOwnerOk(s, 'get_business_profile');
  if (missingRequired(profile).length) redirect('/interview');
  const [m, usage] = await Promise.all([asOwnerOk(s, 'get_margin_check'), usageFor(await db(), s.clientId)]);
  return (
    <Page title="Your margin" lead="Before any ad is written, here is what one sale is worth to you — and so the most an ad can cost to win it.">
      <ErrorFromQuery error={error} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Customer pays" value={naira(m.price_ngn)} />
        <Stat label="A sale costs you" value={naira(m.cost_ngn)} />
        <Stat label="You keep" value={`${naira(m.margin_ngn)} (${m.margin_percent}%)`} tone={m.margin_ngn > 0 ? 'good' : 'bad'} />
        <Stat label="Most you can pay per customer" value={naira(m.max_cost_per_customer_ngn)} />
      </div>
      {m.warning ? <Notice tone={m.margin_ngn <= 0 ? 'bad' : 'warn'}>{m.warning}</Notice>
        : <Notice tone="good">Aim to pay about {naira(m.target_cost_per_customer_ngn)} or less per customer from ads. That keeps half of every sale as profit. Your offers will be built to stay inside this.</Notice>}
      {m.similar_businesses_paid && (
        <Notice tone={m.similar_businesses_paid.above_what_this_business_can_pay ? 'warn' : 'info'}>
          From real ads run for businesses like yours: one {m.similar_businesses_paid.per} usually cost about <strong>{naira(m.similar_businesses_paid.typical_ngn)}</strong>
          {' '}(most between {naira(m.similar_businesses_paid.range_ngn[0])} and {naira(m.similar_businesses_paid.range_ngn[1])}, across {m.similar_businesses_paid.campaigns} campaigns).
          {m.similar_businesses_paid.above_what_this_business_can_pay
            ? ' That is more than one sale is worth to you, so your offers will aim to make each sale bigger — a bundle or a larger pack — rather than cheaper.'
            : ' That is within what you can afford.'}
        </Notice>
      )}
      <p className="text-sm text-muted">Numbers wrong? <Link href="/interview?q=price_ngn" className="text-brand hover:underline">Change the price</Link> or <Link href="/interview?q=cost_ngn" className="text-brand hover:underline">the cost</Link>.</p>

      <Card>
        <h2 className="font-semibold">Start a campaign</h2>
        {!usage.active ? (
          <p className="mt-2 text-sm text-muted">Your plan is not active. <Link href="/plan" className="text-brand underline">Choose a plan</Link> and we will write it straight away.</p>
        ) : (
          <form action={startCampaignAction} className="mt-4 space-y-4">
            <Field label="What do you want from this campaign?" hint="Optional. For example: more WhatsApp orders for the new bags before Christmas.">
              <input name="goal" maxLength={300} className={inputClass} />
            </Field>
            <Button type="submit" disabled={m.margin_ngn <= 0}>Write my offers</Button>
            <p className="text-xs text-muted">Takes about a minute. You choose before anything else is written.</p>
          </form>
        )}
      </Card>
    </Page>
  );
}
