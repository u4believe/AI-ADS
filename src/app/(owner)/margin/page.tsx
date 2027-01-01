import Link from 'next/link';
import { redirect } from 'next/navigation';
import { missingRequired } from '../../../core/interview.ts';
import { usageFor } from '../../../core/usage.ts';
import { startCampaignAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, Field, inputClass, MarginBar, Notice, Page, Pill } from '../../../web/components/ui.tsx';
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
      <Card>
        <div className="flex items-start justify-between gap-3">
          <p className="text-[13px] text-muted">Most you can pay for a customer</p>
          <Pill tone={m.margin_ngn <= 0 ? 'bad' : m.warning ? 'warn' : 'good'}>{m.margin_ngn <= 0 ? 'Loss per sale' : m.warning ? 'Tight for ads' : 'Healthy for ads'}</Pill>
        </div>
        <p className="serif mt-1 mb-4 text-[40px] leading-none tabular-nums">{naira(m.max_cost_per_customer_ngn)}</p>
        <MarginBar price={m.price_ngn} cost={m.cost_ngn} ad={m.target_cost_per_customer_ngn} />
        <dl className="mt-4 divide-y divide-line border-y border-line text-sm">
          {[['Customer pays', naira(m.price_ngn)], ['A sale costs you', `− ${naira(m.cost_ngn)}`], ['You keep', `${naira(m.margin_ngn)} (${m.margin_percent}%)`], ['Aim to pay per customer', naira(m.target_cost_per_customer_ngn)]].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 py-2.5"><dt className="text-muted">{k}</dt><dd className="font-bold tabular-nums">{v}</dd></div>
          ))}
        </dl>
        <div className="mt-4">{m.warning ? <Notice tone={m.margin_ngn <= 0 ? 'bad' : 'warn'}>{m.warning}</Notice>
          : <Notice tone="good">Pay about {naira(m.target_cost_per_customer_ngn)} or less per customer and you keep half of every sale&apos;s margin as profit. Your offers will be built to stay inside this.</Notice>}</div>
      </Card>
      {m.similar_businesses_paid && (
        <Notice tone={m.similar_businesses_paid.above_what_this_business_can_pay ? 'warn' : 'info'}>
          From real ads run for businesses like yours: one {m.similar_businesses_paid.per} usually cost about <strong>{naira(m.similar_businesses_paid.typical_ngn)}</strong>
          {' '}(most between {naira(m.similar_businesses_paid.range_ngn[0])} and {naira(m.similar_businesses_paid.range_ngn[1])}, across {m.similar_businesses_paid.campaigns} campaigns).
          {m.similar_businesses_paid.above_what_this_business_can_pay
            ? ' That is more than one sale is worth to you, so your offers will aim to make each sale bigger — a bundle or a larger pack — rather than cheaper.'
            : ' That is within what you can afford.'}
        </Notice>
      )}
      <p className="text-sm text-muted">Numbers wrong? <Link href="/interview?q=price_ngn" className="text-accent hover:underline">Change the price</Link> or <Link href="/interview?q=cost_ngn" className="text-accent hover:underline">the cost</Link>.</p>

      <Card>
        <h2 className="font-semibold">Start a campaign</h2>
        {!usage.active ? (
          <p className="mt-2 text-sm text-muted">Your plan is not active. <Link href="/plan" className="text-accent underline">Choose a plan</Link> and we will write it straight away.</p>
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
