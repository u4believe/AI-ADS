/** Small shared building blocks for the screens, in the Craft look. Server components unless noted. */
import Link from 'next/link';
import { APP_NAME } from '../brand.ts';

/** The handwritten "Craft" wordmark from the design. */
export function Wordmark({ className = 'h-[26px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 118 42" fill="none" aria-hidden className={`w-auto ${className}`}>
      <path d="M27 12C17 7 8 15 10 26C12 35 23 36 30 28C33 24 35 18 39 17C42 16 43 20 40 27C39 29 43 29 47 23C50 18 56 16 58 21C59 25 54 31 49 29C46 28 49 19 55 18C60 17 61 25 65 26C69 27 76 19 80 12C82 8 79 4 75 9C71 15 69 30 70 36C71 39 75 36 77 30C79 23 86 12 91 9C87 18 85 27 89 29C93 31 100 26 106 20" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M77 20H98" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** The wordmark spells "Craft"; any other product name is shown as text. */
export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} aria-label={APP_NAME} className="inline-flex shrink-0 items-center text-ink">
      {APP_NAME === 'Craft' ? <Wordmark /> : <span className="serif text-2xl">{APP_NAME}</span>}
    </Link>
  );
}

export function Eyebrow({ children, className = 'text-muted' }: { children: React.ReactNode; className?: string }) {
  return <div className={`text-[11px] font-bold tracking-[0.08em] uppercase ${className}`}>{children}</div>;
}

export function Page({ title, lead, children, width = 'max-w-3xl', kicker, action }: { title: string; lead?: React.ReactNode; children: React.ReactNode; width?: string; kicker?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <main className={`mx-auto w-full ${width} px-4 pt-6 pb-12 sm:px-8 sm:pt-9`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {kicker && <Eyebrow className="mb-1 text-muted">{kicker}</Eyebrow>}
          <h1 className="text-[28px] leading-[1.12] text-ink sm:text-[36px]">{title}</h1>
        </div>
        {action}
      </div>
      {lead && <p className="mt-2.5 max-w-2xl leading-relaxed text-body">{lead}</p>}
      <div className="mt-6 space-y-5">{children}</div>
    </main>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`min-w-0 rounded-[18px] border border-line bg-card p-[18px] ${className}`}>{children}</section>;
}

/** The butter card: the one thing waiting for the owner. */
export function Featured({ children }: { children: React.ReactNode }) {
  return <section className="rounded-[18px] bg-butter p-5 text-butter-ink">{children}</section>;
}

/** Offer, Angles, Hooks, Ads: where a campaign is. `step` is 0 to 3, or 4 when everything is done. */
export const CAMPAIGN_STEPS = ['Offer', 'Angles', 'Hooks', 'Ads'];
export const stepOf = (stage: string) => ({ offers: 0, offer_approval: 0, angles: 1, angle_approval: 1, hooks: 2, critic: 2, selection: 2, copy_and_briefs: 3, tracking_plan: 3, complete: 4 }[stage] ?? 0);
export function Stepper({ step }: { step: number }) {
  return (
    <ol aria-label="Campaign steps" className="grid grid-cols-4 gap-1 rounded-xl border border-line bg-paper p-1">
      {CAMPAIGN_STEPS.map((l, i) => (
        <li key={l} aria-current={i === step ? 'step' : undefined}
          className={`truncate rounded-lg px-1 py-[7px] text-center text-xs font-semibold ${i === step ? 'bg-ink text-on-ink' : i < step ? 'text-ink' : 'text-muted'}`}>{i < step ? '✓' : `${i + 1}.`} {l}</li>
      ))}
    </ol>
  );
}

/** One sale, split into what it costs, the most to spend on an ad, and what is left. */
export function MarginBar({ price, cost, ad }: { price: number; cost: number; ad: number }) {
  const pct = (n: number) => `${Math.max(0, Math.min(100, (n / Math.max(1, price)) * 100))}%`;
  const loss = cost >= price;
  return (
    <div>
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-paper" aria-hidden>
        <div className="bg-cost" style={{ width: loss ? '100%' : pct(cost) }} />
        {!loss && <div className="bg-brand" style={{ width: pct(ad) }} />}
        {!loss && <div className="flex-1 bg-good" />}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {[['bg-cost', 'Your cost'], ...(loss ? [] : [['bg-brand', 'Ads, if you hit your aim'], ['bg-good', 'Left as profit']])].map(([c, l]) => <span key={l} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${c}`} />{l}</span>)}
      </div>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: React.ReactNode }) {
  const tones = {
    info: 'border-line bg-paper text-body',
    good: 'border-transparent bg-good-soft text-good',
    warn: 'border-transparent bg-warn-soft text-warn',
    bad: 'border-transparent bg-bad-soft text-bad',
  };
  return <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${tones[tone]}`}>{children}</div>;
}

const buttonBase = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-[18px] py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-page disabled:cursor-not-allowed disabled:opacity-40';
export const buttonClass = {
  primary: `${buttonBase} bg-ink text-on-ink hover:opacity-90`,
  accent: `${buttonBase} bg-ink text-on-ink hover:opacity-90`,
  secondary: `${buttonBase} border border-line bg-card text-ink hover:border-ink`,
  danger: `${buttonBase} bg-[#b83a2d] text-[#fff] hover:opacity-90`,
};

export function Button({ children, variant = 'primary', className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof buttonClass }) {
  return <button className={`${buttonClass[variant]} ${className}`} {...rest}>{children}</button>;
}

export function ButtonLink({ href, children, variant = 'primary', className = '' }: { href: string; children: React.ReactNode; variant?: keyof typeof buttonClass; className?: string }) {
  return <Link href={href} className={`${buttonClass[variant]} ${className}`}>{children}</Link>;
}

export const inputClass = 'w-full rounded-[10px] border border-line-strong bg-paper px-3 py-2.5 text-base text-ink placeholder:text-faint focus:border-ink focus:bg-card focus:outline-none';

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[13px] font-semibold text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-sm text-muted">{hint}</span>}
      <span className="mt-2 block">{children}</span>
    </label>
  );
}

export function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-[18px] border border-line bg-card p-3.5">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-[19px] font-bold tabular-nums ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : 'text-ink'}`}>{value}</div>
    </div>
  );
}

export function Pill({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'brand' | 'warn' | 'good' | 'bad' }) {
  const tones = { neutral: 'bg-paper text-muted border-line', brand: 'bg-good-soft text-good border-transparent', warn: 'bg-butter text-butter-ink border-transparent', good: 'bg-good-soft text-good border-transparent', bad: 'bg-bad-soft text-bad border-transparent' };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${tones[tone]}`}>{children}</span>;
}

export function ErrorFromQuery({ error }: { error?: string }) {
  return error ? <Notice tone="bad">{error}</Notice> : null;
}
