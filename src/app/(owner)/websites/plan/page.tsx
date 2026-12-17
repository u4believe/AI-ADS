import { websitePlanAction } from '../../../../web/actions.ts';
import { Bullets, pct, range, Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page, Stat } from '../../../../web/components/ui.tsx';
import { latestWork } from '../../../../core/openweb/store.ts';
import { db, naira, requireOwner } from '../../../../web/server.ts';

const OBJECTIVES = [
  ['leads', 'Leads: WhatsApp chats, calls, forms'], ['sales', 'Sales on a website'], ['traffic', 'Visits to a website'], ['awareness', 'Get known'],
] as const;

/** Step 2: how to split a budget across ways of buying, and what it should bring in — compared with Meta. */
export default async function MediaPlan({ searchParams }: { searchParams: Promise<{ id?: string; error?: string }> }) {
  const s = await requireOwner();
  const { id, error } = await searchParams;
  const saved = await latestWork(await db(), s.clientId, 'media_plan', Number(id) || undefined);
  const p = saved?.output;
  const f = p?.forecast;
  const input = saved?.input ?? {};

  return (
    <Page title="Media plan" width="max-w-5xl"
      lead="Tell Craft your budget and what you want from it. It splits the money across the ways of buying that suit that goal, forecasts what it should bring in, and says plainly whether it beats what you would pay on Meta.">
      <Steps current="/websites/plan" />
      <ErrorFromQuery error={error} />
      <Card>
        <form action={websitePlanAction} className="grid gap-3 sm:grid-cols-[1fr_1.4fr_1fr_auto] sm:items-end">
          <Field label="Budget (₦)"><input name="budget_ngn" required inputMode="numeric" placeholder="e.g. 200000" defaultValue={input.budget_ngn ?? ''} className={inputClass} /></Field>
          <Field label="What you want">
            <select name="objective" defaultValue={input.objective ?? 'leads'} className={inputClass}>{OBJECTIVES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </Field>
          <Field label="For how many days"><input name="duration_days" required inputMode="numeric" defaultValue={input.duration_days ?? 30} className={inputClass} /></Field>
          <Button type="submit">Make the plan</Button>
        </form>
      </Card>

      {p && (
        <>
          <Card>
            <div className="font-mono text-xs uppercase tracking-wider text-faint">{naira(p.input.budgetNgn)} over {p.input.durationDays} days · {naira(p.dailyBudgetNgn)} a day · made {saved!.created_at}</div>
            <h2 className="mt-1 font-display text-xl font-bold text-white">{p.benchmarkComparison.verdict}</h2>
            <p className="mt-1 text-sm text-muted">Compared with {p.benchmarkComparison.basis}: {range(p.benchmarkComparison.metaCplNgn, '₦')} per result.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <Stat label="People who see it" value={range(f.impressions)} />
              <Stat label="Clicks" value={range(f.clicks)} />
              <Stat label="Results" value={range(f.conversions)} />
              <Stat label="Cost per result" value={range(f.costPerConversionNgn, '₦')} />
            </div>
            <p className="mt-3 text-xs text-muted">Forecast as ranges, from {f.basisLabel} at {range(f.assumedCpmNgn, '₦')} per 1,000 views. {f.source}</p>
            {p.fx && <p className="mt-1 text-xs text-muted">Dollar prices in naira at ₦{Number(p.fx.rate).toLocaleString('en-NG')} to the dollar: {p.fx.note}{p.fx.asOf ? ` Rate published ${new Date(p.fx.asOf).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}.` : ''}</p>}
          </Card>

          <Card className="overflow-x-auto">
            <h3 className="font-semibold text-white">Where the money goes</h3>
            <table className="mt-3 w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Way of buying</th><th className="py-2 pr-3 text-right font-medium">Share</th><th className="py-2 pr-3 text-right font-medium">Budget</th><th className="py-2 font-medium">Why</th></tr></thead>
              <tbody className="divide-y divide-line">
                {p.allocations.map((a: any) => (
                  <tr key={a.routeId}><td className="py-2 pr-3 text-white">{a.label}</td><td className="py-2 pr-3 text-right tabular-nums">{pct(a.share, 0)}</td><td className="py-2 pr-3 text-right tabular-nums">{naira(a.budgetNgn)}</td><td className="py-2 text-muted">{a.rationale}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted">On Google, Meta, TikTok and YouTube you pay the platform yourself, from your own account. Only a direct booking with a website goes through Craft.</p>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <h3 className="font-semibold text-white">Is the budget big enough to learn from?</h3>
              <p className="mt-2 text-sm text-zinc-300">{p.sampleSizeCheck.note}</p>
              <p className="mt-3 text-sm text-muted">{p.frequencyGuidance.note}</p>
            </Card>
            <Card>
              <h3 className="font-semibold text-white">Watch out</h3>
              <Bullets items={p.warnings} />
            </Card>
            <Card>
              <h3 className="font-semibold text-white">What Craft does</h3>
              <Bullets items={p.whatCraftDoes} />
            </Card>
            <Card>
              <h3 className="font-semibold text-white">What needs you</h3>
              <Bullets items={p.whatNeedsAHuman} />
            </Card>
          </div>
          <Notice>Next: the <a className="underline" href="/websites/creative">creative brief</a> for the banners, then <a className="underline" href="/websites/tracking">tracking</a> so you count the results yourself.</Notice>
        </>
      )}
    </Page>
  );
}
