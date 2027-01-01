import { connections } from '../../../core/services.ts';
import type { ConnPlatform } from '../../../services/connections/api.ts';
import { syncConnectionAction } from '../../../web/actions.ts';
import { SpendChart } from '../../../web/components/chart.tsx';
import { Button, ButtonLink, Card, ErrorFromQuery, Notice, Page, Stat } from '../../../web/components/ui.tsx';
import { requireOwner } from '../../../web/server.ts';

const SHORT: Record<ConnPlatform, string> = { meta: 'Facebook and Instagram', tiktok: 'TikTok', google_ads: 'Google Ads' };
const money = (micro: number, currency: string | null) => `${currency === 'NGN' || !currency ? '₦' : `${currency} `}${Math.round(micro / 1e6).toLocaleString('en-NG')}`;
const n = (x: number) => Math.round(x).toLocaleString('en-NG');

/** Each connected account's last 30 days. Accounts are kept apart: they may use different currencies and count different results. */
export default async function Results({ searchParams }: { searchParams: Promise<{ error?: string; synced?: string }> }) {
  const s = await requireOwner();
  const { error, synced } = await searchParams;
  const [conns, ads, days] = await Promise.all([connections().list(s.clientId), connections().results(s.clientId), connections().daily(s.clientId)]);
  const live = conns.filter((c) => c.account_id);
  return (
    <Page title="Results" width="max-w-5xl" lead="Your ads over the last 30 days, updated daily." action={live.length ? <ButtonLink href="/connections" variant="secondary">Connected accounts</ButtonLink> : undefined}>
      <ErrorFromQuery error={error} />
      {synced && <Notice tone="good">Results updated.</Notice>}
      {!live.length && (
        <Card>
          <h2 className="serif text-[22px]">Connect an ad account to see results</h2>
          <p className="mt-1 max-w-xl text-sm text-muted">Craft then shows what each ad spent and brought in. It never changes the ads you already have.</p>
          <ButtonLink href="/connections" className="mt-4">Connect an account</ButtonLink>
        </Card>
      )}
      {live.map((c) => {
        const mine = ads.filter((a) => a.platform === c.platform);
        const sum = (k: 'spend_micro' | 'impressions' | 'clicks' | 'results') => mine.reduce((t, a) => t + a[k], 0);
        const per = (spend: number, results: number) => (results >= 1 ? money(spend / results, c.currency) : '—');
        return (
          <section key={c.platform} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="serif text-[22px]">{SHORT[c.platform]}</h2>
                <p className="text-xs text-muted">{c.account_name}{c.last_synced_at ? ` · updated ${new Date(c.last_synced_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })}` : ''}</p>
              </div>
              {c.status === 'connected'
                ? <form action={syncConnectionAction}><input type="hidden" name="platform" value={c.platform} /><input type="hidden" name="return" value="results" /><Button type="submit" variant="secondary">Update now</Button></form>
                : <ButtonLink href="/connections" variant="secondary">Connect again</ButtonLink>}
            </div>
            {mine.length ? (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Stat label="Spent" value={money(sum('spend_micro'), c.currency)} />
                  <Stat label="Views" value={n(sum('impressions'))} />
                  <Stat label="Clicks" value={n(sum('clicks'))} />
                  <Stat label="Cost per result" value={per(sum('spend_micro'), sum('results'))} />
                </div>
                <Card><SpendChart currency={c.currency} days={days.filter((d) => d.platform === c.platform).map((d) => ({ day: d.day, spend: d.spend_micro / 1e6, results: d.results }))} /></Card>
                <ul className="space-y-3 md:hidden">
                  {mine.map((a) => (
                    <li key={a.ad_id} className="rounded-[18px] border border-line bg-card p-3.5">
                      <div className="font-semibold break-words">{a.ad_name ?? `Ad ${a.ad_id}`}</div>
                      <dl className="mt-2.5 grid grid-cols-3 gap-2 border-t border-line pt-2.5 text-sm">
                        {[['Spent', money(a.spend_micro, c.currency)], ['Results', n(a.results)], ['Per result', per(a.spend_micro, a.results)]].map(([k, v]) => <div key={k}><dt className="text-[11px] text-muted">{k}</dt><dd className="font-bold tabular-nums">{v}</dd></div>)}
                      </dl>
                    </li>
                  ))}
                </ul>
                <div className="hidden overflow-x-auto rounded-[18px] border border-line bg-card px-[18px] py-2 md:block">
                  <table className="w-full text-left text-[13px]">
                    <thead className="text-[11px] tracking-wider text-muted uppercase"><tr>{['Ad', 'Spent', 'Views', 'Clicks', 'Results', 'Cost per result'].map((h, i) => <th key={h} className={`py-2.5 pr-3 font-semibold last:pr-0 ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-line border-t border-line">
                      {mine.map((a) => (
                        <tr key={a.ad_id}><td className="py-3 pr-3 font-semibold">{a.ad_name ?? `Ad ${a.ad_id}`}</td>
                          {[money(a.spend_micro, c.currency), n(a.impressions), n(a.clicks), n(a.results), per(a.spend_micro, a.results)].map((v, i) => <td key={i} className="py-3 pr-3 text-right tabular-nums last:pr-0">{v}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : <Card><p className="text-sm text-muted">No results in the last 30 days yet. They appear here the day after an ad starts spending.</p></Card>}
          </section>
        );
      })}
      {live.length > 0 && <p className="text-xs text-muted">A result is whatever the ad was set up to get: a chat, a lead or a purchase. An order is not always a delivered sale, so check it against what you were paid.</p>}
    </Page>
  );
}
