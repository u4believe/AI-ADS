import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sendCodeAction, verifyCodeAction } from '../../web/actions.ts';
import { Button, ErrorFromQuery, Logo, inputClass } from '../../web/components/ui.tsx';
import { currentSession } from '../../web/server.ts';

/** The sign-in card from the design, as its own page so it works without JavaScript. */
export default async function Login({ searchParams }: { searchParams: Promise<{ email?: string; error?: string; signup?: string }> }) {
  if (await currentSession()) redirect('/dashboard');
  const { email, error, signup } = await searchParams;
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-16 ">
      <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/2 h-44 w-[min(140%,900px)] -translate-x-1/2 rounded-[100%] bg-butter" />
      <div className="absolute top-5 left-6"><Logo /></div>
      <div className="relative w-full max-w-[420px] rounded-[20px] border border-line bg-card p-6 sm:p-8">
        <h1 className="text-[30px] leading-[1.12] text-ink">{email ? 'Check your email' : signup ? 'Create your first campaign' : 'Sign in without a password'}</h1>
        <p className="mt-1.5 text-sm text-muted">{email ? 'One more step.' : 'We email you a 6-digit code. It works for 10 minutes.'}</p>
        <div className="mt-5"><ErrorFromQuery error={error} /></div>
        {email ? (
          <form action={verifyCodeAction} className="mt-5 flex flex-col gap-3.5">
            <input type="hidden" name="email" value={email} />
            <label className="flex flex-col gap-2 text-sm text-body">
              <span>Enter the 6-digit code sent to <strong className="text-ink">{email}</strong>. It works for 10 minutes.</span>
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus
                className={`${inputClass} text-center text-2xl font-bold tracking-[0.5em]`} />
            </label>
            <Button type="submit" variant="accent" className="w-full py-3.5">Verify and continue</Button>
            <Link href={`/login${signup ? '?signup=1' : ''}`} className="text-center text-[13px] text-muted hover:text-ink">Use a different email</Link>
          </form>
        ) : (
          <form action={sendCodeAction} className="mt-5 flex flex-col gap-3.5">
            <label className="flex flex-col gap-2 text-[13px] font-medium text-body">
              <span>Email address</span>
              <input name="email" type="email" autoComplete="email" required autoFocus placeholder="you@brand.ng" className={inputClass} />
            </label>
            <Button type="submit" className="w-full py-3.5">Send code →</Button>
          </form>
        )}
      </div>
      <p className="relative mt-6 mb-24 text-[13px] text-muted">{signup ? 'Already have an account?' : 'New here?'} <Link href={signup ? '/login' : '/login?signup=1'} className="font-semibold text-ink hover:underline">{signup ? 'Sign in' : 'Create an account'}</Link></p>
    </main>
  );
}
