/** Small shared building blocks for the screens, in the Craft look. Server components unless noted. */
import Link from 'next/link';
import { APP_NAME } from '../brand.ts';

/** The four-point star mark from the design. */
export function Mark({ size = 15, className = 'fill-ink' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <path d="M12 2L14.2 9.8L22 12L14.2 14.2L12 22L9.8 14.2L2 12L9.8 9.8L12 2Z" />
    </svg>
  );
}

export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2.5">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/5"><Mark /></span>
      <span className="font-display text-[17px] font-extrabold tracking-tight text-white">{APP_NAME}</span>
    </Link>
  );
}

export function Eyebrow({ children, className = 'text-brand-light' }: { children: React.ReactNode; className?: string }) {
  return <div className={`font-mono text-xs font-semibold tracking-[0.12em] uppercase ${className}`}>{children}</div>;
}

export function Page({ title, lead, children, width = 'max-w-3xl' }: { title: string; lead?: React.ReactNode; children: React.ReactNode; width?: string }) {
  return (
    <main className={`mx-auto w-full ${width} px-4 py-10 sm:py-14`}>
      <h1 className="text-3xl font-bold text-white sm:text-4xl">{title}</h1>
      {lead && <p className="mt-3 max-w-2xl leading-relaxed text-muted">{lead}</p>}
      <div className="mt-8 space-y-6">{children}</div>
    </main>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-3xl border border-line bg-card p-6 ${className}`}>{children}</section>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: React.ReactNode }) {
  const tones = {
    info: 'border-line bg-card text-ink',
    good: 'border-good/30 bg-good-soft text-good',
    warn: 'border-warn/30 bg-warn-soft text-warn',
    bad: 'border-bad/30 bg-bad-soft text-bad',
  };
  return <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-2xl border px-4 py-3 text-sm leading-relaxed ${tones[tone]}`}>{children}</div>;
}

const buttonBase = 'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 disabled:opacity-50';
export const buttonClass = {
  primary: `${buttonBase} bg-white text-zinc-950 hover:bg-zinc-200`,
  accent: `${buttonBase} bg-gradient-brand text-white hover:opacity-90`,
  secondary: `${buttonBase} border border-white/10 bg-white/[0.08] text-ink hover:bg-white/[0.14]`,
  danger: `${buttonBase} bg-bad text-zinc-950 hover:opacity-90`,
};

export function Button({ children, variant = 'primary', className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof buttonClass }) {
  return <button className={`${buttonClass[variant]} ${className}`} {...rest}>{children}</button>;
}

export function ButtonLink({ href, children, variant = 'primary', className = '' }: { href: string; children: React.ReactNode; variant?: keyof typeof buttonClass; className?: string }) {
  return <Link href={href} className={`${buttonClass[variant]} ${className}`}>{children}</Link>;
}

export const inputClass = 'w-full rounded-xl border border-line bg-paper px-4 py-3 text-base text-white placeholder:text-faint focus:border-brand focus:outline-none';

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-zinc-300">{label}</span>
      {hint && <span className="mt-0.5 block text-sm text-muted">{hint}</span>}
      <span className="mt-2 block">{children}</span>
    </label>
  );
}

export function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-2xl border border-line bg-paper px-4 py-3">
      <div className="font-mono text-[11px] tracking-wider text-faint uppercase">{label}</div>
      <div className={`mt-1 font-display text-xl font-bold tabular-nums ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : 'text-white'}`}>{value}</div>
    </div>
  );
}

export function Pill({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'brand' | 'warn' | 'good' | 'bad' }) {
  const tones = { neutral: 'bg-raised text-muted border-line', brand: 'bg-brand-soft text-pink-300 border-brand/25', warn: 'bg-warn-soft text-warn border-warn/20', good: 'bg-good-soft text-good border-good/20', bad: 'bg-bad-soft text-bad border-bad/20' };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>{children}</span>;
}

export function ErrorFromQuery({ error }: { error?: string }) {
  return error ? <Notice tone="bad">{error}</Notice> : null;
}
