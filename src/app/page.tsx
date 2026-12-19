import Link from 'next/link';
import { listPlans } from '../core/billing.ts';
import { plansEnabled } from '../core/usage.ts';
import { APP_NAME } from '../web/brand.ts';
import { HeroCards, SamplePackage } from '../web/components/landing.tsx';
import { Eyebrow, Logo, Mark, Notice } from '../web/components/ui.tsx';
import { currentSession, db, naira } from '../web/server.ts';

const STEPS = [
  { n: '1', time: '~5 min', title: 'Tell us about your business', body: 'A short interview in plain English or Pidgin, typed or dictated. What you sell, your prices, how you deliver, and where customers buy: WhatsApp, Instagram DM or your website.', foot: 'Type or dictate · Save and resume', tint: 'rgba(236,72,153,.15)', line: 'rgba(236,72,153,.25)', color: '#F472B6' },
  { n: '2', time: '~10 min', title: 'Check your numbers, pick your angle', body: 'See your margin and the most you can afford to pay per customer. Then choose from 3 offers, 5 customer angles and 10 scored hooks.', foot: 'Profit-first offers · English and Pidgin', tint: 'rgba(251,146,60,.15)', line: 'rgba(251,146,60,.25)', color: '#FB923C' },
  { n: '3', time: 'Same day', title: 'Publish from your own account', body: 'Copy-ready ad text, phone-shootable scripts, shot lists and a tracking plan, plus step-by-step help running your own Meta ad account.', foot: 'You own the account · Pay Meta directly', tint: 'rgba(16,185,129,.15)', line: 'rgba(16,185,129,.25)', color: '#34D399' },
];

const EVERY_PLAN = [
  'Business interview, typed or dictated',
  'Margin and cost-per-customer check',
  '3 offers, 5 angles and 10 scored hooks',
  'Ad copy, video script, shot list and tracking plan',
  'Step-by-step Meta account and publish guide',
];

const navLink = 'text-muted hover:text-white';

