import { usageFor } from '../../../../core/usage.ts';
import { AutoRefresh } from '../../../../web/components/client.tsx';
import { ButtonLink, Card, Notice, Page } from '../../../../web/components/ui.tsx';
import { db, naira, requireOwner } from '../../../../web/server.ts';

/** Paystack sends the owner back here. The plan is activated by Paystack's webhook, not by this page. */
export default async function PaymentReturn({ searchParams }: { searchParams: Promise<{ reference?: string; trxref?: string }> }) {
  const s = await requireOwner();
  const sp = await searchParams;
  const reference = sp.reference ?? sp.trxref ?? '';
  const d = await db();
  const payment = await d.one<{ status: string; amount_kobo: number; paid_at: Date | null; plan_code: string }>(
    'SELECT status, amount_kobo, paid_at, plan_code FROM payments WHERE reference = ? AND client_id = ?', [reference, s.clientId]);
  const usage = await usageFor(d, s.clientId);
  return (
    <Page title={payment?.status === 'paid' ? 'Payment received' : 'Confirming your payment'}>
      {!payment && <Notice tone="bad">We could not find that payment. If money left your account, contact support with the reference {reference || 'from your bank'}.</Notice>}
      {payment?.status === 'pending' && (
        <>
          <AutoRefresh every={2500} />
          <Notice>Waiting for Paystack to confirm. This usually takes a few seconds.</Notice>
        </>
      )}
      {payment?.status === 'paid' && (
        <Card>
          <h2 className="font-semibold">Receipt</h2>
          <dl className="mt-3 grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-muted">Plan</dt><dd className="capitalize">{payment.plan_code}</dd>
            <dt className="text-muted">Amount</dt><dd className="tabular-nums">{naira(payment.amount_kobo / 100)}</dd>
            <dt className="text-muted">Paid</dt><dd>{payment.paid_at ? new Date(payment.paid_at).toLocaleString('en-NG') : '—'}</dd>
            <dt className="text-muted">Reference</dt><dd className="break-all font-mono text-xs">{reference}</dd>
            <dt className="text-muted">Active until</dt><dd>{usage.period_end ? new Date(usage.period_end).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}</dd>
          </dl>
          <div className="mt-5"><ButtonLink href="/dashboard">Continue</ButtonLink></div>
        </Card>
      )}
      {payment?.status === 'failed' && <Notice tone="bad">The payment did not go through. No plan was charged. <a className="underline" href="/plan">Try again</a>.</Notice>}
    </Page>
  );
}
