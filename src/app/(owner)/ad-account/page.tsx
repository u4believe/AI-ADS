import Link from 'next/link';
import { dollarCardReferralUrl, getAdAccount, NEW_ACCOUNT_STEPS } from '../../../core/adaccount.ts';
import { connections } from '../../../core/services.ts';
import { choosePathAction, saveAdAccountIdAction, tickStepAction } from '../../../web/actions.ts';
import { Button, ButtonLink, Card, ErrorFromQuery, Field, inputClass, Notice, Page } from '../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../web/server.ts';

/** Connecting the Meta ad account: Craft then reads the account's status and payment method from Meta itself. */
async function FacebookConnect({ connected }: { connected: boolean }) {
  const ready = (await connections().setup('meta')).ready;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line p-4">
      {connected
        ? <span className="text-sm text-good">Connected to Meta: Craft checks this account for you. <Link href="/connections" className="underline">See results</Link></span>
        : ready
          ? <a href="/api/connections/meta/start" className="rounded-lg bg-[#1877F2] px-4 py-2 text-sm font-medium text-white hover:opacity-90">Connect your Meta account</a>
          : <button disabled className="rounded-lg bg-[#1877F2] px-4 py-2 text-sm font-medium text-white opacity-40">Connect your Meta account</button>}
      {!connected && <span className="text-sm text-muted">{ready ? 'Sign in on Facebook: Craft fills in your ad account ID and checks the payment method for you. It creates ads there only when you ask, always paused.' : 'Coming soon: connect your Meta ad account (Facebook and Instagram) and we will check these steps for you.'}</span>}
    </div>
  );
}

/** TikTok and YouTube use their own ad accounts; their set-up is in the publish guide. */
function OtherPlatforms() {
  return (
    <Notice>This page is your <strong>Meta</strong> ad account: one account runs your ads on Facebook and Instagram. Advertising on TikTok or YouTube too? They use their own accounts: <Link href="/publish-guide" className="underline">set them up with the publish guide</Link>, then <Link href="/connections" className="underline">connect them</Link> to see each ad's results here.</Notice>
  );
}

