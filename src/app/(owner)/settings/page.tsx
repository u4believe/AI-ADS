import Link from 'next/link';
import { plansEnabled, usageFor } from '../../../core/usage.ts';
import { deleteMyDataAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, Field, inputClass, Page } from '../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../web/server.ts';

export default async function Settings({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await requireOwner();
  const { error } = await searchParams;
  const usage = await usageFor(await db(), s.clientId);
  return (
    <Page title="Settings">
      <ErrorFromQuery error={error} />
      <Card>
        <h2 className="font-semibold">Business</h2>
        <p className="mt-1 text-sm text-muted">{s.businessName} · {s.email}</p>
        <Link href="/interview?review=1" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">Change your business details</Link>
      </Card>
      <Card>
        <h2 className="font-semibold">Plan</h2>
        {plansEnabled() ? (
          <>
            <p className="mt-1 text-sm text-muted">{usage.plan ? `${usage.plan} — ${usage.active ? `active until ${new Date(usage.period_end!).toLocaleDateString('en-NG', { day: 'numeric', month: 'long' })}` : usage.status}` : 'No plan yet'}</p>
            <Link href="/plan" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">Change or renew your plan</Link>
          </>
        ) : <p className="mt-1 text-sm text-muted">Free while Craft is being tested: every feature is open, no card needed.</p>}
      </Card>
      <Card className="border-bad/30">
        <h2 className="font-semibold text-bad">Delete my data</h2>
        <p className="mt-1 text-sm text-muted">Deletes your account, your business details, your interview, and every campaign. This cannot be undone. Payment records are kept, as the law requires, without your business details.</p>
        <form action={deleteMyDataAction} className="mt-4 space-y-3">
          <Field label="Type DELETE to confirm"><input name="confirm" autoComplete="off" className={inputClass} /></Field>
          <Button type="submit" variant="danger">Delete everything</Button>
        </form>
      </Card>
    </Page>
  );
}
