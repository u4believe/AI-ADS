import Link from 'next/link';
import { daysRunning, LONG_RUNNING_DAYS } from '../../../../core/library/ads.ts';
import { BUSINESS_TYPES } from '../../../../core/interview.ts';
import { adminAdPermissionAction, adminLibraryAnalyzeAction, adminLibraryRunningAction } from '../../../../web/actions.ts';
import { mayLearn, PERMISSION_LABEL, PERMISSIONS, type Permission } from '../../../../core/library/permission.ts';
import { LOSER_DAYS, WINNER_DAYS } from '../../../../core/library/learn.ts';
import { Button, Card, ErrorFromQuery, inputClass, Notice, Page, Pill } from '../../../../web/components/ui.tsx';
import { learningDb, requireAdmin } from '../../../../web/server.ts';

const base = `${inputClass.replace('w-full ', '')} py-2 text-sm`;
const field = `${base} w-full`;
const typeLabel = (v: string | null) => (v ? BUSINESS_TYPES.find((t) => t.value === v)?.label.split(':')[0] ?? v : 'Type not set');
const PLATFORM: Record<string, string> = { meta: 'Facebook / Instagram', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', google: 'Google', other: 'Other' };
const SOURCE: Record<string, string> = { manual: 'Saved by hand', meta_api: 'Meta Ad Library API', tiktok_api: 'TikTok library API', google_bq: 'Google transparency data' };

type View = 'nigerian' | 'reference' | 'learned' | 'stats';
const OUTCOME: Record<string, [string, 'brand' | 'warn' | 'neutral']> = { winner: ['likely winner', 'brand'], loser: ['likely loser', 'warn'], unproven: ['outcome unknown yet', 'neutral'] };

/** The ad library: Nigerian ads saved by hand, reference ads from the official libraries, and what they teach. */
export default async function AdLibrary({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; view?: string }> }) {
  await requireAdmin();
  const { error, ok, view: v } = await searchParams;
  const view: View = v === 'reference' || v === 'stats' || v === 'learned' ? v : 'nigerian';
  const d = await learningDb();
  const [ads, counts, stats, learned] = await Promise.all([
    view === 'stats' || view === 'learned' ? Promise.resolve([]) : d.all(
      `SELECT a.id, a.source, a.platform, a.url, a.market, a.advertiser, a.advertiser_location, a.business_type, a.format, a.ad_text, a.headline, a.call_to_action,
              to_char(a.started_on, 'YYYY-MM-DD') AS started_on, to_char(a.last_seen_running, 'YYYY-MM-DD') AS last_seen_running, to_char(a.stopped_on, 'YYYY-MM-DD') AS stopped_on,
              a.reach, a.topic, a.notes, a.analysis, a.media, (a.screenshot IS NOT NULL OR a.blob_key IS NOT NULL) AS has_screenshot, a.outcome, a.permission, a.permission_note,
              (SELECT COUNT(*)::int FROM pattern_evidence e WHERE e.ad_id = a.id) AS patterns
       FROM library_ads a WHERE ${view === 'nigerian' ? "a.market = 'NG'" : "a.market <> 'NG'"}
       ORDER BY a.created_at DESC LIMIT 80`),
    d.one(`SELECT COUNT(*) FILTER (WHERE market = 'NG')::int AS nigerian, COUNT(*) FILTER (WHERE market <> 'NG')::int AS reference,
                  COUNT(*) FILTER (WHERE analysis IS NOT NULL)::int AS analysed,
                  (SELECT COUNT(DISTINCT pattern_id)::int FROM pattern_evidence) AS patterns
           FROM library_ads`),
    d.all("SELECT source, name, data, to_char(fetched_at, 'YYYY-MM-DD') AS fetched FROM library_stats ORDER BY name"),
    view !== 'learned' ? Promise.resolve([]) : d.all(
      `SELECT id, name, business_type, stage, language_style, strength, summary, template, winners, losers, unproven, why_it_fails, to_char(last_seen, 'YYYY-MM-DD') AS last_seen
       FROM patterns WHERE winners + losers + unproven > 0 ORDER BY business_type, stage, (losers > winners), strength DESC`),
  ]);
  const tab = (key: View, label: string) => (
    <Link href={`/admin/ad-library?view=${key}`} className={`rounded-full border px-4 py-2 text-[13px] font-semibold ${view === key ? 'border-white bg-white text-zinc-950' : 'border-line bg-card text-muted hover:text-white'}`}>{label}</Link>
  );

  return (
    <Page title="Ad library" width="max-w-6xl"
      lead="Real ads to learn from. Save Nigerian ads you find in the Meta, TikTok or YouTube libraries; the AI breaks each one down and Craft learns its hook, offer and angle patterns automatically, from winners and losers alike. The writers follow what is proven and avoid what did not last. Saved hooks also stop Craft writing near-copies of them.">
      <ErrorFromQuery error={error} />
      {ok && <Notice tone="good">{ok}.</Notice>}

      <Card>
        <h2 className="font-semibold text-white">Save a Nigerian ad</h2>
        <p className="mt-1 text-sm text-muted">
          Find it in the <a className="text-brand-light underline" href="https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=NG" target="_blank" rel="noreferrer">Meta Ad Library (Nigeria)</a>,
          {' '}<a className="text-brand-light underline" href="https://ads.tiktok.com/business/creativecenter/inspiration/topads/pc/en" target="_blank" rel="noreferrer">TikTok Top Ads</a> or
          {' '}<a className="text-brand-light underline" href="https://adstransparency.google.com/?region=NG" target="_blank" rel="noreferrer">Google Ads Transparency (Nigeria)</a>. Paste its link and copy its words in. Ads that have run for a long time are the most worth saving.
        </p>
        <form action="/api/admin/library-ad" method="post" encType="multipart/form-data" className="mt-5 grid gap-3 md:grid-cols-2">
          <label className="text-sm text-zinc-300 md:col-span-2">Link to the ad<input name="link" required placeholder="https://www.facebook.com/ads/library/?id=…" className={`${field} mt-1`} /></label>
          <label className="text-sm text-zinc-300">Advertiser<input name="advertiser" placeholder="e.g. the Page or account name" className={`${field} mt-1`} /></label>
          <label className="text-sm text-zinc-300">Type of business
            <select name="business_type" defaultValue="" className={`${field} mt-1`}>
              <option value="">Let the AI guess</option>
              {BUSINESS_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <label className="text-sm text-zinc-300 md:col-span-2">The ad’s words, or what is said in the video<textarea name="ad_text" rows={5} placeholder="Copy the main text. For a video, type what is said, especially the first line." className={`${field} mt-1`} /></label>
          <label className="text-sm text-zinc-300">Headline<input name="headline" className={`${field} mt-1`} /></label>
          <label className="text-sm text-zinc-300">Button<input name="call_to_action" placeholder="e.g. Send message" className={`${field} mt-1`} /></label>
          <label className="text-sm text-zinc-300">Format
            <select name="format" defaultValue="" className={`${field} mt-1`}><option value="">—</option><option value="video">Video</option><option value="image">Picture</option><option value="carousel">Carousel</option><option value="text">Text</option></select>
          </label>
          <label className="text-sm text-zinc-300">Started running on<input name="started_on" type="date" className={`${field} mt-1`} /><span className="text-xs text-muted">The library shows “Started running on …”.</span></label>
          <label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" name="still_running" defaultChecked className="h-5 w-5 accent-pink-500" /> Still running today</label>
          <label className="text-sm text-zinc-300">Screenshot (optional, up to 5 MB)<input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="mt-1 block text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-raised file:px-4 file:py-1.5 file:text-sm file:text-white" /></label>
          <label className="text-sm text-zinc-300 md:col-span-2">Notes<input name="notes" placeholder="Anything worth remembering: comments, price shown, landing page…" className={`${field} mt-1`} /></label>
          <div className="md:col-span-2"><Button type="submit">Save and break it down</Button></div>
        </form>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        {tab('nigerian', `Nigerian ads (${counts?.nigerian ?? 0})`)}
        {tab('reference', `Reference ads (${counts?.reference ?? 0})`)}
        {tab('learned', `What Craft has learned (${counts?.patterns ?? 0})`)}
        {tab('stats', 'Reference figures')}
        <span className="ml-auto text-sm text-muted">{counts?.analysed ?? 0} ads broken down · {counts?.patterns ?? 0} patterns learned</span>
      </div>

      {(view === 'nigerian' || view === 'reference') && (ads.length === 0
        ? <Card><p className="text-sm text-muted">{view === 'nigerian' ? 'No Nigerian ads saved yet. Save the first one above.' : 'No reference ads yet. Run an import: see “Reference figures” for how.'}</p></Card>
        : <div className="space-y-4">{ads.map((a) => {
          const days = daysRunning(a as { started_on: string | null; last_seen_running: string | null; stopped_on: string | null });
          const x = a.analysis as any;
          return (
            <Card key={a.id} className="scroll-mt-24">
              <div id={a.id} className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">{a.advertiser || 'Unknown advertiser'}</span>
                    <Pill>{PLATFORM[a.platform] ?? a.platform}</Pill>
                    <Pill>{typeLabel(a.business_type)}</Pill>
                    {days !== null && <Pill tone={days >= LONG_RUNNING_DAYS ? 'brand' : 'neutral'}>{a.stopped_on ? `ran ${days} days` : `running ${days}+ days`}</Pill>}
                    {a.stopped_on && <Pill tone="warn">stopped</Pill>}
                    {a.permission !== 'patterns' && <Pill tone={a.permission === 'training' ? 'brand' : 'warn'}>permission: {PERMISSION_LABEL[a.permission as Permission].toLowerCase()}</Pill>}
                    {a.outcome && <Pill tone={OUTCOME[a.outcome][1]}>{OUTCOME[a.outcome][0]}</Pill>}
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    {SOURCE[a.source]} · {a.market === 'NG' ? 'Nigeria' : `ran in ${a.market}`}{a.advertiser_location === 'NG' && a.market !== 'NG' ? ' · Nigerian advertiser' : ''}
                    {a.started_on ? ` · started ${a.started_on}` : ''}{a.last_seen_running ? ` · last seen running ${a.last_seen_running}` : ''}{a.reach ? ` · ${a.reach}` : ''}{a.topic ? ` · ${a.topic}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {a.url && <a href={a.url} target="_blank" rel="noreferrer" className="rounded-full border border-white/10 bg-white/[0.08] px-4 py-2 text-[13px] text-white hover:bg-white/[0.14]">Open in library</a>}
                  <form action={adminLibraryRunningAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="view" value={view} /><input type="hidden" name="running" value="yes" /><Button variant="secondary" type="submit">Still running today</Button></form>
                  {!a.stopped_on && <form action={adminLibraryRunningAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="view" value={view} /><input type="hidden" name="running" value="no" /><Button variant="secondary" type="submit">It has stopped</Button></form>}
                </div>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
                <div className="space-y-3">
                  {a.has_screenshot && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/admin/library-ad/${a.id}/screenshot`} alt={`Screenshot of the ad by ${a.advertiser || 'an advertiser'}`} className="max-h-80 rounded-xl border border-line object-contain" />
                  )}
                  {a.headline && <p className="text-sm text-white"><span className="text-muted">Headline: </span>{a.headline}</p>}
                  {a.ad_text ? <p className="whitespace-pre-line text-sm text-zinc-300">{a.ad_text.length > 700 ? `${a.ad_text.slice(0, 700)}…` : a.ad_text}</p>
                    : <p className="text-sm text-muted">{(a.media as string[]).length ? 'No words from this source: watch the video in the library.' : 'No words saved.'}</p>}
                  {a.call_to_action && <p className="text-sm text-white"><span className="text-muted">Button: </span>{a.call_to_action}</p>}
                  {a.notes && <p className="text-xs text-muted">Notes: {a.notes}</p>}
                  <details className="text-sm"><summary className="cursor-pointer text-muted">May Craft learn from this ad?{a.permission_note ? ` ${a.permission_note}` : ''}</summary>
                    <form action={adminAdPermissionAction} className="mt-2 flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={a.id} /><input type="hidden" name="view" value={view} />
                      <select name="permission" aria-label="Permission" defaultValue={a.permission} className={field}>{PERMISSIONS.map((x) => <option key={x} value={x}>{PERMISSION_LABEL[x]}</option>)}</select>
                      <input name="note" defaultValue={a.permission_note ?? ''} placeholder="Who agreed, and how" className={field} />
                      <Button type="submit" variant="secondary">Save permission</Button>
                    </form>
                  </details>
                </div>
                <div className="rounded-2xl border border-line bg-paper p-4">
                  {!x ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-muted">{!mayLearn(a.permission) ? 'Not studied: Craft has no permission to learn from this ad.' : a.ad_text || a.headline ? 'Not broken down yet.' : 'Add the ad’s words to break it down.'}</p>
                      {mayLearn(a.permission) && (a.ad_text || a.headline) && <form action={adminLibraryAnalyzeAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="view" value={view} /><Button type="submit" variant="secondary">Break it down</Button></form>}
                    </div>
                  ) : (
                    <div className="space-y-2 text-sm">
                      <p className="font-display text-base font-semibold text-white">“{x.hook}”</p>
                      <p className="text-xs text-muted">{x.hook_type?.replace('_', ' ')} · {x.language_style} · converts by {x.conversion_route?.replace('_', ' ')}</p>
                      <p><span className="text-muted">Offer: </span>{x.offer ?? 'none stated'}</p>
                      <p><span className="text-muted">Angle: </span>{x.angle}</p>
                      {x.proof && <p><span className="text-muted">Proof: </span>{x.proof}</p>}
                      <ol className="list-decimal space-y-0.5 pl-5 text-zinc-300">{(x.structure ?? []).map((s: string, i: number) => <li key={i}>{s}</li>)}</ol>
                      <p><span className="text-good">Why it might work: </span>{x.why_it_might_work}</p>
                      <p><span className="text-warn">Weak spots: </span>{x.weaknesses}</p>
                      <div className="mt-3 rounded-xl border border-line p-3">
                        <p className="text-xs uppercase tracking-wide text-faint">Patterns learned from this ad</p>
                        {(['hook', 'offer', 'angle'] as const).map((st) => {
                          const pt = x.patterns?.[st] ?? (st === 'hook' ? x.pattern : null);
                          return pt ? <p key={st} className="mt-1.5"><span className="text-muted">{st}: </span><span className="text-white">{pt.name}</span> — <span className="text-zinc-300">{pt.template}</span></p> : null;
                        })}
                        <p className="mt-2 text-xs text-muted">{a.patterns ? `In Craft's memory as ${a.patterns} pattern${a.patterns === 1 ? '' : 's'}` : 'Not learned yet'}, counted as {a.outcome ? OUTCOME[a.outcome][0] : 'unknown'}. Mark it running or stopped as you check it: the evidence updates.</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          );
        })}</div>)}

      {view === 'learned' && (
        <Card className="overflow-x-auto">
          <p className="text-sm text-muted">Every broken-down ad adds its hook, offer and angle structures here, merged with ones already known. Ads from a connected account are judged by their real results, and stay unknown when those say too little. Other ads count as a likely winner after {WINNER_DAYS}+ days running and a likely loser if they stopped within {LOSER_DAYS} days. The writers follow the strongest patterns and are told to avoid the ones marked below.</p>
          {learned.length === 0 ? <p className="mt-4 text-sm text-muted">Nothing learned yet: save and break down some ads.</p> : (
            <table className="mt-4 w-full min-w-[900px] text-left text-sm">
              <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Pattern</th><th className="py-2 pr-3 font-medium">Business · stage</th><th className="py-2 pr-3 text-right font-medium">Winners</th><th className="py-2 pr-3 text-right font-medium">Losers</th><th className="py-2 pr-3 text-right font-medium">Unknown</th><th className="py-2 pr-3 text-right font-medium">Strength</th><th className="py-2 font-medium" /></tr></thead>
              <tbody className="divide-y divide-line">
                {learned.map((pt) => (
                  <tr key={pt.id} className="align-top">
                    <td className="py-2 pr-3"><div className="text-white">{pt.name}</div><div className="text-xs text-muted">{pt.template}</div>{pt.losers > pt.winners && pt.why_it_fails && <div className="mt-1 text-xs text-warn">What went wrong: {pt.why_it_fails}</div>}</td>
                    <td className="py-2 pr-3 text-muted">{typeLabel(pt.business_type === 'general' ? null : pt.business_type)} · {pt.stage} · {pt.language_style}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pt.winners}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pt.losers}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pt.unproven}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{Math.round(pt.strength * 100)}%</td>
                    <td className="py-2">{pt.losers > pt.winners ? <Pill tone="warn">avoid</Pill> : pt.winners > 0 ? <Pill tone="brand">proven</Pill> : <Pill>learning</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {view === 'stats' && (
        <>
          {stats.length === 0 && <Card><p className="text-sm text-muted">No reference figures yet.</p></Card>}
          {stats.map((s) => (
            <Card key={`${s.source}-${s.name}`} className="overflow-x-auto">
              <h2 className="font-semibold text-white">{s.name === 'removal_reasons' ? 'Why Google removed ads' : s.name === 'format_and_run_length_by_topic' ? 'How long ads run, by topic and format' : s.name}</h2>
              <p className="text-xs text-muted">Google Ads Transparency data (ads shown in Europe and Turkey) · fetched {s.fetched}</p>
              <table className="mt-3 w-full min-w-[640px] text-left text-sm">
                {s.name === 'removal_reasons' ? (
                  <>
                    <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Category</th><th className="py-2 pr-3 font-medium">Policy</th><th className="py-2 text-right font-medium">Ads removed</th></tr></thead>
                    <tbody className="divide-y divide-line">{(s.data as any[]).slice(0, 40).map((r, i) => <tr key={i}><td className="py-1.5 pr-3">{r.category}</td><td className="py-1.5 pr-3 text-muted">{r.reason}</td><td className="py-1.5 text-right tabular-nums">{r.ads.toLocaleString()}</td></tr>)}</tbody>
                  </>
                ) : (
                  <>
                    <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Topic</th><th className="py-2 pr-3 font-medium">Format</th><th className="py-2 pr-3 text-right font-medium">Ads</th><th className="py-2 pr-3 text-right font-medium">Typical run</th><th className="py-2 text-right font-medium">Longest 10% run</th></tr></thead>
                    <tbody className="divide-y divide-line">{(s.data as any[]).slice(0, 80).map((r, i) => <tr key={i}><td className="py-1.5 pr-3">{r.topic}</td><td className="py-1.5 pr-3 text-muted">{r.format}</td><td className="py-1.5 pr-3 text-right tabular-nums">{r.ads.toLocaleString()}</td><td className="py-1.5 pr-3 text-right tabular-nums">{r.median_days} days</td><td className="py-1.5 text-right tabular-nums">{r.p90_days}+ days</td></tr>)}</tbody>
                  </>
                )}
              </table>
            </Card>
          ))}
          <Card>
            <h2 className="font-semibold text-white">Connecting the reference sources</h2>
            <p className="mt-1 text-sm text-muted">These official sources cover ads shown in Europe, not Nigerian ads, so they are for reference: how ads are built, how long they run, why they get removed. Each needs a key set on the server, then a run from the command line.</p>
            <ul className="mt-3 space-y-2 text-sm text-zinc-300">
              <li><span className="text-white">Meta Ad Library API</span> — a Meta developer app with identity confirmed; set <code>META_AD_LIBRARY_TOKEN</code>. Run <code>npm run library -- meta --terms &quot;Lagos,Lekki,naira&quot;</code>: finds Nigerian businesses that also advertise in Europe and the UK.</li>
              <li><span className="text-white">TikTok Commercial Content API</span> — an approved research client; set <code>TIKTOK_CLIENT_KEY</code> and <code>TIKTOK_CLIENT_SECRET</code>. Run <code>npm run library -- tiktok --terms &quot;Nigeria,Lagos&quot;</code>.</li>
              <li><span className="text-white">Google Ads Transparency data</span> — a Google Cloud project with BigQuery; set <code>GOOGLE_SERVICE_ACCOUNT_JSON</code>. Run <code>npm run library -- google</code>: Nigerian advertisers&apos; ads, run lengths by topic, and removal reasons. Each query is capped at 25 GB scanned (inside BigQuery&apos;s free 1 TB a month).</li>
            </ul>
          </Card>
        </>
      )}
      <p className="text-xs text-muted"><Link href="/admin" className="underline">Back to the back office</Link></p>
    </Page>
  );
}
