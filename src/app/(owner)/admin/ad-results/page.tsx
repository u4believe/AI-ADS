import Link from 'next/link';
import { benchmarksFrom, campaignSummaries, MIN_CAMPAIGNS_FOR_BENCHMARK, MIN_TEST_SPEND_NGN } from '../../../../core/adresults/benchmarks.ts';
import { KIND_LABEL } from '../../../../core/adresults/import.ts';
import { BUSINESS_TYPES } from '../../../../core/interview.ts';
import { PERMISSION_LABEL, PERMISSIONS, type Permission } from '../../../../core/library/permission.ts';
import { adminAccountPermissionAction, adminImportDriveAction, adminMapCampaignAction, adminMetaDiscoverAction, adminMetaLabelAction, adminMetaSyncAction, adminNameConversionAction } from '../../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, inputClass, Notice, Page, Pill } from '../../../../web/components/ui.tsx';
import { learningDb, naira, requireAdmin } from '../../../../web/server.ts';

const typeLabel = (v: string | null) => (v ? BUSINESS_TYPES.find((t) => t.value === v)?.label.split(':')[0] ?? v : '—');
const pct = (n: number | null, d = 1) => (n === null ? '—' : `${n.toFixed(d)}%`);
// The shared input style is full-width; these sit in a row, so each sets its own width.
const small = `${inputClass.replace('w-full ', '')} py-1.5 text-sm`;

