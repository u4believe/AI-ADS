import Link from 'next/link';
import { publishDisplayAction } from '../../../../web/actions.ts';
import { AutoRefresh } from '../../../../web/components/client.tsx';
import { Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page } from '../../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../../web/server.ts';
import { connections, media } from '../../../../core/services.ts';

const small = `${inputClass.replace('w-full ', '')} w-full py-2 text-sm`;

/** Step: run the banners on the chosen websites through the owner's own Google Ads account — set up by Craft, paused. */
export default async function RunOnGoogle({ searchParams }: { searchParams: Promise<{ error?: string; sent?: string }> }) {
  const s = await requireOwner();
  const { error, sent } = await searchParams;
  const d = await db();
  const conn = (await connections().list(s.clientId)).find((c) => c.platform === 'google_ads' && c.status === 'connected' && c.account_id);
  const sites = await d.all<{ domain: string; quality_score: number }>(
    `SELECT DISTINCT ON (domain) domain, quality_score FROM site_reports WHERE client_id = ? AND report->'assessment'->'availableRoutes' @> '[{"id":"google_ads_placement"}]'::jsonb
       AND verdict NOT IN ('avoid', 'cannot_buy') ORDER BY domain, created_at DESC`, [s.clientId]);
  const sets = (await media().bannerSets(s.clientId, { ready: true })).slice(0, 10);
  const runs = await d.all<any>("SELECT id, status, error, settings, created, to_char(created_at, 'DD Mon, HH24:MI') AS at FROM web_campaigns WHERE client_id = ? ORDER BY created_at DESC LIMIT 10", [s.clientId]);
  const profile = Object.fromEntries((await d.all<{ question: string; answer: string }>("SELECT question, answer FROM interview_answers WHERE client_id = ? AND question IN ('converts_where', 'monthly_ad_budget_ngn')", [s.clientId])).map((x) => [x.question, x.answer]));
  const budget = profile.monthly_ad_budget_ngn && conn?.currency === 'NGN' ? Math.max(1000, Math.round(Number(profile.monthly_ad_budget_ngn) / 30 / 100) * 100) : '';
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const pending = runs.some((r) => r.status === 'queued' || r.status === 'working');

  return (
    <Page title="Run on Google Ads" width="max-w-5xl"
      lead="Craft sets up your website ads in your own Google Ads account: your banners, shown only on the websites you choose, with a small daily budget — created paused, so nothing spends until you switch it on. Each website gets its own link, so you can see which one brings customers.">
      <Steps current="/websites/google" />
      {pending && <AutoRefresh every={4000} />}
      <ErrorFromQuery error={error} />
      {sent && <Notice tone="good">Sent. Craft is creating your paused campaign; this page updates by itself.</Notice>}
      {!conn && <Notice>First connect your Google Ads account under <Link href="/connections" className="underline">Connected accounts</Link>.</Notice>}
      {!sites.length && <Notice>Check a website first, under <Link href="/websites" className="underline">Check sites</Link>: only sites that sell through Google can be chosen here.</Notice>}
      {!sets.length && <Notice>Make your banners first, under <Link href="/websites/creative" className="underline">Creative brief</Link>.</Notice>}

      {conn && sites.length > 0 && sets.length > 0 && (
        <Card>
          <form action={publishDisplayAction} className="grid gap-4">
            <p className="text-sm text-muted">Google Ads account: <span className="text-ink">{conn.account_name}</span>{conn.currency ? ` · ${conn.currency}` : ''}</p>
            <fieldset>
              <legend className="text-sm font-medium">Websites to show your ad on</legend>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {sites.map((x) => <label key={x.domain} className="flex items-center gap-2"><input type="checkbox" name="sites" value={x.domain} defaultChecked={x.quality_score >= 60} />{x.domain} <span className="text-faint">{x.quality_score}/100</span></label>)}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Banners"><select name="banner_set_id" className={small}>{sets.map((b) => <option key={b.id} value={b.id}>{b.headline}</option>)}</select></Field>
              <Field label={`Daily budget (${conn.currency ?? 'account currency'})`} hint="For all the chosen sites together."><input name="daily_budget" required inputMode="numeric" defaultValue={budget} className={small} /></Field>
              <Field label="Start date"><input name="start_date" type="date" required min={tomorrow} defaultValue={tomorrow} className={small} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Where a tap goes" hint="Fill in only the box for your choice.">
                <select name="destination" defaultValue={String(profile.converts_where ?? '').startsWith('website') ? 'website' : 'whatsapp'} className={small}><option value="whatsapp">Your WhatsApp chat</option><option value="channel">Your WhatsApp group, channel or Telegram</option><option value="website">Your website</option></select>
              </Field>
              <Field label="WhatsApp number" hint="With country code."><input name="whatsapp_number" placeholder="+234…" className={small} /></Field>
              <Field label="Website (https://…)"><input name="website_url" type="url" className={small} /></Field>
              <Field label="Group, channel or Telegram link" hint="People who join cannot be counted per website, and Google may refuse group links."><input name="channel_url" placeholder="https://t.me/… or https://chat.whatsapp.com/…" className={small} /></Field>
            </div>
            <div><Button type="submit">Create the paused campaign</Button></div>
          </form>
        </Card>
      )}

      {runs.map((r) => (
        <Card key={r.id}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-ink">{r.settings.sites.join(', ')} <span className="text-muted">· {r.at}</span></span>
            <span className={r.status === 'failed' ? 'text-bad' : r.status === 'done' ? 'text-good' : 'text-muted'}>
              {r.status === 'done' ? <>Created, paused. <a href={r.created.manage_url} target="_blank" rel="noopener noreferrer" className="underline">Check and switch on in Google Ads ↗</a></> : r.status === 'failed' ? `Failed: ${r.error}` : 'Creating…'}
            </span>
          </div>
          {r.status === 'done' && (
            <div className="mt-3 text-sm">
              {r.settings.destination === 'channel' ? <p className="text-muted">Group, channel and Telegram links cannot carry a code, so compare the websites by clicks in the <Link href="/websites/audit" className="underline">weekly check</Link>.</p> : <><p className="text-muted">Each website has its own code. When someone messages you, the first message includes it — count them per site and enter the numbers in the <Link href="/websites/audit" className="underline">weekly check</Link>.</p>
              <ul className="mt-2 flex flex-wrap gap-2">{r.settings.per_site.map((p: any) => <li key={p.domain} className="rounded-full border border-line px-3 py-1">{p.domain}: <span className="font-mono text-accent">{p.code}</span></li>)}</ul></>}
            </div>
          )}
        </Card>
      ))}
    </Page>
  );
}
