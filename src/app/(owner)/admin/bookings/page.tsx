import Link from 'next/link';
import { adminBookingFundAction, adminBookingRefundAction, adminBookingReleaseAction } from '../../../../web/actions.ts';
import { BOOKING_STATUS, BookingView } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page } from '../../../../web/components/ui.tsx';
import { config } from '../../../../core/openweb/config.ts';
import { getBooking } from '../../../../core/openweb/escrow.ts';
import { db, naira, requireAdmin } from '../../../../web/server.ts';

const small = `${inputClass.replace('w-full ', '')} w-full py-2 text-sm`;
const OK: Record<string, string> = { funded: 'Marked as received: the money is now held.', released: 'Stage released to the website.', refunded: 'Refunded: every stage not yet paid goes back to the owner.' };

/** Back office: direct website bookings. Only here can held money be marked received, released or refunded. */
export default async function AdminBookings({ searchParams }: { searchParams: Promise<{ booking?: string; error?: string; ok?: string }> }) {
  await requireAdmin();
  const { booking, error, ok } = await searchParams;
  const d = await db();
  const list = await d.all<{ id: string; client_id: string; business: string; domain: string; amount_ngn: number; status: string; flight_start: string }>(
    `SELECT b.id, b.client_id, COALESCE(z.name, b.client_id) AS business, b.domain, b.amount_kobo / 100 AS amount_ngn, b.status, to_char(b.flight_start, 'DD Mon YYYY') AS flight_start
       FROM open_web_bookings b LEFT JOIN businesses z ON z.id = b.client_id
      ORDER BY (b.status IN ('awaiting_funding', 'held', 'partially_released')) DESC, b.created_at DESC LIMIT 200`);
  const owner = booking ? list.find((x) => x.id === booking) : undefined;
  const b = owner ? await getBooking(d, owner.client_id, owner.id) : null;
  const next = b?.milestones.find((m: any) => m.status === 'pending');
  const audits = owner ? await d.all<{ id: number; verdict: string; day: string; impressions: number }>(
    `SELECT id, verdict, to_char(created_at, 'DD Mon') AS day, (input->>'adServerImpressions')::bigint AS impressions FROM open_web_audits WHERE booking_id = ? ORDER BY created_at DESC`, [owner.id]) : [];
  const live = b && ['held', 'partially_released'].includes(b.status);

  return (
    <Page title="Website bookings" width="max-w-5xl" lead="Direct bookings with websites. Money moves only from here, and each release needs the measured figures for its stage. No AI agent can do any of this.">
      <ErrorFromQuery error={error} />
      {ok && OK[ok] && <Notice tone="good">{OK[ok]}</Notice>}
      {!config.escrowEnabled && <Notice tone="warn">Escrow is switched off (AIADS_ESCROW_ENABLED), so owners cannot create new bookings. Existing ones can still be handled here.</Notice>}

      {b && (
        <Card>
          <p className="mb-3 text-sm text-muted">Business: <span className="text-white">{owner!.business}</span></p>
          <BookingView b={b} />

          {b.status === 'awaiting_funding' && (
            <form action={adminBookingFundAction} className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <input type="hidden" name="booking_id" value={b.id} />
              <Field label={`Payment reference from the provider, once ${naira(b.amount_ngn)} has arrived`} hint="Only after the provider confirms the money is in. This is what makes it 'held'."><input name="provider_ref" required minLength={4} className={small} /></Field>
              <Button type="submit">Mark as received</Button>
            </form>
          )}

          {live && next && (
            <form action={adminBookingReleaseAction} className="mt-5 grid gap-3 border-t border-line pt-4 md:grid-cols-3">
              <input type="hidden" name="booking_id" value={b.id} />
              <input type="hidden" name="milestone_id" value={next.id} />
              <div className="md:col-span-3"><h3 className="font-semibold text-white">Release: {next.label} ({naira(next.amount_ngn)})</h3><p className="text-xs text-muted">{next.condition}</p></div>
              {next.id === 'tag_live' ? (
                <>
                  <Field label="Impressions your ad server counted"><input name="ad_server_impressions" required inputMode="numeric" className={small} /></Field>
                  <Field label="First day it counted one"><input name="first_impression_on" type="date" required className={small} /></Field>
                </>
              ) : (
                <Field label="The weekly check to release against">
                  <select name="audit_id" required className={small}>
                    {audits.length ? audits.map((a) => <option key={a.id} value={a.id}>#{a.id} · {a.day} · {Number(a.impressions).toLocaleString('en-NG')} impressions · {a.verdict}</option>) : <option value="">No weekly check recorded for this booking yet</option>}
                  </select>
                </Field>
              )}
              <div className="md:col-span-3"><Field label="What you checked, for the record"><input name="note" required minLength={10} maxLength={1000} className={small} /></Field></div>
              <div className="md:col-span-3"><Button type="submit">Release this stage</Button></div>
            </form>
          )}

          {(b.status === 'awaiting_funding' || live) && (
            <form action={adminBookingRefundAction} className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <input type="hidden" name="booking_id" value={b.id} />
              <Field label={b.status === 'awaiting_funding' ? 'Cancel this booking: why?' : 'Refund every stage not yet paid: why?'}><input name="reason" required minLength={10} maxLength={1000} className={small} /></Field>
              <Button type="submit" variant="secondary">{b.status === 'awaiting_funding' ? 'Cancel booking' : 'Refund the rest'}</Button>
            </form>
          )}
        </Card>
      )}

      <Card>
        {list.length === 0 ? <p className="text-sm text-muted">No bookings yet.</p> : (
          <ul className="divide-y divide-line">
            {list.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <Link href={`/admin/bookings?booking=${x.id}`} className="text-white hover:text-brand-light">{x.business} · {x.domain} · {naira(Number(x.amount_ngn))} from {x.flight_start}</Link>
                <span className="text-muted">{BOOKING_STATUS[x.status]?.[0] ?? x.status}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-muted"><Link href="/admin" className="underline">Back to the back office</Link></p>
    </Page>
  );
}
