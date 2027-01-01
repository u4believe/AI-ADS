/** Spend and results per day, as two small charts with one time axis: they are different units, so they never share a scale. */
export function SpendChart({ days, currency }: { days: { day: string; spend: number; results: number }[]; currency: string | null }) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const end = new Date(`${days.at(-1)?.day ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime();
  const last = Array.from({ length: 14 }, (_, i) => new Date(end - (13 - i) * 86_400_000).toISOString().slice(0, 10)).map((day) => byDay.get(day) ?? { day, spend: 0, results: 0 });
  const label = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const unit = currency === 'NGN' || !currency ? '₦' : `${currency} `;
  const rows = [
    { key: 'spend' as const, title: 'Spent per day', fill: 'bg-ink', show: (v: number) => `${unit}${Math.round(v).toLocaleString('en-NG')}` },
    { key: 'results' as const, title: 'Results per day', fill: 'bg-brand', show: (v: number) => Math.round(v).toLocaleString('en-NG') },
  ];
  return (
    <div className="space-y-5">
      {rows.map((r) => {
        const max = Math.max(...last.map((d) => d[r.key]));
        return (
          <figure key={r.key}>
            <figcaption className="mb-2 flex items-baseline justify-between text-xs"><span className="font-bold text-ink">{r.title}</span><span className="text-muted">highest {r.show(max)}</span></figcaption>
            <div className="flex h-20 items-end gap-1 border-b border-line-strong" role="img" aria-label={`${r.title}, ${label(last[0].day)} to ${label(last[13].day)}: ${last.map((d) => `${label(d.day)} ${r.show(d[r.key])}`).join(', ')}`}>
              {last.map((d) => (
                <div key={d.day} title={`${label(d.day)}: ${r.show(d[r.key])}`} className="flex h-full flex-1 items-end">
                  <div className={`mx-auto w-full max-w-6 rounded-t ${r.fill}`} style={{ height: max > 0 ? `${(d[r.key] / max) * 100}%` : 0, minHeight: d[r.key] > 0 ? 2 : 0 }} />
                </div>
              ))}
            </div>
          </figure>
        );
      })}
      <div className="!mt-1.5 flex justify-between text-[11px] text-muted"><span>{label(last[0].day)}</span><span>{label(last[13].day)}</span></div>
    </div>
  );
}
