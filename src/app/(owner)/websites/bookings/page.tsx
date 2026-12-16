import Link from 'next/link';
import { websiteBookAction } from '../../../../web/actions.ts';
import { BOOKING_STATUS, BookingView, Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page } from '../../../../web/components/ui.tsx';
import { config } from '../../../../core/openweb/config.ts';
import { ROUTES } from '../../../../core/openweb/data.ts';
import { getBooking, listBookings } from '../../../../core/openweb/escrow.ts';
import { db, naira, requireOwner } from '../../../../web/server.ts';

/** Only direct deals with a website go through Craft; platforms are paid by the owner directly. */
const isDirect = (id: string) => ROUTES[id as keyof typeof ROUTES]?.payee === 'publisher';

/** Step 5: book a website directly. Craft checks the safety rules, then holds the money and pays the site in stages. */
export default async function Bookings({ searchParams }: { searchParams: Promise<{ booking?: string; error?: string }> }) {
  const s = await requireOwner();
  const { booking, error } = await searchParams;
  const d = await db();
  const [list, sites, current] = await Promise.all([
    listBookings(d, s.clientId),
    d.all<{ domain: string; quality_score: number; routes: { id: string; label: string }[] }>(
      `SELECT DISTINCT ON (domain) domain, quality_score, report->'assessment'->'availableRoutes' AS routes FROM site_reports
        WHERE client_id = ? AND created_at > now() - interval '30 days' ORDER BY domain, created_at DESC`, [s.clientId]),
    booking ? getBooking(d, s.clientId, booking).catch(() => null) : null,
  ]);
  const on = config.escrowEnabled;
  // Each site with the direct deals its own latest report allows: nothing is offered that the rules would refuse.
  const deals = sites.flatMap((x) => (x.routes ?? []).filter((r) => isDirect(r.id)).map((r) => ({ value: `${x.domain}|${r.id}`, label: `${x.domain} (${x.quality_score}/100) — ${r.label}` })));
  const sellsOnlyThroughExchanges = sites.filter((x) => !(x.routes ?? []).some((r) => isDirect(r.id))).map((x) => x.domain);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  return (
    <Page title="Book a site" width="max-w-5xl"
      lead="For a deal straight with a website. You pay Craft; Craft holds the money and pays the website in three parts — 40% when your ad is live, 30% halfway, 30% at the end — each only when your own numbers show it was delivered. On Google, Meta, TikTok and YouTube you pay the platform yourself.">
      <Steps current="/websites/bookings" />
      <ErrorFromQuery error={error} />
      {!on && <Notice tone="warn">Booking through Craft is not open yet: holding money for websites needs a licence we are still settling. You can still check sites, plan, and run the weekly check on deals you pay yourself.</Notice>}

      {current && (
        <Card>
          <BookingView b={current} />
          {current.status === 'awaiting_funding' && <p className="mt-4 text-sm text-zinc-300">Next: pay {naira(current.amount_ngn)} through the payment link Craft sends you. Once the payment is confirmed the money is held, and the website can start.</p>}
        </Card>
      )}

      <Card>
        <h3 className="font-semibold text-white">New booking</h3>
        <p className="mt-1 text-sm text-muted">Craft checks the site’s latest report (from the last 30 days) and what you recorded about it. On a first booking with a website it keeps it to ₦50,000 and 7 days. If a rule fails, the booking is blocked and you are told why.</p>
        <form action={websiteBookAction} className="mt-4 grid gap-3 md:grid-cols-3">
          <div className="md:col-span-2">
            <Field label="Website and kind of deal" hint="Only deals the site’s latest check (last 30 days) allows.">
              <select name="deal" required className={inputClass} disabled={!on || !deals.length}>
                {deals.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Amount (₦)"><input name="amount_ngn" required inputMode="numeric" placeholder="e.g. 45000" className={inputClass} disabled={!on} /></Field>
          <Field label="Days"><input name="term_days" required inputMode="numeric" defaultValue={7} className={inputClass} disabled={!on} /></Field>
          <Field label="Start date"><input name="flight_start" type="date" required min={tomorrow} defaultValue={tomorrow} className={inputClass} disabled={!on} /></Field>
          <Field label="Impressions they promise" hint="From the deal; the stages are measured against it."><input name="committed_impressions" inputMode="numeric" className={inputClass} disabled={!on} /></Field>
          <div className="md:col-span-3"><Field label="Note (optional)"><input name="description" maxLength={500} placeholder="e.g. 300x250 on the homepage, sports section" className={inputClass} disabled={!on} /></Field></div>
          <div className="md:col-span-3">
            <Button type="submit" disabled={!on || !deals.length}>Check the rules and book</Button>
            {on && !deals.length && <span className="ml-3 text-sm text-muted">None of your recently checked sites sells space directly. Check one under “Check sites”.</span>}
          </div>
        </form>
        {sellsOnlyThroughExchanges.length > 0 && <p className="mt-3 text-xs text-muted">Not listed because they sell only through ad exchanges (you buy those through Google Ads, from your own account): {sellsOnlyThroughExchanges.join(', ')}.</p>}
      </Card>

      {list.length > 0 && (
        <Card>
          <h3 className="font-semibold text-white">Your bookings</h3>
          <ul className="mt-2 divide-y divide-line">
            {list.map((x: any) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <Link href={`/websites/bookings?booking=${x.id}`} className="text-white hover:text-brand-light">{x.domain} · {naira(Number(x.amount_ngn))} from {x.flight_start}</Link>
                <span className="text-muted">{BOOKING_STATUS[x.status]?.[0] ?? x.status}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