/** Real ad results: import them, see what they say, and fill in what is missing so they count. */
export default async function AdResults({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const { error, ok } = await searchParams;
  const d = await learningDb();
  const [summaries, imports, conversionNames, metaAccounts] = await Promise.all([
    campaignSummaries(d),
    d.all(`SELECT id, account, file_name, level, rows_saved, to_char(period_start, 'YYYY-MM-DD') AS period_start, to_char(period_end, 'YYYY-MM-DD') AS period_end,
             missing_columns, source, created_at FROM ad_imports ORDER BY id DESC LIMIT 20`),
    d.all('SELECT account, indicator, label, kind FROM ad_conversion_names ORDER BY account, label'),
    d.all(`SELECT id, name, account_label, currency, enabled, last_error, permission, permission_note, permission_by, to_char(permission_at, 'YYYY-MM-DD') AS permission_at, to_char(last_synced_at, 'YYYY-MM-DD HH24:MI') AS synced, to_char(synced_until, 'YYYY-MM-DD') AS synced_until
           FROM meta_ad_accounts ORDER BY name`),
  ]);
  const tokenSet = Boolean(process.env.META_MARKETING_TOKEN);
  const benchmarks = benchmarksFrom(summaries);
  const unmatched = summaries.filter((c) => !c.mapped);
  const accounts = [...new Set(summaries.map((c) => c.account))];
  const unnamed = new Map<string, { account: string; indicator: string; campaigns: string[]; results: number }>();
  for (const c of summaries.filter((x) => x.unnamedConversion)) {
    const k = `${c.account}\u0000${c.indicator}`;
    const u = unnamed.get(k) ?? { account: c.account, indicator: c.indicator!, campaigns: [], results: 0 };
    u.campaigns.push(c.campaign);
    u.results += c.results;
    unnamed.set(k, u);
  }
  const latestMissing = imports[0]?.missing_columns as { name: string; why: string }[] | undefined;
  const withoutPrice = summaries.filter((c) => c.mapped && c.kind === 'purchase' && c.profitNgn === null).length;

  return (
    <Page title="Ad results" width="max-w-6xl"
      lead="Real results from Meta Ads Manager. Every export you bring in updates the benchmarks owners see on their margin page and that the offer writer uses.">
      <ErrorFromQuery error={error} />
      {ok && <Notice tone="good">{ok}.</Notice>}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="font-semibold text-white">From the shared Drive folder</h2>
          <p className="mt-1 text-sm text-muted">Reads every export and key sheet in the folder. Run it whenever the ads creator adds files; anything already imported is skipped.</p>
          <form action={adminImportDriveAction} className="mt-4 flex flex-col gap-3">
            <input name="folder" defaultValue={process.env.AIADS_ADS_DRIVE_FOLDER ?? ''} placeholder="https://drive.google.com/drive/folders/…" className={`${small} w-full`} />
            <Button type="submit" className="self-start">Import from Drive</Button>
          </form>
        </Card>
        <Card>
          <h2 className="font-semibold text-white">Upload a file</h2>
          <p className="mt-1 text-sm text-muted">An Ads Manager export (.csv or .xlsx) or a key sheet (campaign name → type of business).</p>
          <form action="/api/admin/ad-import" method="post" encType="multipart/form-data" className="mt-4 flex flex-col gap-3">
            <input name="account" list="accounts" required placeholder="Whose ad account? e.g. CLIENT ACCOUNT" className={`${small} w-full`} />
            <datalist id="accounts">{accounts.map((a) => <option key={a} value={a} />)}</datalist>
            <input name="file" type="file" accept=".csv,.xlsx" required className="text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-raised file:px-4 file:py-1.5 file:text-sm file:text-white" />
            <Button type="submit" variant="secondary" className="self-start">Upload</Button>
          </form>
        </Card>
      </div>

      <h2 id="meta" className="scroll-mt-24 text-lg font-semibold text-white">Connected Meta ad accounts</h2>
      <Card>
        <p className="text-sm text-muted">Read-only access through Meta&apos;s Marketing API. Every day the worker pulls each account&apos;s results ad by ad, with the ad&apos;s words and picture, so no export is needed and the memory learns from real winners and losers.</p>
        {!tokenSet ? (
          <div className="mt-4 space-y-2 text-sm text-zinc-300">
            <p className="text-white">Not connected yet. To connect:</p>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>In Craft&apos;s Meta Business portfolio (business.facebook.com), note its <b>Business ID</b> (Settings → Business info) and send it to the ads creator.</li>
              <li>The ads creator shares his ad accounts with Craft: <b>Settings → Accounts → Ad accounts → choose the account → Assign partners → Business ID</b>, with <b>View performance</b> only.</li>
              <li>In Craft&apos;s portfolio, accept the accounts, then <b>Users → System users → Add</b> (role Employee) → <b>Assign assets</b> → the shared ad accounts → <b>View performance</b>.</li>
              <li>Create a Meta app (developers.facebook.com, type Business, linked to Craft&apos;s portfolio). Back on the system user: <b>Generate new token</b> → that app → permission <b>ads_read</b> → never expires.</li>
              <li>Put the token on the server as <code>META_MARKETING_TOKEN</code>, restart, then press <b>Find accounts</b> below.</li>
            </ol>
          </div>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap gap-2">
              <form action={adminMetaDiscoverAction}><Button type="submit" variant="secondary">Find accounts</Button></form>
              {metaAccounts.length > 0 && <form action={adminMetaSyncAction}><Button type="submit">Sync now</Button></form>}
            </div>
            <ul className="mt-4 divide-y divide-line">
              {metaAccounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-white">{a.name} <span className="text-xs text-muted">· {a.id} · {a.currency}</span></div>
                    <div className="text-xs text-muted">{a.synced ? `Last synced ${a.synced}, results to ${a.synced_until}` : 'Not synced yet'}</div>
                    {a.last_error && <div className="text-xs text-bad">Last sync failed: {a.last_error}</div>}
                  </div>
                  <form action={adminMetaLabelAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="id" value={a.id} />
                    <input name="label" defaultValue={a.account_label} title="File results under this name, e.g. MY ACCONT, to match the Drive imports" className={`${small} w-44`} />
                    <label className="flex items-center gap-1.5 text-sm text-muted"><input type="checkbox" name="enabled" defaultChecked={a.enabled} className="h-4 w-4 accent-pink-500" /> sync</label>
                    <Button type="submit" variant="secondary">Save</Button>
                  </form>
                  <form action={adminAccountPermissionAction} className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-line p-3">
                    <input type="hidden" name="id" value={a.id} />
                    <span className="text-sm text-white">May Craft learn from these ads?</span>
                    <Pill tone={a.permission === 'refused' || a.permission === 'pending' ? 'warn' : 'brand'}>{PERMISSION_LABEL[a.permission as Permission]}</Pill>
                    <select name="permission" aria-label="Permission" defaultValue={a.permission} className={`${small} w-auto`}>{PERMISSIONS.map((x) => <option key={x} value={x}>{PERMISSION_LABEL[x]}</option>)}</select>
                    <input name="note" defaultValue={a.permission_note ?? ''} placeholder="Who agreed, and how" className={`${small} w-64`} />
                    <Button type="submit" variant="secondary">Save permission</Button>
                    {a.permission_at && <span className="text-xs text-muted">Recorded {a.permission_at} by {a.permission_by}</span>}
                    <span className="w-full text-xs text-muted">Until someone agrees, the ads are stored but the AI does not study them. An ad given its own answer in the Ad library keeps it.</span>
                  </form>
                </li>
              ))}
              {metaAccounts.length === 0 && <li className="py-3 text-sm text-muted">No accounts found yet: press Find accounts.</li>}
            </ul>
          </>
        )}
      </Card>

      <h2 className="text-lg font-semibold text-white">What the results say</h2>
      <Card className="overflow-x-auto">
        {benchmarks.length === 0 ? <p className="text-sm text-muted">Nothing to show yet: import an export and give its campaigns a type of business.</p> : (
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="text-xs uppercase text-muted">
              <tr><th className="py-2 pr-3 font-medium">Business type</th><th className="py-2 pr-3 font-medium">Typical cost</th><th className="py-2 pr-3 font-medium">Middle half</th><th className="py-2 pr-3 text-right font-medium">Campaigns with results</th><th className="py-2 pr-3 text-right font-medium">Clicks → result</th><th className="py-2 pr-3 text-right font-medium">Link CTR</th><th className="py-2 pr-3 text-right font-medium">Cost / 1,000 views</th><th className="py-2 pr-3 text-right font-medium">Video hook</th><th className="py-2 font-medium" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {benchmarks.map((b) => (
                <tr key={`${b.businessType}-${b.kind}`}>
                  <td className="py-2 pr-3 text-white">{typeLabel(b.businessType)}</td>
                  <td className="py-2 pr-3 tabular-nums">{b.costPerResult ? `${naira(Math.round(b.costPerResult.median))} per ${b.kindLabel}` : '—'}</td>
                  <td className="py-2 pr-3 tabular-nums text-muted">{b.costPerResult ? `${naira(Math.round(b.costPerResult.low))}–${naira(Math.round(b.costPerResult.high))}` : '—'}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{b.campaignsWithResults} of {b.campaignsTested}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{pct(b.clickToResultPercent)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{pct(b.linkCtrPercent, 2)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{b.cpmNgn === null ? '—' : naira(Math.round(b.cpmNgn))}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{pct(b.hookRatePercent, 0)}</td>
                  <td className="py-2">{b.reliable ? <Pill tone="brand">shown to owners</Pill> : <Pill>too few campaigns</Pill>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-muted">
          Counts campaigns that spent at least {naira(MIN_TEST_SPEND_NGN)}, whose type of business is known and whose result is an order, lead, chat, checkout or booking.
          Owners see a benchmark once {MIN_CAMPAIGNS_FOR_BENCHMARK} campaigns of their type got that result. Middle half: the cheapest quarter and dearest quarter left out.
        </p>
      </Card>

      <h2 className="text-lg font-semibold text-white">Still missing</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><div className="font-mono text-[11px] uppercase text-faint">Campaigns with no type</div><div className="mt-1 font-display text-2xl font-bold text-white">{unmatched.length}</div><a href="#unmatched" className="text-xs text-brand-light">Fill in below</a></Card>
        <Card><div className="font-mono text-[11px] uppercase text-faint">Unnamed conversions</div><div className="mt-1 font-display text-2xl font-bold text-white">{unnamed.size}</div><a href="#conversions" className="text-xs text-brand-light">Name them below</a></Card>
        <Card><div className="font-mono text-[11px] uppercase text-faint">Sales campaigns with no price</div><div className="mt-1 font-display text-2xl font-bold text-white">{withoutPrice}</div><p className="text-xs text-muted">Without price and cost, profit is unknown.</p></Card>
        <Card><div className="font-mono text-[11px] uppercase text-faint">Columns missing from the last export</div><div className="mt-1 font-display text-2xl font-bold text-white">{latestMissing?.length ?? 0}</div><p className="text-xs text-muted">{latestMissing?.map((c) => c.name).join(', ') || 'None'}</p></Card>
      </div>

      <h2 id="unmatched" className="scroll-mt-24 text-lg font-semibold text-white">Campaigns with no type of business ({unmatched.length})</h2>
      <Card className="overflow-x-auto">
        {unmatched.length === 0 ? <p className="text-sm text-muted">Every imported campaign has a type of business.</p> : (
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Campaign</th><th className="py-2 pr-3 text-right font-medium">Spent</th><th className="py-2 pr-3 font-medium">Results</th><th className="py-2 font-medium">Type of business · client code · price · cost per sale</th></tr></thead>
            <tbody className="divide-y divide-line">
              {unmatched.map((c) => (
                <tr key={`${c.account}-${c.campaign}`}>
                  <td className="py-2 pr-3"><div className="text-white">{c.campaign}</div><div className="text-xs text-muted">{c.account} · {c.first} to {c.last}</div></td>
                  <td className="py-2 pr-3 text-right tabular-nums">{naira(Math.round(c.spendNgn))}</td>
                  <td className="py-2 pr-3 tabular-nums">{c.results ? `${c.results} ${KIND_LABEL[c.kind]}${c.results === 1 ? '' : 's'}` : 'none'}</td>
                  <td className="py-2">
                    <form action={adminMapCampaignAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="account" value={c.account} />
                      <input type="hidden" name="campaign" value={c.campaign} />
                      <select name="business_type" required defaultValue="" className={`${small} w-auto`}>
                        <option value="" disabled>Type of business…</option>
                        {BUSINESS_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                      <input name="client_code" placeholder="C01" className={`${small} w-20`} />
                      <input name="price_ngn" inputMode="numeric" placeholder="Price ₦" className={`${small} w-28`} />
                      <input name="cost_ngn" inputMode="numeric" placeholder="Cost ₦" className={`${small} w-28`} />
                      <Button type="submit" variant="secondary">Save</Button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <h2 id="conversions" className="scroll-mt-24 text-lg font-semibold text-white">Custom conversions</h2>
      <Card>
        <p className="text-sm text-muted">Ads Manager exports custom conversions as numbers only. Until each one is named, its results are left out of the benchmarks. Ask the ads creator what each one counts (Events Manager → Custom conversions shows the ID).</p>
        <ul className="mt-4 divide-y divide-line">
          {[...unnamed.values()].map((u) => (
            <li key={`${u.account}-${u.indicator}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="break-all font-mono text-xs text-white">{u.indicator.replace('actions:offsite_conversion.', '')}</div>
                <div className="text-xs text-muted">{u.account} · {u.results} results · used by {u.campaigns.join(', ')}</div>
              </div>
              <form action={adminNameConversionAction} className="flex flex-wrap gap-2">
                <input type="hidden" name="account" value={u.account} />
                <input type="hidden" name="indicator" value={u.indicator} />
                <input name="label" required placeholder="What it counts, e.g. Partybox order" className={`${small} w-56`} />
                <select name="kind" required defaultValue="" className={`${small} w-auto`}>
                  <option value="" disabled>Counts as…</option>
                  <option value="purchase">an order</option><option value="lead">a lead</option><option value="message">a chat</option>
                  <option value="checkout">a checkout started</option><option value="booking">a booking</option><option value="other">something else</option>
                </select>
                <Button type="submit" variant="secondary">Save</Button>
              </form>
            </li>
          ))}
          {conversionNames.map((n) => (
            <li key={`${n.account}-${n.indicator}`} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <span className="text-white">{n.label} <span className="text-muted">· {n.account}</span></span><Pill tone="brand">{KIND_LABEL[n.kind as keyof typeof KIND_LABEL]}</Pill>
            </li>
          ))}
          {unnamed.size === 0 && conversionNames.length === 0 && <li className="py-3 text-sm text-muted">None yet.</li>}
        </ul>
      </Card>

      <h2 className="text-lg font-semibold text-white">Every campaign</h2>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[1000px] text-left text-sm">
          <thead className="text-xs uppercase text-muted">
            <tr><th className="py-2 pr-3 font-medium">Campaign</th><th className="py-2 pr-3 font-medium">Type</th><th className="py-2 pr-3 text-right font-medium">Days</th><th className="py-2 pr-3 text-right font-medium">Spent</th><th className="py-2 pr-3 text-right font-medium">Results</th><th className="py-2 pr-3 text-right font-medium">Cost each</th><th className="py-2 pr-3 text-right font-medium">Clicks → result</th><th className="py-2 pr-3 text-right font-medium">Hook</th><th className="py-2 text-right font-medium">Later vs earlier cost</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {summaries.map((c) => (
              <tr key={`${c.account}-${c.campaign}`}>
                <td className="py-2 pr-3"><div className="text-white">{c.campaign}</div><div className="text-xs text-muted">{c.account}{c.clientCode ? ` · ${c.clientCode}` : ''} · {c.first} to {c.last}</div></td>
                <td className="py-2 pr-3 text-muted">{typeLabel(c.businessType)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{c.activeDays}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{naira(Math.round(c.spendNgn))}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{c.results ? `${c.results} ${KIND_LABEL[c.kind]}` : <span className="text-bad">none</span>}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{c.costPerResultNgn === null ? '—' : naira(Math.round(c.costPerResultNgn))}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{pct(c.clickToResultPercent)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{pct(c.hookRatePercent, 0)}</td>
                <td className={`py-2 text-right tabular-nums ${c.fatigue && c.fatigue > 1.2 ? 'text-warn' : ''}`}>{c.fatigue === null ? '—' : `${c.fatigue > 1 ? '+' : ''}${Math.round((c.fatigue - 1) * 100)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted">Hook: 3-second video plays per impression (blank for picture ads). Later vs earlier cost: cost per result in the second half of a campaign&apos;s days against the first half — a winning ad wearing out shows up here.</p>
      </Card>

      <h2 className="text-lg font-semibold text-white">Imports</h2>
      <Card>
        <ul className="divide-y divide-line text-sm">
          {imports.map((i) => (
            <li key={i.id} className="py-2">
              <span className="text-white">{i.file_name}</span> <span className="text-muted">· {i.account} · {i.level} level · {i.rows_saved} rows · {i.period_start} to {i.period_end} · {i.source}</span>
              {(i.missing_columns as { name: string }[]).length > 0 && <div className="text-xs text-warn">Missing: {(i.missing_columns as { name: string }[]).map((c) => c.name).join(', ')}</div>}
            </li>
          ))}
          {imports.length === 0 && <li className="py-2 text-muted">None yet.</li>}
        </ul>
      </Card>
      <p className="text-xs text-muted"><Link href="/admin" className="underline">Back to the back office</Link></p>
    </Page>
  );
}
