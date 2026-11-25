import Link from 'next/link';
import { adminRunStageAction, adminStartCampaignAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, inputClass, Notice, Page, Pill } from '../../../web/components/ui.tsx';
import { db, requireAdmin, usd } from '../../../web/server.ts';

/** The back office: clients, their packages, AI cost per client, failed runs, and run-on-behalf. For you only. */
export default async function Admin({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const { error, ok } = await searchParams;
  const d = await db();
  const [clients, failedJobs, failedAi, totals] = await Promise.all([
    d.all(`SELECT b.id, b.name, u.email, s.plan_code, s.status, s.period_end,
             (SELECT COUNT(*)::int FROM campaigns c WHERE c.client_id = b.id) AS campaigns,
             (SELECT COUNT(*)::int FROM campaigns c WHERE c.client_id = b.id AND c.tracking_plan IS NOT NULL) AS packages,
             (SELECT COALESCE(SUM(cost_usd_micro), 0)::bigint FROM ai_requests a WHERE a.client_id = b.id) AS ai_cost,
             (SELECT COALESCE(SUM(amount_kobo), 0)::bigint FROM payments p WHERE p.client_id = b.id AND p.status = 'paid') AS paid_kobo,
             b.created_at
           FROM businesses b LEFT JOIN users u ON u.id = b.user_id LEFT JOIN subscriptions s ON s.client_id = b.id
           ORDER BY b.created_at DESC LIMIT 200`),
    d.all(`SELECT j.id, j.campaign_id, j.stage, j.attempts, j.error, j.owner_message, j.updated_at, b.name FROM jobs j JOIN businesses b ON b.id = j.client_id
           WHERE j.status = 'failed' AND NOT EXISTS (SELECT 1 FROM jobs k WHERE k.campaign_id = j.campaign_id AND k.stage = j.stage AND k.id > j.id)
           ORDER BY j.updated_at DESC LIMIT 50`),
    d.all(`SELECT a.id, a.task, a.model, a.status, a.error, a.created_at, b.name FROM ai_requests a LEFT JOIN businesses b ON b.id = a.client_id
           WHERE a.status <> 'ok' ORDER BY a.id DESC LIMIT 30`),
    d.one(`SELECT COUNT(*)::int AS packages, COALESCE(SUM(cost_usd_micro), 0)::bigint AS cost FROM campaigns c
           LEFT JOIN ai_requests a ON a.campaign_id = c.id WHERE c.tracking_plan IS NOT NULL`),
  ]);
  const perPackage = totals && totals.packages ? Math.round(totals.cost / totals.packages) : 0;
  return (
    <Page title="Back office" width="max-w-6xl">
      <ErrorFromQuery error={error} />
      {ok && <Notice tone="good">Done: {ok}.</Notice>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><div className="text-xs uppercase text-muted">Clients</div><div className="mt-1 text-2xl font-semibold">{clients.length}</div></Card>
        <Card><div className="text-xs uppercase text-muted">Finished packages</div><div className="mt-1 text-2xl font-semibold">{totals?.packages ?? 0}</div></Card>
        <Card><div className="text-xs uppercase text-muted">Average AI cost per package</div><div className="mt-1 text-2xl font-semibold">{usd(perPackage)}</div><p className="text-xs text-muted">Includes every stage and retry. Use this to set the plan price.</p></Card>
      </div>

      <h2 className="text-lg font-semibold">Failed runs</h2>
      {failedJobs.length === 0 ? <Card><p className="text-sm text-muted">None.</p></Card> : (
        <div className="space-y-2">
          {failedJobs.map((j) => (
            <Card key={j.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{j.name} · {j.stage} <Pill tone="warn">{j.attempts} attempts</Pill></div>
                  <div className="mt-1 break-words font-mono text-xs text-muted">{j.error}</div>
                  <div className="mt-1 text-xs text-muted">Owner saw: {j.owner_message}</div>
                </div>
                <form action={adminRunStageAction}>
                  <input type="hidden" name="campaign_id" value={j.campaign_id} />
                  <input type="hidden" name="stage" value={j.stage} />
                  <Button type="submit" variant="secondary">Run again</Button>
                </form>
              </div>
            </Card>
          ))}
        </div>
      )}

      <h2 className="text-lg font-semibold">Clients</h2>
      <div className="overflow-x-auto rounded-xl border border-line bg-card">
        <table className="w-full min-w-[800px] text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted">
            <tr><th className="px-4 py-2">Business</th><th className="px-4 py-2">Plan</th><th className="px-4 py-2">Campaigns</th><th className="px-4 py-2">Packages</th><th className="px-4 py-2">Paid</th><th className="px-4 py-2">AI cost</th><th className="px-4 py-2">Run on their behalf</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {clients.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-2"><div className="font-medium">{c.name}</div><div className="text-xs text-muted">{c.email ?? c.id}</div></td>
                <td className="px-4 py-2">{c.plan_code ? `${c.plan_code} (${c.status})` : '—'}</td>
                <td className="px-4 py-2 tabular-nums">{c.campaigns}</td>
                <td className="px-4 py-2 tabular-nums">{c.packages}</td>
                <td className="px-4 py-2 tabular-nums">₦{(c.paid_kobo / 100).toLocaleString('en-NG')}</td>
                <td className="px-4 py-2 tabular-nums">{usd(c.ai_cost)}</td>
                <td className="px-4 py-2">
                  <form action={adminStartCampaignAction} className="flex gap-2">
                    <input type="hidden" name="client_id" value={c.id} />
                    <input name="goal" placeholder="Goal (optional)" className={`${inputClass} py-1.5 text-sm`} />
                    <Button type="submit" variant="secondary">Start</Button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="text-lg font-semibold">Failed or refused AI requests</h2>
      <Card>
        {failedAi.length === 0 ? <p className="text-sm text-muted">None.</p> : (
          <ul className="divide-y divide-line text-sm">
            {failedAi.map((a) => (
              <li key={a.id} className="py-2"><span className="font-medium">{a.name ?? '—'}</span> · {a.task} · {a.model ?? '—'} · <Pill tone="warn">{a.status}</Pill><div className="break-words font-mono text-xs text-muted">{a.error}</div></li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-muted">Approvals stay with each owner: from here you can start and re-run stages, never choose an offer or angles for them. <Link href="/dashboard" className="underline">Back to your dashboard</Link></p>
    </Page>
  );
}
