import Link from 'next/link';
import { usageReport } from '../../../../core/activity.ts';
import { Card, Page } from '../../../../web/components/ui.tsx';
import { db, requireAdmin } from '../../../../web/server.ts';

const LABEL: Record<string, string> = { web: 'Web app', android: 'Android app', ios: 'iPhone app', unknown: 'Other clients' };
const n = (v: number | null, unit = '') => (v === null ? '—' : `${v.toLocaleString('en-NG')}${unit}`);

/** How owners use Craft: the web app and the mobile app each on their own, then the businesses that come back most. For you only. */
export default async function UsagePage() {
  await requireAdmin();
  const r = await usageReport(await db());
  return (
    <Page title="Usage" width="max-w-6xl"
      lead="The web app and the mobile app measured apart: active owners, what they open most, speed and errors. Counted from Craft's own records (no IP addresses or devices); daily detail is kept 13 months. Updated every minute.">
      <p className="text-sm"><Link className="underline" href="/admin">← Back office</Link> · <Link className="underline" href="/admin/sli">Service levels</Link></p>
      {!r.clients.length && <Card><p className="text-sm text-muted">No usage recorded yet.</p></Card>}
      {r.clients.map((c) => (
        <Card key={c.client}>
          <h2 className="mb-3 text-lg font-semibold">{LABEL[c.client] ?? c.client}</h2>
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <div><div className="text-xs uppercase text-muted">Active today / 7 days / 30 days</div><div className="text-xl font-semibold tabular-nums">{c.dau} / {c.wau} / {c.mau}</div></div>
            <div><div className="text-xs uppercase text-muted">Came back this week</div><div className="text-xl font-semibold tabular-nums">{n(c.returning_pct, '%')}</div><div className="text-xs text-muted">of last week's active owners</div></div>
            <div><div className="text-xs uppercase text-muted">Views and calls, 7 days</div><div className="text-xl font-semibold tabular-nums">{n(c.views_7d)}</div></div>
            <div><div className="text-xs uppercase text-muted">Errors · slow · average</div><div className="text-xl font-semibold tabular-nums">{n(c.error_pct, '%')} · {n(c.slow_pct, '%')} · {n(c.avg_ms, ' ms')}</div></div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="mb-1 text-sm font-semibold">{c.client === 'web' ? 'Pages opened most' : 'Screens opened most'} (7 days)</h3>
              <table className="w-full text-sm"><tbody>
                {c.top_screens.map((s) => <tr key={s.screen} className="border-t border-line"><td className="py-1 pr-2">{s.screen}</td><td className="tabular-nums">{n(s.views)}</td><td className="tabular-nums text-muted">{n(s.avg_ms, ' ms')}</td></tr>)}
                {!c.top_screens.length && <tr><td className="py-1 text-muted">None yet.</td></tr>}
              </tbody></table>
            </div>
            {c.top_endpoints.length > 0 && <div>
              <h3 className="mb-1 text-sm font-semibold">Busiest API calls (7 days)</h3>
              <table className="w-full text-sm"><tbody>
                {c.top_endpoints.map((s) => <tr key={s.screen} className="border-t border-line"><td className="py-1 pr-2">{s.screen}</td><td className="tabular-nums">{n(s.views)}</td><td className="tabular-nums text-muted">{n(s.avg_ms, ' ms')}</td><td className="tabular-nums text-muted">{n(s.error_pct, '% errors')}</td></tr>)}
              </tbody></table>
            </div>}
          </div>
          {c.versions.length > 0 && <p className="mt-3 text-xs text-muted">App versions in use this week: {c.versions.map((v) => `${v.version} (${v.users})`).join(' · ')}</p>}
        </Card>
      ))}
      <Card>
        <h2 className="mb-3 text-lg font-semibold">Businesses that use Craft most (30 days)</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted"><th className="py-1">Business</th><th>Uses</th><th>Days active</th><th>Views and calls</th><th>Last seen</th></tr></thead>
          <tbody>
            {r.businesses.map((b) => (
              <tr key={b.business_id} className="border-t border-line"><td className="py-1">{b.name ?? b.business_id}</td><td>{b.clients}</td><td className="tabular-nums">{b.active_days}</td><td className="tabular-nums">{n(b.views)}</td><td>{b.last_day}</td></tr>
            ))}
            {!r.businesses.length && <tr><td className="py-1 text-muted">None yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </Page>
  );
}
