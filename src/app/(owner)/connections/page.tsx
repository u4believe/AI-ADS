import Link from 'next/link';
import { CONN_LABEL, CONN_PLATFORMS, connectionSetup, type ConnPlatform } from '../../../core/connections.ts';
import { chooseConnectionAccountAction, disconnectAction, syncConnectionAction } from '../../../web/actions.ts';
import { Button, Card, ErrorFromQuery, inputClass, Notice, Page, Pill } from '../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../web/server.ts';

const ABOUT: Record<ConnPlatform, string> = {
  meta: 'Connect the Meta ad account your Facebook and Instagram ads run from. You sign in on Facebook; Craft can only read your ads and their results, and checks your ad account is ready.',
  tiktok: 'Connect your TikTok Ads Manager account. You sign in on TikTok; Craft can only read your ads and their results.',
  google_ads: 'Connect the Google Ads account your YouTube ads run from. You sign in on Google; Craft can only read your ads and their results.',
};
const money = (micro: number, currency: string | null) => `${currency === 'NGN' || !currency ? '₦' : `${currency} `}${Math.round(micro / 1e6).toLocaleString('en-NG')}`;

/** The owner's own TikTok and Google Ads accounts: connect, choose the account, see each ad's results. */
export default async function Connections({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; synced?: string; disconnected?: string; return?: string }> }) {
  const s = await requireOwner();
  const { error, connected, synced, disconnected, return: returnTo } = await searchParams;
  const d = await db();
  const conns = await d.all<{ platform: ConnPlatform; status: string; accounts: { id: string; name: string; currency: string | null; active?: boolean; has_payment?: boolean }[]; account_id: string | null; account_name: string | null; currency: string | null; last_synced_at: string | null; last_error: string | null; ends: string | null; ends_soon: boolean }>(
    `SELECT platform, status, accounts, account_id, account_name, currency, to_char(last_synced_at, 'DD Mon, HH24:MI') AS last_synced_at, last_error,
            to_char(access_ends_at, 'DD Mon YYYY') AS ends, COALESCE(access_ends_at < now() + interval '10 days', false) AS ends_soon
       FROM ad_connections WHERE client_id = ?`, [s.clientId]);
  const results = await d.all<{ platform: ConnPlatform; ad_id: string; ad_name: string | null; spend_micro: number; impressions: number; clicks: number; results: number }>(
    `SELECT r.platform, r.ad_id, MAX(r.ad_name) AS ad_name, SUM(r.spend_micro)::bigint AS spend_micro, SUM(r.impressions)::bigint AS impressions, SUM(r.clicks)::bigint AS clicks, SUM(r.results)::float AS results
       FROM connected_ad_results r JOIN ad_connections c ON c.client_id = r.client_id AND c.platform = r.platform AND c.account_id = r.account_id
      WHERE r.client_id = ? AND r.day > current_date - 30 GROUP BY r.platform, r.ad_id ORDER BY SUM(r.spend_micro) DESC`, [s.clientId]);

  return (
    <Page title="Connected accounts" width="max-w-4xl"
      lead="Connect your Meta, TikTok and Google Ads accounts so Craft can show each ad's results here, updated daily. Read-only: Craft can never change your ads or spend your money. Your results stay yours — other businesses never see them.">
      <ErrorFromQuery error={error} />
      {connected && <Notice tone="good">{CONN_LABEL[connected as ConnPlatform] ?? 'Account'} connected.{returnTo === 'interview' ? ' Pick the ad account below, then you will go back to your interview.' : ''}</Notice>}
      {synced && <Notice tone="good">Results updated.</Notice>}
      {disconnected && <Notice tone="good">Disconnected. Craft no longer has access to that account.</Notice>}

      {CONN_PLATFORMS.map((p) => {
        const c = conns.find((x) => x.platform === p);
        const setup = connectionSetup(p);
        const mine = results.filter((r) => r.platform === p);
        return (
          <Card key={p}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-lg font-semibold">{CONN_LABEL[p]}
                  {c && <Pill tone={c.status === 'connected' ? 'brand' : 'warn'}>{c.status === 'connected' ? 'connected' : 'connect again'}</Pill>}</h2>
                <p className="mt-1 text-sm text-muted">{c?.account_name ? `Account: ${c.account_name}${c.last_synced_at ? ` · results updated ${c.last_synced_at}` : ''}` : ABOUT[p]}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(!c || c.status !== 'connected' || c.ends_soon) && (setup.ready
                  ? <a href={`/api/connections/${p}/start`} className="inline-flex items-center rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-zinc-200">{c ? 'Connect again' : `Connect ${p === 'meta' ? 'Facebook' : CONN_LABEL[p].split(' ')[0]}`}</a>
                  : <span className="text-sm text-muted">Coming soon</span>)}
                {c?.status === 'connected' && c.account_id && <form action={syncConnectionAction}><input type="hidden" name="platform" value={p} /><Button type="submit" variant="secondary">Update results</Button></form>}
                {c && <form action={disconnectAction}><input type="hidden" name="platform" value={p} /><Button type="submit" variant="secondary">Disconnect</Button></form>}
              </div>
            </div>
            {c?.status === 'connected' && c.ends_soon && <div className="mt-3"><Notice tone="warn">Meta's access ends on {c.ends} (it lasts about 60 days). Press “Connect again” before then to keep results coming.</Notice></div>}
            {p === 'meta' && c?.account_id && (() => {
              const a = c.accounts.find((x) => x.id === c.account_id);
              return a && (a.active === false || a.has_payment === false)
                ? <div className="mt-3"><Notice tone="warn">{a.active === false ? 'Meta says this ad account is not active. ' : ''}{a.has_payment === false ? 'No payment method is set on this ad account yet: ads will not run until you add one in Meta.' : ''}</Notice></div>
                : null;
            })()}
            {c?.last_error && <div className="mt-3"><Notice tone="warn">{c.status === 'needs_reconnect' ? 'Access has ended or was removed. Press “Connect again”.' : `Last update failed: ${c.last_error}`}</Notice></div>}

            {c?.status === 'connected' && !c.account_id && (
              c.accounts.length ? (
                <form action={chooseConnectionAccountAction} className="mt-4 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="platform" value={p} />
                  {returnTo === 'interview' && <input type="hidden" name="return" value="interview" />}
                  <label className="min-w-[260px] flex-1 text-sm"><span className="text-muted">Which ad account should Craft read?</span>
                    <select name="account_id" className={`${inputClass} mt-1`}>{c.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.currency ? ` (${a.currency})` : ''}{a.active === false ? ' — not active' : ''}</option>)}</select>
                  </label>
                  <Button type="submit">Use this account</Button>
                </form>
              ) : <div className="mt-3"><Notice tone="warn">No ad account was shared with Craft during sign-in. Press “Disconnect”, then connect again and tick your ad account.</Notice></div>
            )}

            {c?.account_id && (
              mine.length ? (
                <div className="mt-4 overflow-x-auto">
                  <p className="text-xs uppercase tracking-wider text-faint">Last 30 days, per ad</p>
                  <table className="mt-2 w-full min-w-[560px] text-left text-sm">
                    <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Ad</th><th className="py-2 pr-3 text-right font-medium">Spent</th><th className="py-2 pr-3 text-right font-medium">Views</th><th className="py-2 pr-3 text-right font-medium">Clicks</th><th className="py-2 pr-3 text-right font-medium">Results</th><th className="py-2 text-right font-medium">Per result</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {mine.map((r) => (
                        <tr key={r.ad_id}><td className="py-2 pr-3 text-white">{r.ad_name ?? `Ad ${r.ad_id}`}</td><td className="py-2 pr-3 text-right tabular-nums">{money(r.spend_micro, c.currency)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{Number(r.impressions).toLocaleString('en-NG')}</td><td className="py-2 pr-3 text-right tabular-nums">{Number(r.clicks).toLocaleString('en-NG')}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{Math.round(r.results).toLocaleString('en-NG')}</td><td className="py-2 text-right tabular-nums">{r.results >= 1 ? money(r.spend_micro / r.results, c.currency) : '—'}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="mt-4 text-sm text-muted">No results in the last 30 days yet. They appear here the day after an ad starts spending.</p>
            )}
          </Card>
        );
      })}
    </Page>
  );
}
