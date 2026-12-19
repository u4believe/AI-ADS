import Link from 'next/link';
import { websiteChecksAction, websiteReportAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page, Pill, Stat } from '../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../web/server.ts';
import { config } from '../../../core/openweb/config.ts';
import { GLOSSARY, nextStep, publisherMessage, ROUTE_PLAIN } from '../../../core/openweb/plain.ts';
import { CopyButton } from '../../../web/components/client.tsx';
import { Steps } from '../../../web/components/websites.tsx';

const VERDICT: Record<string, [string, 'good' | 'warn' | 'bad' | 'info']> = {
  buy_recommended: ['Worth buying', 'good'],
  buy_with_guardrails: ['Buyable, with care', 'warn'],
  direct_only_verify_first: ['Only direct, after checks', 'warn'],
  avoid: ['Don’t buy', 'bad'],
  cannot_buy: ['No ad space to buy', 'info'],
};
const BUCKET: Record<string, string> = {
  open_programmatic: 'Sells through ad exchanges', direct_only: 'Sells directly', gated: 'No ad space found', walled_garden: 'A platform (Meta, TikTok, YouTube…)',
};
const PHASE: Record<string, string> = { before_payment: 'Before paying anything', before_flight: 'Before the ads go live', during_and_after: 'While running and after' };
const STATUS: Record<string, ['brand' | 'warn' | 'neutral', string]> = { pass: ['brand', 'done'], fail: ['warn', 'failed'], pending: ['neutral', 'to do'], not_applicable: ['neutral', 'n/a'] };
const WHO: Record<string, string> = { craft: 'Craft', human: 'You', advertiser_platform: 'Your Google account' };
const small = `${inputClass.replace('w-full ', '')} w-full py-2 text-sm`;
/** Who the money goes to on each way of buying. Direct deals go to the website, booked through Craft when escrow is on. */
const payTo = (r: { id: string; payee: string }, escrow: boolean) =>
  r.payee === 'publisher' ? (escrow ? 'The website — booked through Craft, paid in stages as it delivers' : 'The website, directly (agree the terms in writing)')
    : r.payee === 'dsp' ? 'The ad-buying platform (DSP) you buy through'
      : r.id === 'walled_garden' ? 'The platform, from your own account' : 'Google, from your own Google Ads account';

