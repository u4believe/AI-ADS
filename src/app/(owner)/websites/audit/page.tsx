import Link from 'next/link';
import { pullSiteWeekAction, recordSiteResultsAction, websiteAuditAction } from '../../../../web/actions.ts';
import { Bullets, pct, Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page, Stat } from '../../../../web/components/ui.tsx';
import { BENCHMARKS } from '../../../../core/openweb/data.ts';
import { db, naira, requireOwner } from '../../../../web/server.ts';

const VERDICT: Record<string, [string, 'good' | 'warn' | 'bad' | 'info']> = {
  healthy: ['Real people, keep going', 'good'], watch: ['Watch it closely', 'warn'], stop_buying: ['Stop buying this placement', 'bad'], insufficient_data: ['Too early to judge', 'info'],
};
const small = `${inputClass.replace('w-full ', '')} w-full py-2 text-sm`;

/** Step 6: every week, did people (not bots) see and click? Your ad server against Google Analytics against the website. */
export default async function WeeklyCheck({ searchParams }: { searchParams: Promise<{ audit?: string; error?: string; pulled?: string; counted?: string }> }) {
  const s = await requireOwner();
  const { audit, error, pulled, counted } = await searchParams;
  const d = await db();
  const [row, past, sites, bookings] = await Promise.all([
    d.one<{ id: number; domain: string; booking_id: string | null; result: any; input: any; day: string }>(
      `SELECT id, domain, booking_id, result, input, to_char(created_at, 'DD Mon YYYY') AS day FROM open_web_audits WHERE client_id = ? ${audit ? 'AND id = ?' : ''} ORDER BY created_at DESC LIMIT 1`,
      audit ? [s.clientId, Number(audit) || 0] : [s.clientId]),
    d.all<{ id: number; domain: string; verdict: string; day: string }>(`SELECT id, domain, verdict, to_char(created_at, 'DD Mon') AS day FROM open_web_audits WHERE client_id = ? ORDER BY created_at DESC LIMIT 20`, [s.clientId]),
    d.all<{ domain: string }>('SELECT DISTINCT domain FROM site_reports WHERE client_id = ? ORDER BY domain', [s.clientId]),
    d.all<{ id: string; domain: string; flight_start: string }>(`SELECT id, domain, to_char(flight_start, 'DD Mon') AS flight_start FROM open_web_bookings WHERE client_id = ? AND status IN ('held', 'partially_released') ORDER BY created_at DESC`, [s.clientId]),
  ]);
  const r = row?.result;
  // Website campaigns Craft set up on Google Ads, with this week's numbers per site.
  const { judge, weekStart } = await import('../../../../core/openweb/display.ts');
  const money = Object.fromEntries((await d.all<{ question: string; answer: string }>("SELECT question, answer FROM interview_answers WHERE client_id = ? AND question IN ('price_ngn', 'cost_ngn')", [s.clientId])).map((x) => [x.question, Number(x.answer)]));
  const maxPerResult = money.price_ngn && money.cost_ngn !== undefined && money.price_ngn > money.cost_ngn ? money.price_ngn - money.cost_ngn : null;
  const week = weekStart(new Date());
  const googleRuns = await Promise.all((await d.all<{ id: number; settings: any }>("SELECT id, settings FROM web_campaigns WHERE client_id = ? AND status = 'done' ORDER BY created_at DESC LIMIT 5", [s.clientId])).map(async (g) => {
    const weeks = await d.all<any>('SELECT * FROM site_weeks WHERE web_campaign_id = ? AND week_start = ?', [g.id, week]);
    return { id: g.id, sites: (g.settings.per_site as { domain: string; code: string }[]).map((p) => {
      const w = weeks.find((x) => x.domain === p.domain);
      return { ...p, week: w, verdict: w && w.impressions !== null ? judge({ impressions: Number(w.impressions), clicks: Number(w.clicks), costMicro: Number(w.cost_micro), results: w.results === null ? null : Number(w.results), invalidRate: Number(w.invalid_rate ?? 0) }, maxPerResult) : null };
    }) };
  }));
  const last = row?.input ?? {};
  const [label, tone] = r ? VERDICT[r.verdict] ?? [r.verdict, 'info'] : ['', 'info'];

  return (
    <Page title="Weekly check" width="max-w-5xl"
      lead="Once a week, put three sets of numbers side by side: what your own ad server counted, what Google Analytics saw arrive, and what the website says it delivered. If they don’t match, the clicks weren’t people. Craft tells you whether to keep buying.">
      <Steps current="/websites/audit" />
      {pulled && <Notice tone="good">Updated from Google Ads.</Notice>}
      {counted && <Notice tone="good">Saved your counts.</Notice>}
      {googleRuns.length > 0 && (
        <Card>
          <h2 className="font-semibold">Your websites on Google Ads this week</h2>
          <p className="mt-1 text-sm text-muted">Google counts the views, clicks and spend for you. Add how many chats or sales came with each site&apos;s code, and Craft tells you which sites to keep and which to stop{maxPerResult ? `, judged against the ₦${Math.round(maxPerResult).toLocaleString('en-NG')} a customer is worth to you` : ''}.</p>
          {googleRuns.map((g) => (
            <div key={g.id} className="mt-4 overflow-x-auto border-t border-line pt-4">
              <form action={pullSiteWeekAction} className="mb-3"><input type="hidden" name="web_campaign_id" value={g.id} /><Button type="submit" variant="secondary">Update from Google Ads</Button></form>
              <form action={recordSiteResultsAction}>
                <input type="hidden" name="web_campaign_id" value={g.id} />
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Site · code</th><th className="py-2 pr-3 text-right font-medium">Views</th><th className="py-2 pr-3 text-right font-medium">Clicks</th><th className="py-2 pr-3 text-right font-medium">Spent</th><th className="py-2 pr-3 font-medium">Chats or sales you counted</th><th className="py-2 font-medium">What to do</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {g.sites.map((x: any) => (
                      <tr key={x.domain}>
                        <td className="py-2 pr-3 text-white">{x.domain} <span className="font-mono text-xs text-brand-light">{x.code}</span></td>
                        <td className="py-2 pr-3 text-right tabular-nums">{x.week ? Number(x.week.impressions ?? 0).toLocaleString('en-NG') : '—'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{x.week ? Number(x.week.clicks ?? 0).toLocaleString('en-NG') : '—'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{x.week ? naira(Number(x.week.cost_micro ?? 0) / 1e6) : '—'}</td>
                        <td className="py-2 pr-3"><input name={`results_${x.domain}`} inputMode="numeric" defaultValue={x.week?.results ?? ''} className={`${small} max-w-[110px]`} /></td>
                        <td className={`py-2 text-xs ${x.verdict?.verdict === 'stop' ? 'text-bad' : x.verdict?.verdict === 'keep' ? 'text-good' : 'text-muted'}`}>{x.verdict ? <><b className="uppercase">{x.verdict.verdict}</b> — {x.verdict.why}</> : 'Press “Update from Google Ads”.'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-3"><Button type="submit">Save my counts</Button></div>
              </form>
            </div>
          ))}
        </Card>
      )}
      <details className="rounded-2xl border border-line p-4" open={!googleRuns.length}>
        <summary className="cursor-pointer text-sm text-white">Detailed check (if you have an ad server and Google Analytics)</summary>
        <div className="mt-4 space-y-4">
      <ErrorFromQuery error={error} />

      <Card>
        <form action={websiteAuditAction} className="grid gap-3 md:grid-cols-4">
          <Field label="Website">
            <select name="site" required defaultValue={row?.domain ?? ''} className={small}>{sites.map((x) => <option key={x.domain} value={x.domain}>{x.domain}</option>)}</select>
          </Field>
          <Field label="Ad format">
            <select name="format" defaultValue={last.format ?? 'standard_banner_open_exchange'} className={small}>{Object.values(BENCHMARKS).map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select>
          </Field>
          <Field label="Booking (if booked through Craft)">
            <select name="booking_id" defaultValue={row?.booking_id ?? ''} className={small}><option value="">None</option>{bookings.map((b) => <option key={b.id} value={b.id}>{b.domain} from {b.flight_start}</option>)}</select>
          </Field>
          <Field label="Banner size (optional)"><input name="size" placeholder="300x250" className={small} /></Field>

          <div className="text-xs uppercase tracking-wider text-faint md:col-span-4">From your own ad server</div>
          <Field label="Impressions"><input name="ad_server_impressions" required inputMode="numeric" className={small} /></Field>
          <Field label="Clicks"><input name="ad_server_clicks" required inputMode="numeric" className={small} /></Field>
          <Field label="Viewable impressions (optional)"><input name="viewable_impressions" inputMode="numeric" className={small} /></Field>
          <Field label="Spend this week (₦, optional)"><input name="spend_ngn" inputMode="numeric" className={small} /></Field>

          <div className="text-xs uppercase tracking-wider text-faint md:col-span-4">From Google Analytics (this placement’s links)</div>
          <Field label="Sessions"><input name="ga4_sessions" required inputMode="numeric" className={small} /></Field>
          <Field label="Results (chats, calls, sales)"><input name="conversions" required inputMode="numeric" className={small} /></Field>
          <Field label="Sessions with a 2nd page (optional)"><input name="second_pageview_sessions" inputMode="numeric" className={small} /></Field>
          <Field label="Average session, seconds (optional)"><input name="avg_session_seconds" inputMode="numeric" className={small} /></Field>

          <div className="text-xs uppercase tracking-wider text-faint md:col-span-4">From the website, and extras</div>
          <Field label="Impressions the website reports"><input name="publisher_reported_impressions" inputMode="numeric" className={small} /></Field>
          <Field label="Different device types (optional)"><input name="distinct_device_combos" inputMode="numeric" className={small} /></Field>
          <Field label="Days running (optional)"><input name="flight_days" inputMode="numeric" className={small} /></Field>
          <Field label="Clicks by hour (optional)" hint="24 numbers, midnight first."><input name="clicks_by_hour" placeholder="0, 0, 1, …" className={small} /></Field>
          <div className="md:col-span-4"><Button type="submit" disabled={!sites.length}>Check the numbers</Button>{!sites.length && <span className="ml-3 text-sm text-muted">Check a site first.</span>}</div>
        </form>
      </Card>
        </div>
      </details>

      {r && (
        <>
          <Card>
            <div className="font-mono text-xs uppercase tracking-wider text-faint">{row!.domain} · {row!.day}{row!.booking_id ? ` · booking ${row!.booking_id} (audit ${row!.id})` : ` · audit ${row!.id}`}</div>
            <h2 className={`mt-1 font-display text-2xl font-bold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-white'}`}>{label}</h2>
            <p className="mt-2 max-w-3xl text-sm text-zinc-300">{r.recommendation}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <Stat label="Click rate" value={pct(r.metrics.ctr)} tone={r.metrics.ctr != null && r.metrics.ctr > r.metrics.ctrBenchmark.suspicious ? 'bad' : undefined} />
              <Stat label="Clicks that arrived" value={pct(r.metrics.clickToSessionRetention, 0)} tone={r.metrics.clickToSessionRetention != null && r.metrics.clickToSessionRetention < 0.5 ? 'bad' : undefined} />
              <Stat label="Website over-reporting" value={r.metrics.publisherOverreportRatio != null ? `${r.metrics.publisherOverreportRatio.toFixed(2)}×` : '—'} tone={r.metrics.publisherOverreportRatio > 1.25 ? 'bad' : undefined} />
              <Stat label="Cost per result" value={naira(r.metrics.costPerConversionNgn)} />
            </div>
            <p className="mt-3 text-xs text-muted">Normal click rate for {r.metrics.ctrBenchmark.label}: {pct(r.metrics.ctrBenchmark.low)}–{pct(r.metrics.ctrBenchmark.high)}. Above {pct(r.metrics.ctrBenchmark.suspicious)} is a fraud sign, not a success. {r.sampleSize.note}</p>
          </Card>
          <Card>
            <h3 className="font-semibold text-white">Fraud signs</h3>
            <ul className="mt-2 divide-y divide-line">
              {r.signals.map((x: any) => (
                <li key={x.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0"><span className={x.fired ? (x.severity === 'critical' ? 'text-bad' : 'text-warn') : 'text-white'}>{x.label}</span><div className="text-xs text-muted">{x.detail}</div></div>
                  <span className={`shrink-0 text-xs ${x.fired ? (x.severity === 'critical' ? 'text-bad' : 'text-warn') : 'text-good'}`}>{x.fired ? (x.severity === 'critical' ? 'found — serious' : 'found') : 'clear'}</span>
                </li>
              ))}
            </ul>
          </Card>
          {r.humanChecksStillNeeded?.length > 0 && <Card><h3 className="font-semibold text-white">Still for you to check</h3><Bullets items={r.humanChecksStillNeeded} /></Card>}
          {row!.booking_id && <Notice>This check is saved against your booking: Craft’s back office uses it to decide whether the website gets its next payment.</Notice>}
        </>
      )}

      {past.length > 1 && (
        <Card>
          <h3 className="font-semibold text-white">Past checks</h3>
          <ul className="mt-2 divide-y divide-line">{past.map((x) => <li key={x.id} className="flex justify-between gap-3 py-2 text-sm"><Link href={`/websites/audit?audit=${x.id}`} className="text-white hover:text-brand-light">{x.domain}</Link><span className="text-muted">{VERDICT[x.verdict]?.[0] ?? x.verdict} · {x.day}</span></li>)}</ul>
        </Card>
      )}
    </Page>
  );
}
