import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sendCodeAction, verifyCodeAction } from '../../web/actions.ts';
import { Button, ErrorFromQuery, Logo, Mark, inputClass } from '../../web/components/ui.tsx';
import { currentSession } from '../../web/server.ts';

/** The sign-in card from the design, as its own page so it works without JavaScript. */
export default async function Login({ searchParams }: { searchParams: Promise<{ email?: string; error?: string; signup?: string }> }) {
  if (await currentSession()) redirect('/dashboard');
  const { email, error, signup } = await searchParams;
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-16 bg-[radial-gradient(circle_at_50%_30%,rgba(236,72,153,0.12)_0%,rgba(251,146,60,0.05)_35%,transparent_70%)]">
      <div className="dot-grid pointer-events-none absolute inset-0 opacity-30" />
      <div className="absolute top-5 left-6"><Logo /></div>
      <div className="relative w-full max-w-[420px] rounded-[26px] border border-line bg-card p-7 shadow-[0_40px_80px_-20px_rgba(0,0,0,0.8)] sm:p-8">
        <div className="bg-gradient-brand mb-5 flex h-10 w-10 items-center justify-center rounded-[14px]"><Mark size={20} className="fill-white" /></div>
        <h1 className="text-[23px] font-bold text-white">{email ? 'Check your email' : signup ? 'Create your first campaign' : 'Welcome back'}</h1>
        <p className="mt-1.5 text-sm text-muted">Sign in with a one-time code. No password to remember.</p>
        <div className="mt-5"><ErrorFromQuery error={error} /></div>
        {email ? (
          <form action={verifyCodeAction} className="mt-5 flex flex-col gap-3.5">
            <input type="hidden" name="email" value={email} />
            <label className="flex flex-col gap-2 text-sm text-zinc-300">
              <span>Enter the 6-digit code sent to <strong className="text-white">{email}</strong>. It works for 10 minutes.</span>
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus
                className={`${inputClass} text-center font-display text-2xl font-bold tracking-[0.5em]`} />
            </label>
            <Button type="submit" variant="accent" className="w-full py-3.5">Verify and continue</Button>
            <Link href={`/login${signup ? '?signup=1' : ''}`} className="text-center text-[13px] text-muted hover:text-white">Use a different email</Link>
          </form>
        ) : (
          <form action={sendCodeAction} className="mt-5 flex flex-col gap-3.5">
            <label className="flex flex-col gap-2 text-[13px] font-medium text-zinc-300">
              <span>Email address</span>
              <input name="email" type="email" autoComplete="email" required autoFocus placeholder="you@brand.ng" className={inputClass} />
            </label>
            <Button type="submit" className="w-full py-3.5">Send code →</Button>
          </form>
        )}
      </div>
      <p className="relative mt-6 text-[13px] text-faint">{signup ? 'Already have an account?' : 'New here?'} <Link href={signup ? '/login' : '/login?signup=1'} className="text-muted hover:text-white">{signup ? 'Sign in' : 'Create an account'}</Link></p>
    </main>
  );
}
