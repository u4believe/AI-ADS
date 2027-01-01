import Link from 'next/link';
import { billing } from '../core/services.ts';
import { plansEnabled } from '../core/usage.ts';
import { APP_NAME } from '../web/brand.ts';
import { SamplePackage } from '../web/components/landing.tsx';
import { ThemeButton } from '../web/components/nav.tsx';
import { ButtonLink, Eyebrow, Logo, Notice } from '../web/components/ui.tsx';
import { currentSession, db, naira } from '../web/server.ts';
import { SAMPLE_HOOKS } from '../web/sample.ts';

const STEPS = [
  { n: '1', time: '~5 min', title: 'Tell us about your business', body: 'A short interview in plain English or Pidgin, typed or dictated. What you sell, your prices, how you deliver, and where customers buy: WhatsApp, Instagram DM or your website.', foot: 'Type or dictate · Save and resume' },
  { n: '2', time: '~10 min', title: 'Check your numbers, pick your angle', body: 'See your margin and the most you can afford to pay per customer. Then choose from 3 offers, 5 customer angles and 10 scored hooks.', foot: 'Profit-first offers · English and Pidgin' },
  { n: '3', time: 'Same day', title: 'Publish from your own account', body: 'Copy-ready ad text, phone-shootable scripts, shot lists and a tracking plan, plus step-by-step help running your own Meta ad account.', foot: 'You own the account · Pay Meta directly' },
];

const EVERY_PLAN = [
  'Business interview, typed or dictated',
  'Margin and cost-per-customer check',
  '3 offers, 5 angles and 10 scored hooks',
  'Ad copy, video script, shot list and tracking plan',
  'Step-by-step Meta account and publish guide',
];

const navLink = 'text-muted hover:text-ink';
const h2 = 'serif mt-2 text-[clamp(30px,4vw,42px)] leading-[1.1] text-balance';

