/** Shared pieces of the Websites section: the step bar, and small formatters for ranges and lists. */
import Link from 'next/link';
import { LinkWait } from './button.tsx';

export const STEPS = [
  { href: '/websites', label: 'Check sites' },
  { href: '/websites/plan', label: 'Media plan' },
  { href: '/websites/creative', label: 'Creative brief' },
  { href: '/websites/tracking', label: 'Tracking' },
  { href: '/websites/google', label: 'Run on Google Ads' },
  { href: '/websites/bookings', label: 'Book a site' },
  { href: '/websites/audit', label: 'Weekly check' },
] as const;

/** The path through buying on a website, in order; the current step is highlighted. */
export function Steps({ current }: { current: (typeof STEPS)[number]['href'] }) {
  return (
    <nav aria-label="Steps" className="-mt-2 flex flex-wrap gap-2 text-sm">
      {STEPS.map((s, i) => (
        <Link key={s.href} href={s.href} aria-current={s.href === current ? 'step' : undefined}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 transition hover:border-ink ${s.href === current ? 'border-brand bg-brand/15 text-ink' : 'border-line text-muted hover:text-ink'}`}>
          <span className="mr-1.5 tabular-nums text-faint">{i + 1}</span>{s.label}<LinkWait />
        </Link>
      ))}
    </nav>
  );
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-NG');
export const range = (r: { low: number; high: number } | null | undefined, unit = '') => (r ? `${unit}${n0(r.low)} – ${unit}${n0(r.high)}` : '—');
export const pct = (n: number | null | undefined, digits = 2) => (typeof n === 'number' ? `${(n * 100).toFixed(digits)}%` : '—');

export function Bullets({ items, className = 'text-body' }: { items: string[]; className?: string }) {
  return items.length ? <ul className={`mt-2 list-disc space-y-1 pl-5 text-sm ${className}`}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="mt-2 text-sm text-muted">None.</p>;
}

export const BOOKING_STATUS: Record<string, [string, 'good' | 'warn' | 'bad' | 'info']> = {
  blocked: ['Blocked by a safety rule', 'bad'], awaiting_funding: ['Waiting for your payment', 'warn'], held: ['Money held by Craft', 'info'],
  partially_released: ['Partly paid to the website', 'info'], released: ['Paid in full', 'good'], refunded: ['Refunded', 'warn'], cancelled: ['Cancelled', 'warn'],
};
const MILESTONE_STATUS: Record<string, string> = { pending: 'waiting', released: 'paid to the website', forfeited: 'refunded to you' };
const ngn = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

/** One direct booking: guardrails, the three stages with what each needs, the money, and every event. */
export function BookingView({ b }: { b: any }) {
  const [label, tone] = BOOKING_STATUS[b.status] ?? [b.status, 'info'];
  const g = b.guardrails ?? { blocks: [], warnings: [] };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="font-mono text-xs uppercase tracking-wider text-faint">{b.id} · {b.route_label}</div>
          <h2 className={`mt-1 font-display text-xl font-bold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-ink'}`}>{b.domain}: {label}</h2>
          <p className="mt-1 text-sm text-muted">{ngn(b.amount_ngn)} for {b.term_days} days from {b.flight_start}{b.committed_impressions ? `, ${Number(b.committed_impressions).toLocaleString('en-NG')} impressions promised` : ''}{b.first_with_publisher ? ' · first booking with this website' : ''}.</p>
          {b.description && <p className="mt-1 text-sm text-body">{b.description}</p>}
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          {([['Held', b.balance_ngn.held], ['Paid out', b.balance_ngn.released], ['Refunded', b.balance_ngn.refunded]] as const).map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line px-3 py-2"><div className="text-xs text-muted">{k}</div><div className="font-semibold tabular-nums text-ink">{ngn(v)}</div></div>
          ))}
        </div>
      </div>
      {g.blocks?.length > 0 && <div className="rounded-xl border border-bad/30 bg-bad-soft p-3 text-sm text-bad"><b>Why it’s blocked:</b><Bullets items={g.blocks} className="text-bad" /></div>}
      {g.warnings?.length > 0 && <div className="rounded-xl border border-warn/30 p-3 text-sm text-warn"><b>Still to do before money can be released:</b><Bullets items={g.warnings} className="text-warn" /></div>}
      <ol className="divide-y divide-line rounded-xl border border-line">
        {b.milestones.map((m: any, i: number) => (
          <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
            <div className="min-w-0 max-w-2xl"><span className="text-faint">{i + 1}.</span> <span className="text-ink">{m.label}</span> <span className="text-muted">· {m.share_pct}% · {ngn(m.amount_ngn)}</span>
              <div className="text-xs text-muted">{m.condition}</div>
              {m.evidence?.note && <div className="mt-1 text-xs text-body">Evidence: {m.evidence.note}</div>}</div>
            <span className={`shrink-0 text-xs ${m.status === 'released' ? 'text-good' : m.status === 'forfeited' ? 'text-warn' : 'text-muted'}`}>{MILESTONE_STATUS[m.status] ?? m.status}</span>
          </li>
        ))}
      </ol>
      <details className="text-sm"><summary className="cursor-pointer text-muted">History ({b.events.length})</summary>
        <ul className="mt-2 space-y-1">{b.events.map((e: any, i: number) => <li key={i} className="text-body"><span className="text-faint">{new Date(e.at).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' })}</span> · {e.actor}: {e.detail}</li>)}</ul>
      </details>
    </div>
  );
}
