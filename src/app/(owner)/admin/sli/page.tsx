import Link from 'next/link';
import { allSlis } from '../../../../core/sli.ts';
import { Card, Page, Pill } from '../../../../web/components/ui.tsx';
import { db, requireAdmin } from '../../../../web/server.ts';
import type { Sli } from '../../../../platform/slo.ts';

const unit = (s: Sli, v: number | null) => (v === null ? '—' : `${v}${s.unit === '%' ? '%' : s.unit === 's' ? ' s' : ''}`);

/** Service level indicators against their objectives, for every service. For you only. */
export default async function SliPage() {
  await requireAdmin();
  const slis = await allSlis(await db());
  const missed = slis.filter((s) => s.ok === false).length;
  const services = [...new Set(slis.map((s) => s.service))];
  return (
    <Page title="Service levels" width="max-w-6xl"
      lead={`Measured from Craft's own records. ${missed ? `${missed} objective${missed === 1 ? '' : 's'} missed: the admins are emailed once an hour while it lasts.` : 'Every objective with enough data is met.'} A dash means too little data to judge yet (fewer than 20 events).`}>
      <p className="text-sm"><Link className="underline" href="/admin">← Back office</Link></p>
      {services.map((svc) => (
        <Card key={svc}>
          <h2 className="mb-3 text-lg font-semibold capitalize">{svc}</h2>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-muted"><th className="py-1">Indicator</th><th>Now</th><th>Objective</th><th>Window</th><th>Events</th><th>Status</th></tr></thead>
            <tbody>
              {slis.filter((s) => s.service === svc).map((s) => (
                <tr key={s.key} className="border-t border-line align-top">
                  <td className="py-2 pr-3">{s.name}<div className="text-xs text-muted">If it slips: {s.why}</div></td>
                  <td className="py-2 tabular-nums">{unit(s, s.value)}</td>
                  <td className="py-2 tabular-nums">{s.kind === 'min' ? '≥' : '≤'} {unit(s, s.target)}</td>
                  <td className="py-2">{s.window}</td>
                  <td className="py-2 tabular-nums">{s.sample ?? '—'}</td>
                  <td className="py-2">{s.ok === null ? <Pill>not enough data</Pill> : s.ok ? <Pill tone="good">met</Pill> : <Pill tone="bad">missed</Pill>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </Card>
      ))}
    </Page>
  );
}