export default async function Landing({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const [{ deleted }, session, plans] = await Promise.all([searchParams, currentSession(),
    // Prices only show once plans are on, and the home page must open even when billing does not answer.
    plansEnabled() ? billing().plans().catch(() => []) : []]);
  const start = session ? '/dashboard' : '/login?signup=1';
  const signIn = session ? '/dashboard' : '/login';
  const best = plans.length > 1 ? plans[plans.length - 1].code : null;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line bg-page">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-4 px-5">
          <Logo href="#top" />
          <nav className="hidden gap-8 text-sm font-medium lg:flex">
            <a href="#how" className={navLink}>How it works</a>
            <a href="#sample" className={navLink}>Sample package</a>
            <a href="#pricing" className={navLink}>Pricing</a>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeButton className="hidden sm:flex" />
            {session ? <ButtonLink href="/dashboard">Open {APP_NAME}</ButtonLink> : <><Link href={signIn} className="px-3 py-2 text-sm font-semibold text-muted hover:text-ink">Sign in</Link><ButtonLink href={start}>Get started</ButtonLink></>}
          </div>
        </div>
      </header>

      <section id="top" className="relative overflow-hidden px-5 pt-14 pb-28 sm:pt-24 sm:pb-40">
        <div className="relative z-[2] mx-auto max-w-[1040px]">
          {deleted && <div className="mb-8"><Notice tone="good">Your account and your business data have been deleted.</Notice></div>}
          <div className="grid items-center gap-12 lg:grid-cols-[1.15fr_0.85fr]">
            <div>
              {!plansEnabled() && <p className="w-fit rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs font-bold text-muted">Free while in testing</p>}
              <h1 className="mt-4 text-[clamp(36px,5.4vw,54px)] leading-[1.06] text-balance">Plan, write and measure ads built for Nigerian businesses.</h1>
              <p className="mt-5 max-w-[540px] text-[17px] leading-relaxed text-pretty text-body">Answer simple questions about your business. {APP_NAME} turns your facts into offers, hooks and ready ads. You decide every step.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <ButtonLink href={start}>{session ? 'Go to Home' : 'Get started free'}</ButtonLink>
                <a href="#sample" className="inline-flex min-h-11 items-center rounded-xl border border-line bg-card px-[18px] text-sm font-semibold hover:border-ink">View sample package</a>
              </div>
            </div>
            <figure className="rounded-[18px] border border-line bg-card p-6 shadow-[0_18px_44px_-24px_rgba(0,0,0,0.25)]">
              <figcaption className="flex items-center justify-between gap-3 text-sm"><strong>Glow Skin NG</strong><span className="text-xs text-muted">Example</span></figcaption>
              <p className="serif mt-4 text-[26px] leading-tight">Glow Set for ₦18,500, with a free travel cleanser</p>
              <p className="mt-4 border-t border-line pt-4 text-sm leading-relaxed text-body">“{SAMPLE_HOOKS[0].text}”</p>
              <p className="mt-3 text-xs text-muted">Opening line for {SAMPLE_HOOKS[0].where}</p>
            </figure>
          </div>
        </div>
        <div aria-hidden className="absolute -right-24 -bottom-28 h-52 w-[520px] rounded-[100%] bg-butter" />
      </section>

      <section id="how" className="border-y border-line bg-paper px-5 py-20">
        <div className="mx-auto max-w-[1120px]">
          <div className="mx-auto mb-14 max-w-[620px] text-center">
            <Eyebrow>How it works</Eyebrow>
            <h2 className={h2}>From idea to live ads in one sitting</h2>
            <p className="mt-3.5 leading-relaxed text-pretty text-muted">No blank prompt box and no media-buyer jargon. Answer a few questions, approve what sounds like you, and publish.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n} className="flex flex-col justify-between gap-6 rounded-[18px] border border-line bg-card p-6">
                <div>
                  <div className="mb-[22px] flex items-center justify-between">
                    <span className="serif text-[34px] leading-none">{s.n}</span>
                    <span className="text-xs text-muted">{s.time}</span>
                  </div>
                  <h3 className="text-xl leading-tight font-bold text-ink">{s.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-pretty text-muted">{s.body}</p>
                </div>
                <div className="border-t border-line pt-4 text-xs text-muted">{s.foot}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="sample" className="px-5 py-20">
        <div className="mx-auto max-w-[1120px]">
          <div className="mb-9 flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-[620px]">
              <Eyebrow>Sample package</Eyebrow>
              <h2 className={h2}>See what you walk away with</h2>
              <p className="mt-3 leading-relaxed text-pretty text-muted">One place for everything, with copy buttons and PDF export. This example was made for a Lagos skincare brand.</p>
            </div>
            <a href="/api/sample-package/pdf" className="flex items-center gap-2 rounded-full border border-line bg-card px-[18px] py-2.5 text-sm font-medium text-ink hover:border-ink">
              <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0l-4-4m4 4l4-4M5 20h14" /></svg>
              Download sample PDF
            </a>
          </div>
          <SamplePackage appName={APP_NAME} />
        </div>
      </section>

      {plansEnabled() ? (
      <section id="pricing" className="border-t border-line bg-paper px-5 py-20">
        <div className="mx-auto max-w-[960px]">
          <div className="mx-auto mb-14 max-w-[580px] text-center">
            <Eyebrow>Pricing</Eyebrow>
            <h2 className={h2}>Pay in Naira. Keep all of your ad budget.</h2>
            <p className="mt-3.5 leading-relaxed text-pretty text-muted">No retainers and no percentage of your spend. You fund Meta directly.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            {plans.map((p) => {
              const featured = p.code === best;
              return (
                <div key={p.code} className={`relative flex flex-col justify-between gap-8 rounded-[18px] bg-card p-7 ${featured ? 'border-2 border-ink' : 'border border-line'}`}>
                  <div>
                    <div className="flex items-center justify-between">
                      <span className={`text-sm font-semibold ${featured ? 'text-ink' : 'text-body'}`}>{p.name}</span>
                      {featured
                        ? <span className="rounded-full bg-butter px-2.5 py-1 text-xs font-bold text-butter-ink">Most popular</span>
                        : <span className="rounded-full bg-raised px-2.5 py-1 text-xs text-muted">{p.campaigns_per_period} campaigns a month</span>}
                    </div>
                    <div className="mt-[18px] flex items-baseline gap-1.5">
                      <span className="font-display text-[42px] font-extrabold tracking-[-0.03em] text-ink tabular-nums">{naira(p.price_kobo / 100)}</span>
                      <span className="text-[13px] text-muted">/ month</span>
                    </div>
                    <ul className={`mt-6 flex flex-col gap-3 text-sm ${featured ? 'text-body' : 'text-body'}`}>
                      <li className="flex gap-2.5"><span className={featured ? 'text-accent' : 'text-good'}>✓</span><span><strong className="font-semibold text-ink">{p.campaigns_per_period} full campaign packages</strong> a month</span></li>
                      {EVERY_PLAN.map((i) => <li key={i} className="flex gap-2.5"><span className={featured ? 'text-accent' : 'text-good'}>✓</span><span>{i}</span></li>)}
                      <li className="flex gap-2.5"><span className={featured ? 'text-accent' : 'text-good'}>✓</span><span>Web and printable PDF packages · Cancel any time</span></li>
                    </ul>
                  </div>
                  <Link href={session ? '/plan' : '/login?signup=1'}
                    className={`w-full rounded-xl py-3.5 text-center text-sm font-semibold ${featured ? 'bg-ink text-on-ink hover:opacity-90' : 'border border-line bg-card text-ink hover:bg-white/[0.15]'}`}>
                    {featured ? `Start ${p.name}` : `Get ${p.name}`}
                  </Link>
                </div>
              );
            })}
          </div>
          <p className="mt-8 text-center text-[13px] text-muted">Secure payments by <strong className="font-semibold text-ink">Paystack</strong> · Card, bank transfer or USSD</p>
        </div>
      </section>
      ) : (
        <section id="pricing" className="border-t border-line bg-paper px-5 py-20">
          <div className="mx-auto max-w-[580px] text-center">
            <Eyebrow>Pricing</Eyebrow>
            <h2 className={h2}>Free while we test.</h2>
            <p className="mt-3.5 leading-relaxed text-pretty text-muted">Craft is being tested with its first businesses. Every feature is open, with no card needed. You still pay the ad platforms directly — Craft never touches your ad budget.</p>
            <Link href={session ? '/dashboard' : '/login?signup=1'} className="mt-8 inline-flex rounded-xl bg-ink px-6 py-3 text-sm font-semibold text-on-ink hover:opacity-90">{session ? 'Go to your dashboard' : 'Start free'}</Link>
          </div>
        </section>
      )}

      <section className="px-5 py-20">
        <div className="mx-auto max-w-[1120px] rounded-[18px] bg-butter px-6 py-16 text-center text-butter-ink">
          <h2 className="serif mx-auto max-w-[640px] text-[clamp(32px,5vw,48px)] leading-[1.06] text-balance">Start with what you already know: your business.</h2>
          <p className="mx-auto mt-4 max-w-[460px] leading-relaxed">The interview takes about five minutes. Save and come back any time.</p>
          <Link href={start} className="mt-7 inline-flex min-h-11 items-center rounded-xl bg-butter-ink px-6 text-sm font-semibold text-[#fff] hover:opacity-90">{session ? 'Go to Home' : 'Get started free'}</Link>
        </div>
      </section>

      <footer className="border-t border-line px-6 py-9">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Logo href="#top" />
            <span className="text-xs text-muted">· Lagos, Nigeria</span>
          </div>
          <div className="flex flex-wrap gap-6 text-[13px]">
            <a href="#how" className={navLink}>How it works</a>
            <a href="#sample" className={navLink}>Sample package</a>
            <a href="#pricing" className={navLink}>Pricing</a>
            <Link href={signIn} className={navLink}>Sign in</Link>
          </div>
          <span className="text-xs text-muted">© 2026 {APP_NAME}</span>
        </div>
      </footer>
    </div>
  );
}