export default async function AdAccount({ searchParams }: { searchParams: Promise<{ step?: string; error?: string; change?: string }> }) {
  const s = await requireOwner();
  const { step, error, change } = await searchParams;
  const state = await getAdAccount(await db(), s.clientId);

  if (!state.setup_path || change) {
    return (
      <Page title="Your ad account" lead="Your ads run from an ad account in your own name, paid with your own card. We guide you; you stay in control.">
        <OtherPlatforms />
        <FacebookConnect connected={state.connect_status === 'connected'} />
        <div className="grid gap-4 sm:grid-cols-2">
          {([['new_account', 'I don\'t have an ad account', 'We walk you through creating one on Meta, step by step. About 15 minutes.'],
            ['existing_account', 'I already have an ad account', 'Paste its ID and you can go straight to publishing.']] as const).map(([path, title, body]) => (
            <Card key={path}>
              <form action={choosePathAction} className="flex h-full flex-col">
                <input type="hidden" name="path" value={path} />
                <h2 className="font-semibold">{title}</h2>
                <p className="mt-1 flex-1 text-sm text-muted">{body}</p>
                <div className="mt-4"><Button type="submit" variant={path === 'new_account' ? 'primary' : 'secondary'}>Choose</Button></div>
              </form>
            </Card>
          ))}
        </div>
      </Page>
    );
  }

  if (state.setup_path === 'existing_account') {
    return (
      <Page title="Your ad account" lead="Paste your ad account ID from Meta Ads Manager.">
        <ErrorFromQuery error={error} />
        <OtherPlatforms />
        {state.ad_account_id && <Notice tone="good">Saved: {state.ad_account_id}{state.payment_method_ticked ? ', with a payment method.' : '. Add a payment method on Meta before you publish.'}</Notice>}
        <Card>
          <form action={saveAdAccountIdAction} className="space-y-4">
            <input type="hidden" name="return_to" value="/ad-account" />
            <input type="hidden" name="next" value="/ad-account" />
            <Field label="Ad account ID" hint="In Ads Manager, the number at the top left under your account name. It may start with act_.">
              <input name="ad_account_id" defaultValue={state.ad_account_id ?? ''} required className={inputClass} />
            </Field>
            <input type="hidden" name="payment_ticked" value="off" />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="payment_ticked" defaultChecked={state.payment_method_ticked} className="h-4 w-4 accent-[var(--color-brand)]" />
              A payment method is already on this account
            </label>
            <Button type="submit">Save</Button>
          </form>
        </Card>
        {state.ad_account_id && <ButtonLink href="/publish-guide">Go to the publish guide</ButtonLink>}
        <FacebookConnect connected={state.connect_status === 'connected'} />
        <p className="text-sm"><Link href="/ad-account?change=1" className="text-muted hover:text-ink">I don&apos;t have an ad account after all</Link></p>
      </Page>
    );
  }

  // Path A: one screen per step.
  const done = new Set(state.wizard_steps_done);
  const firstUndone = NEW_ACCOUNT_STEPS.findIndex((x) => !done.has(x.key));
  const index = Math.min(Math.max(0, step ? Number(step) : firstUndone < 0 ? NEW_ACCOUNT_STEPS.length - 1 : firstUndone), NEW_ACCOUNT_STEPS.length - 1);
  const current = NEW_ACCOUNT_STEPS[index];
  const referral = dollarCardReferralUrl();
  return (
    <Page title="Create your ad account">
      <ol className="flex flex-wrap gap-1.5" aria-label="Steps">
        {NEW_ACCOUNT_STEPS.map((x, i) => (
          <li key={x.key}>
            <Link href={`/ad-account?step=${i}`} aria-current={i === index ? 'step' : undefined}
              className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-medium ${i === index ? 'bg-gradient-brand text-white' : done.has(x.key) ? 'bg-good-soft text-good' : 'bg-raised text-muted'}`}>
              {done.has(x.key) && i !== index ? '✓' : i + 1}
            </Link>
          </li>
        ))}
      </ol>
      <ErrorFromQuery error={error} />
      <Card>
        <p className="text-sm text-muted">Step {index + 1} of {NEW_ACCOUNT_STEPS.length}</p>
        <h2 className="mt-1 text-xl font-semibold">{current.title}</h2>
        <p className="mt-3">{current.body}</p>
        {'warning' in current && <div className="mt-4"><Notice tone="warn"><strong>{current.warning}</strong></Notice></div>}
        {'link' in current && (
          <a href={current.link} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
            {current.linkLabel} ↗
          </a>
        )}
        {'referral' in current && referral && (
          <p className="mt-3 text-sm">Need a dollar card? <a href={referral} target="_blank" rel="noopener noreferrer" className="font-medium text-brand hover:underline">Get one here ↗</a></p>
        )}

        <div className="mt-6">
          {'pasteId' in current ? (
            <form action={saveAdAccountIdAction} className="space-y-3">
              <input type="hidden" name="return_to" value={`/ad-account?step=${index}`} />
              <input type="hidden" name="next" value={`/ad-account?step=${index + 1}`} />
              <input type="hidden" name="step" value={current.key} />
              <Field label="Ad account ID"><input name="ad_account_id" defaultValue={state.ad_account_id ?? ''} required className={inputClass} /></Field>
              <Button type="submit">Save and continue</Button>
            </form>
          ) : 'finish' in current ? (
            <ButtonLink href="/publish-guide">Open the publish guide</ButtonLink>
          ) : (
            <form action={tickStepAction} className="space-y-4">
              <input type="hidden" name="step" value={current.key} />
              <input type="hidden" name="index" value={index} />
              {'currency' in current && (
                <fieldset className="space-y-2">
                  {[['NGN', 'Naira (₦) — simplest, 7.5% VAT added'], ['USD', 'US dollar ($) — needs a dollar card']].map(([v, l]) => (
                    <label key={v} className="flex items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                      <input type="radio" name="currency" value={v} defaultChecked={(state.currency ?? 'NGN') === v} className="accent-[var(--color-brand)]" />{l}
                    </label>
                  ))}
                </fieldset>
              )}
              <Button type="submit">{done.has(current.key) ? 'Done — next step' : 'I have done this'}</Button>
            </form>
          )}
        </div>
      </Card>
      <FacebookConnect connected={state.connect_status === 'connected'} />
      <p className="text-sm"><Link href="/ad-account?change=1" className="text-muted hover:text-ink">I already have an ad account</Link></p>
    </Page>
  );
}