export default async function Landing({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const [{ deleted }, session, plans] = await Promise.all([searchParams, currentSession(), db().then(listPlans)]);
  const start = session ? '/dashboard' : '/login?signup=1';
  const signIn = session ? '/dashboard' : '/login';
  const best = plans.length > 1 ? plans[plans.length - 1].code : null;

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="fixed inset-x-0 top-0 z-40 border-b border-white/5 bg-paper/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-4 px-6">
          <Logo href="#top" />
          <nav className="hidden gap-8 text-sm lg:flex">
            <a href="#how" className={navLink}>How it works</a>
            <a href="#sample" className={navLink}>Sample package</a>
            <a href="#pricing" className={navLink}>Pricing</a>
          </nav>
          <div className="flex items-center gap-2">
            {session ? (
              <Link href="/dashboard" className="rounded-full border border-white bg-white px-4 py-[7px] text-[13px] font-semibold text-zinc-950 hover:bg-zinc-200">Open dashboard</Link>
            ) : (
              <>
                <Link href={signIn} className="rounded-full border border-white/10 bg-white/[0.08] px-4 py-[7px] text-[13px] font-medium text-zinc-200 hover:bg-white/[0.14]">Sign in</Link>
                <Link href={start} className="rounded-full border border-white bg-white px-4 py-[7px] text-[13px] font-semibold text-zinc-950 hover:bg-zinc-200">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>

      <section id="top" className="relative flex min-h-[92vh] flex-col items-center justify-center overflow-hidden pt-32 pb-20 bg-[radial-gradient(circle_at_50%_38%,rgba(236,72,153,0.12)_0%,rgba(251,146,60,0.05)_35%,rgba(19,19,21,0)_70%)]">
        <div className="dot-grid pointer-events-none absolute inset-0 opacity-30" />
        {deleted && <div className="relative z-[3] mb-6 px-5"><Notice tone="good">Your account and your business data have been deleted.</Notice></div>}
        <HeroCards>
          <h1 className="text-[clamp(40px,7vw,72px)] leading-[1.03] font-extrabold tracking-[-0.035em] text-balance text-white">
            Ads that sell<span className="text-gradient block pb-1.5">start with {APP_NAME}</span>
          </h1>
          <p className="mt-[22px] max-w-[560px] text-[clamp(16px,1.6vw,18px)] leading-relaxed text-pretty text-muted">
            Answer a short interview. Walk away with offers, hooks, scripts and a publish plan for your own ad account, without hiring an agency.
          </p>
          <div className="mt-[34px] flex flex-col items-center gap-3.5">
            <Link href={start} className="rounded-full bg-white px-[30px] py-[15px] text-[15px] font-semibold text-zinc-950 shadow-[0_0_40px_rgba(255,255,255,0.2)] hover:bg-zinc-100 hover:shadow-[0_0_56px_rgba(255,255,255,0.3)]">
              {session ? 'Open your dashboard' : 'Create your first campaign'}
            </Link>
            <a href="#sample" className="text-sm font-medium text-muted hover:text-white">See a sample package ↓</a>
          </div>
        </HeroCards>
      </section>

      <section id="how" className="border-t border-line/80 bg-[#151518] px-6 py-28">
        <div className="mx-auto max-w-[1120px]">
          <div className="mx-auto mb-14 max-w-[620px] text-center">
            <Eyebrow>How it works</Eyebrow>
            <h2 className="mt-3 text-[clamp(30px,4vw,42px)] leading-[1.1] font-bold tracking-[-0.025em] text-balance text-white">From idea to live ads in one sitting</h2>
            <p className="mt-3.5 leading-relaxed text-pretty text-muted">No blank prompt box and no media-buyer jargon. Answer a few questions, approve what sounds like you, and publish.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n} className="flex flex-col justify-between gap-6 rounded-3xl border border-line bg-card p-7 hover:border-line-strong">
                <div>
                  <div className="mb-[22px] flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center rounded-[14px] border font-display text-base font-bold" style={{ background: s.tint, borderColor: s.line, color: s.color }}>{s.n}</span>
                    <span className="font-mono text-[11px] text-faint">{s.time}</span>
                  </div>
                  <h3 className="text-xl leading-tight font-bold text-white">{s.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-pretty text-muted">{s.body}</p>
                </div>
                <div className="border-t border-line/80 pt-4 text-xs text-faint">{s.foot}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="sample" className="px-6 py-28">
        <div className="mx-auto max-w-[1120px]">
          <div className="mb-9 flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-[620px]">
              <Eyebrow className="text-sun">Sample package</Eyebrow>
              <h2 className="mt-3 text-[clamp(30px,4vw,42px)] leading-[1.1] font-bold tracking-[-0.025em] text-white">See what you walk away with</h2>
              <p className="mt-3 leading-relaxed text-pretty text-muted">One place for everything, with copy buttons and PDF export. This example was made for a Lagos skincare brand.</p>
            </div>
            <a href="/api/sample-package/pdf" className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.08] px-[18px] py-2.5 text-sm font-medium text-white hover:bg-white/[0.14]">
              <svg width="16" height="16" fill="none" stroke="#F472B6" strokeWidth="2" viewBox="0 0 24 24" aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0l-4-4m4 4l4-4M5 20h14" /></svg>
              Download sample PDF
            </a>
          </div>
          <SamplePackage appName={APP_NAME} />
        </div>
      </section>

      {plansEnabled() ? (
      <section id="pricing" className="border-t border-line/80 bg-[#161619] px-6 py-28">
        <div className="mx-auto max-w-[960px]">
          <div className="mx-auto mb-14 max-w-[580px] text-center">
            <Eyebrow>Pricing</Eyebrow>
            <h2 className="mt-3 text-[clamp(30px,4vw,42px)] leading-[1.1] font-bold tracking-[-0.025em] text-balance text-white">Pay in Naira. Keep all of your ad budget.</h2>
            <p className="mt-3.5 leading-relaxed text-pretty text-muted">No retainers and no percentage of your spend. You fund Meta directly.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            {plans.map((p) => {
              const featured = p.code === best;
              return (
                <div key={p.code} className={`relative flex flex-col justify-between gap-8 rounded-[26px] bg-card p-8 ${featured ? 'border-2 border-brand/60 shadow-[0_0_60px_-18px_rgba(236,72,153,0.35)]' : 'border border-line'}`}>
                  <div>
                    <div className="flex items-center justify-between">
                      <span className={`text-sm font-semibold ${featured ? 'text-white' : 'text-zinc-300'}`}>{p.name}</span>
                      {featured
                        ? <span className="bg-gradient-brand rounded-full px-2.5 py-1 text-xs font-bold text-white">Most popular</span>
                        : <span className="rounded-full bg-raised px-2.5 py-1 text-xs text-muted">{p.campaigns_per_period} campaigns a month</span>}
                    </div>
                    <div className="mt-[18px] flex items-baseline gap-1.5">
                      <span className="font-display text-[42px] font-extrabold tracking-[-0.03em] text-white tabular-nums">{naira(p.price_kobo / 100)}</span>
                      <span className="text-[13px] text-muted">/ month</span>
                    </div>
                    <ul className={`mt-6 flex flex-col gap-3 text-sm ${featured ? 'text-zinc-200' : 'text-zinc-300'}`}>
                      <li className="flex gap-2.5"><span className={featured ? 'text-brand-light' : 'text-good'}>✓</span><span><strong className="font-semibold text-white">{p.campaigns_per_period} full campaign packages</strong> a month</span></li>
                      {EVERY_PLAN.map((i) => <li key={i} className="flex gap-2.5"><span className={featured ? 'text-brand-light' : 'text-good'}>✓</span><span>{i}</span></li>)}
                      <li className="flex gap-2.5"><span className={featured ? 'text-brand-light' : 'text-good'}>✓</span><span>Web and printable PDF packages · Cancel any time</span></li>
                    </ul>
                  </div>
                  <Link href={session ? '/plan' : '/login?signup=1'}
                    className={`w-full rounded-full py-3.5 text-center text-sm font-semibold ${featured ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'border border-white/10 bg-white/[0.08] text-white hover:bg-white/[0.15]'}`}>
                    {featured ? `Start ${p.name}` : `Get ${p.name}`}
                  </Link>
                </div>
              );
            })}
          </div>
          <p className="mt-8 text-center text-[13px] text-muted">Secure payments by <strong className="font-semibold text-sky-400">Paystack</strong> · Card, bank transfer or USSD</p>
        </div>
      </section>
      ) : (
        <section id="pricing" className="border-t border-line/80 bg-[#161619] px-6 py-28">
          <div className="mx-auto max-w-[580px] text-center">
            <Eyebrow>Pricing</Eyebrow>
            <h2 className="mt-3 text-[clamp(30px,4vw,42px)] leading-[1.1] font-bold tracking-[-0.025em] text-balance text-white">Free while we test.</h2>
            <p className="mt-3.5 leading-relaxed text-pretty text-muted">Craft is being tested with its first businesses. Every feature is open, with no card needed. You still pay the ad platforms directly — Craft never touches your ad budget.</p>
            <Link href={session ? '/dashboard' : '/login?signup=1'} className="mt-8 inline-flex rounded-full bg-white px-6 py-3 text-sm font-semibold text-zinc-950 hover:bg-zinc-200">{session ? 'Go to your dashboard' : 'Start free'}</Link>
          </div>
        </section>
      )}

      <section className="px-6 py-28">
        <div className="relative mx-auto flex max-w-[1120px] flex-col items-center gap-5 overflow-hidden rounded-[32px] border border-line px-6 py-[clamp(48px,7vw,88px)] text-center bg-[radial-gradient(circle_at_50%_0%,rgba(236,72,153,0.2),rgba(251,146,60,0.06)_45%,#18181B_75%)]">
          <h2 className="max-w-[640px] text-[clamp(32px,5vw,52px)] leading-[1.05] font-extrabold tracking-[-0.03em] text-balance text-white">Your next campaign is five minutes away</h2>
          <p className="max-w-[460px] leading-relaxed text-muted">Start the interview now. Save and come back any time.</p>
          <Link href={start} className="mt-2 rounded-full bg-white px-[30px] py-[15px] text-[15px] font-semibold text-zinc-950 shadow-[0_0_40px_rgba(255,255,255,0.18)] hover:bg-zinc-100">Create your first campaign</Link>
        </div>
      </section>

      <footer className="border-t border-line/80 px-6 py-9">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Mark size={14} className="fill-zinc-300" />
            <span className="font-display text-sm font-extrabold text-white">{APP_NAME}</span>
            <span className="text-xs text-faint">· Lagos, Nigeria</span>
          </div>
          <div className="flex flex-wrap gap-6 text-[13px]">
            <a href="#how" className={navLink}>How it works</a>
            <a href="#sample" className={navLink}>Sample package</a>
            <a href="#pricing" className={navLink}>Pricing</a>
            <Link href={signIn} className={navLink}>Sign in</Link>
          </div>
          <span className="text-xs text-faint">© {new Date().getFullYear()} {APP_NAME}</span>
        </div>
      </footer>
    </div>
  );
}