/** Advertising on open websites: paste a site, see whether to buy and how, and record what you found out. */
export default async function Websites({ searchParams }: { searchParams: Promise<{ report?: string; error?: string; ok?: string }> }) {
  const s = await requireOwner();
  const { report: reportId, error, ok } = await searchParams;
  const d = await db();
  const [row, recent] = await Promise.all([
    reportId ? d.one<{ id: number; report: any; created_at: string }>("SELECT id, report, to_char(created_at, 'DD Mon YYYY, HH24:MI') AS created_at FROM site_reports WHERE id = ? AND client_id = ?", [Number(reportId) || 0, s.clientId]) : null,
    d.all(`SELECT DISTINCT ON (domain) id, domain, verdict, quality_score, to_char(created_at, 'DD Mon') AS day FROM site_reports WHERE client_id = ? ORDER BY domain, created_at DESC`, [s.clientId]),
  ]);
  const r = row?.report;
  const profile = Object.fromEntries((await d.all<{ question: string; answer: string }>("SELECT question, answer FROM interview_answers WHERE client_id = ? AND question IN ('business_name', 'what_they_sell')", [s.clientId])).map((x) => [x.question, x.answer]));
  const a = r?.assessment;
  const m = r?.manualChecks ?? {};
  const [verdictLabel, tone] = a ? VERDICT[a.verdict] ?? [a.verdict, 'info'] : ['', 'info'];

  return (
    <Page title="Websites" width="max-w-5xl"
      lead="Advertise on Nigerian news sites and blogs, not only Meta. Paste a site: Craft checks whether it sells ad space at all, whether its audience looks real, which ways of buying it allows and what they cost — before you spend a naira.">
      <Steps current="/websites" />
      <ErrorFromQuery error={error} />
      {ok && <Notice tone="good">Saved, and the site has been checked again with what you found.</Notice>}

      <Card>
        <form action={websiteReportAction} className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
          <Field label="Website"><input name="site" required placeholder="e.g. lagosnews.com.ng" defaultValue={r?.domain ?? ''} className={inputClass} /></Field>
          <Field label="Monthly visits they claim (optional)"><input name="claimed_monthly_visits" inputMode="numeric" placeholder="e.g. 300000" className={inputClass} /></Field>
          <Button type="submit">Check this site</Button>
        </form>
        <p className="mt-2 text-xs text-muted">Takes up to half a minute: Craft reads the site’s ads.txt, its homepage and its domain record.</p>
      </Card>

      {a && (
        <>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="font-mono text-xs uppercase tracking-wider text-faint">{r.domain} · checked {row!.created_at}</div>
                <h2 className={`mt-1 font-display text-2xl font-bold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-white'}`}>{verdictLabel}</h2>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-300">{a.summary}</p>
              </div>
              <div className="grid min-w-[180px] gap-2">
                <Stat label="Quality score" value={`${a.qualityScore} / 100`} tone={a.qualityScore >= 60 ? 'good' : a.qualityScore < 45 ? 'bad' : undefined} />
                <Stat label="How it sells" value={BUCKET[a.bucket] ?? a.bucket} />
              </div>
            </div>
            {a.killListHits.length > 0 && <div className="mt-4"><Notice tone="bad"><b>Walk away:</b> {a.killListHits.join(' · ')}</Notice></div>}
          </Card>

          {(() => {
            const step = nextStep(a, r.domain);
            return (
              <div className="rounded-2xl border border-brand/40 bg-brand/10 p-5">
                <p className="text-xs uppercase tracking-wider text-brand-light">What to do next</p>
                <h3 className="mt-1 text-lg font-semibold text-white">{step.title}</h3>
                <p className="mt-1 max-w-3xl text-sm text-zinc-300">{step.body}</p>
                {step.action && <Link href={step.action.href} className="mt-3 inline-flex rounded-full bg-white px-5 py-2 text-sm font-semibold text-zinc-950 hover:bg-zinc-200">{step.action.label}</Link>}
              </div>
            );
          })()}

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <h3 className="font-semibold text-white">Warning signs</h3>
              {a.redFlags.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">{a.redFlags.map((f: string) => <li key={f}>{f}</li>)}</ul> : <p className="mt-2 text-sm text-muted">None found.</p>}
            </Card>
            <Card>
              <h3 className="font-semibold text-white">Good signs</h3>
              {a.positives.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">{a.positives.map((f: string) => <li key={f}>{f}</li>)}</ul> : <p className="mt-2 text-sm text-muted">None found.</p>}
            </Card>
          </div>

          <Card className="overflow-x-auto">
            <h3 className="font-semibold text-white">Ways to buy it</h3>
            <p className="text-sm text-muted">Only the ways this site accepts, from its own ads.txt and pages. Safest first.</p>
            <table className="mt-3 w-full min-w-[880px] text-left text-sm">
              <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Route</th><th className="py-2 pr-3 font-medium">You pay</th><th className="py-2 pr-3 font-medium">Price</th><th className="py-2 pr-3 font-medium">Minimum</th><th className="py-2 pr-3 font-medium">Live in</th><th className="py-2 font-medium">Fraud exposure</th></tr></thead>
              <tbody className="divide-y divide-line">
                {a.availableRoutes.length === 0 && <tr><td colSpan={6} className="py-3 text-muted">This site accepts no way of buying its space that Craft can find.</td></tr>}
                {a.availableRoutes.map((x: any) => (
                  <tr key={x.id}><td className="py-2 pr-3 text-white">{x.label}<div className="text-xs text-zinc-300">{ROUTE_PLAIN[x.id] ?? x.notes}</div></td><td className="py-2 pr-3 text-zinc-300">{payTo(x, config.escrowEnabled)}</td><td className="py-2 pr-3">{x.pricing}</td><td className="py-2 pr-3 text-muted">{x.minimum}</td><td className="py-2 pr-3 text-muted">{x.timeToLive}</td><td className="py-2 text-muted">{x.fraudExposure}</td></tr>
                ))}
              </tbody>
            </table>
            {a.blockedRoutes.length > 0 && (
              <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">Ways this site does not accept, and why ({a.blockedRoutes.length})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{a.blockedRoutes.map((b: any) => <li key={b.route}>{b.route.replace(/_/g, ' ')}: {b.why}</li>)}</ul>
              </details>
            )}
          </Card>

          {a.availableRoutes.some((x: any) => ['direct_small', 'direct_established', 'sponsored_content'].includes(x.id)) && (() => {
            const msg = publisherMessage({ domain: r.domain, businessName: profile.business_name ?? 'my business', whatTheySell: profile.what_they_sell ?? '' });
            return (
              <Card>
                <h3 className="font-semibold text-white">Message the website</h3>
                <p className="mt-1 text-sm text-muted">Send this to the contact on their “advertise” or “contact” page. Their answers are exactly what to record under “What you found out” below.</p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-line p-3"><div className="flex items-center justify-between text-xs uppercase tracking-wider text-faint">WhatsApp <CopyButton text={msg.whatsapp} /></div><p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{msg.whatsapp}</p></div>
                  <div className="rounded-xl border border-line p-3"><div className="flex items-center justify-between text-xs uppercase tracking-wider text-faint">Email <span className="flex gap-2"><CopyButton text={`${msg.subject}\n\n${msg.email}`} /><a href={`mailto:?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.email)}`} className="normal-case text-brand hover:underline">Open in email</a></span></div><p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{msg.email}</p></div>
                </div>
              </Card>
            );
          })()}

          <details className="rounded-2xl border border-line p-4 text-sm"><summary className="cursor-pointer text-white">Words on this page, explained</summary>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">{GLOSSARY.map(([w, m]) => <div key={w}><dt className="font-medium text-white">{w}</dt><dd className="text-muted">{m}</dd></div>)}</dl>
          </details>

          {a.openQuestions.length > 0 && (
            <Card>
              <h3 className="font-semibold text-white">Still to find out</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">{a.openQuestions.map((q: string) => <li key={q}>{q.replace(/ with site_record_manual_checks\.?/, ' below.')}</li>)}</ul>
            </Card>
          )}

          <Card>
            <h3 className="font-semibold text-white">Checklist</h3>
            {(['before_payment', 'before_flight', 'during_and_after'] as const).map((phase) => (
              <div key={phase} className="mt-4">
                <div className="text-xs uppercase tracking-wider text-faint">{PHASE[phase]}</div>
                <ul className="mt-2 divide-y divide-line">
                  {r.checklist.filter((c: any) => c.phase === phase).map((c: any) => (
                    <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-2 text-sm">
                      <div className="min-w-0"><span className="text-white">{c.label}</span>{c.blocking && c.phase === 'before_payment' && <span className="ml-2 text-xs text-warn">needed before paying</span>}<div className="text-xs text-muted">{String(c.detail).replace(/Then call site_record_manual_checks[^.]*\./, 'Then record it in “What you found out” below.').replace(/Generate with creative_brief_build[^.]*\.?/, 'Craft writes this for you under “Creative brief”.').replace(/Generate with tracking_plan_build[^.]*\.?/, 'Craft makes these under “Tracking”.').replace(/Run campaign_audit weekly\./, 'Run the “Weekly check” every week.').replace(/campaign_audit selects the family\./, 'Craft picks the right benchmark.')}</div></div>
                      <div className="flex shrink-0 items-center gap-2"><span className="text-xs text-muted">{WHO[c.owner] ?? c.owner}</span><Pill tone={STATUS[c.status]?.[0] ?? 'neutral'}>{STATUS[c.status]?.[1] ?? c.status}</Pill></div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>

          <Card>
            <h3 className="font-semibold text-white">What you found out</h3>
            <p className="mt-1 text-sm text-muted">The things only a person can check. Record only what you actually saw: they decide whether Craft will hold money for a direct booking with this site.</p>
            <form action={websiteChecksAction} className="mt-4 grid gap-3 md:grid-cols-2">
              <input type="hidden" name="site" value={r.domain} />
              <Field label="Monthly visits they claim"><input name="claimed_monthly_visits" inputMode="numeric" defaultValue={m.claimedMonthlyVisits ?? ''} className={small} /></Field>
              <Field label="Monthly visits SimilarWeb or Semrush shows" hint="Look the site up yourself."><input name="observed_monthly_visits" inputMode="numeric" defaultValue={m.observedMonthlyVisits ?? ''} className={small} /></Field>
              <Field label="How did you see their Google Analytics?">
                <select name="analytics_access" defaultValue={m.analyticsAccessMethod ?? ''} className={small}>
                  <option value="">Not yet</option><option value="read_only_access">They gave me read-only access</option><option value="screen_share">They showed me live on a screen-share</option>
                  <option value="screenshot_only">Only screenshots (not enough)</option><option value="refused">They refused</option>
                </select>
              </Field>
              <Field label="Will they run your own ad tag?" hint="So you count the views, not them.">
                <select name="accepts_third_party_ad_tag" defaultValue={m.acceptsThirdPartyAdTag === undefined ? '' : m.acceptsThirdPartyAdTag ? 'yes' : 'no'} className={small}><option value="">Not asked yet</option><option value="yes">Yes, in writing</option><option value="no">No</option></select>
              </Field>
              <Field label="Company on the CAC register?">
                <select name="cac_verified" defaultValue={m.cacVerified === undefined ? '' : m.cacVerified ? 'yes' : 'no'} className={small}><option value="">Not checked</option><option value="yes">Yes</option><option value="no">No</option></select>
              </Field>
              <Field label="Does the bank account name match the company?">
                <select name="account_name_matches" defaultValue={m.corporateAccountNameMatches === undefined ? '' : m.corporateAccountNameMatches ? 'yes' : 'no'} className={small}><option value="">Not checked</option><option value="yes">Yes</option><option value="no">No</option></select>
              </Field>
              <Field label="RC number"><input name="rc_number" defaultValue={m.rcNumber ?? ''} className={small} /></Field>
              <Field label="Makegood agreed (extra free days if they under-deliver)?">
                <select name="makegood_clause_agreed" defaultValue={m.makegoodClauseAgreed === undefined ? '' : m.makegoodClauseAgreed ? 'yes' : 'no'} className={small}><option value="">Not agreed yet</option><option value="yes">Yes</option><option value="no">No</option></select>
              </Field>
              <Field label="A day you saw your ad live on the site" hint={`From a phone and network never used on that site. Seen ${m.livePlacementVerifiedAt?.length ?? 0} time(s) so far.`}><input name="live_placement_sighted_on" type="date" className={small} /></Field>
              <Field label="Note"><input name="note" maxLength={1000} className={small} /></Field>
              <div className="md:col-span-2"><Button type="submit">Save and re-check the site</Button></div>
            </form>
          </Card>

          <details className="text-sm"><summary className="cursor-pointer text-muted">How the score was worked out</summary>
            <ul className="mt-2 space-y-1">{a.scoreFactors.map((f: any, i: number) => <li key={i} className="text-zinc-300"><span className={f.delta >= 0 ? 'text-good' : 'text-bad'}>{f.delta >= 0 ? '+' : ''}{f.delta}</span> {f.factor}: <span className="text-muted">{f.detail}</span></li>)}</ul>
          </details>
        </>
      )}

      {recent.length > 0 && (
        <Card>
          <h3 className="font-semibold text-white">Sites you’ve checked</h3>
          <ul className="mt-2 divide-y divide-line">
            {recent.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link href={`/websites?report=${x.id}`} className="text-white hover:text-brand-light">{x.domain}</Link>
                <span className="text-muted">{VERDICT[x.verdict]?.[0] ?? x.verdict} · {x.quality_score}/100 · {x.day}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
