import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CONN_LABEL, type ConnPlatform } from '../../../../../core/connections.ts';
import { metaPublishSetup } from '../../../../../core/publish.ts';
import { publishAction } from '../../../../../web/actions.ts';
import { AutoRefresh } from '../../../../../web/components/client.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page } from '../../../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../../../web/server.ts';

const small = `${inputClass.replace('w-full ', '')} w-full py-2 text-sm`;
const AD_PLATFORM: Record<ConnPlatform, string[]> = { meta: ['facebook', 'instagram'], tiktok: ['tiktok'], google_ads: ['youtube'] };

/** Publish a campaign straight to the owner's own ad account — created paused, for them to check and switch on. */
export default async function Publish({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ platform?: string; error?: string; sent?: string }> }) {
  const s = await requireOwner();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const d = await db();
  const campaign = await d.one<{ copy_and_briefs: any }>('SELECT copy_and_briefs FROM campaigns WHERE id = ? AND client_id = ?', [id, s.clientId]);
  if (!campaign) notFound();
  const conns = await d.all<{ platform: ConnPlatform; account_name: string | null; currency: string | null }>(
    "SELECT platform, account_name, currency FROM ad_connections WHERE client_id = ? AND status = 'connected' AND account_id IS NOT NULL", [s.clientId]);
  const platform = (conns.find((c) => c.platform === sp.platform) ?? conns[0])?.platform;
  const conn = conns.find((c) => c.platform === platform);
  const profile = Object.fromEntries((await d.all<{ question: string; answer: string }>('SELECT question, answer FROM interview_answers WHERE client_id = ?', [s.clientId])).map((r) => [r.question, r.answer]));
  const hooks = new Map((await d.all<{ id: string; text: string }>('SELECT id, text FROM hooks WHERE campaign_id = ?', [id])).map((h) => [h.id, h.text]));
  const kept = await d.all<{ id: number; hook_id: string; platform: string; kind: string }>(
    "SELECT id, hook_id, platform, kind FROM creatives WHERE campaign_id = ? AND client_id = ? AND decision = 'accepted' AND status = 'ready' ORDER BY created_at DESC", [id, s.clientId]);
  const pubs = await d.all<any>("SELECT id, platform, status, error, created, to_char(created_at, 'DD Mon, HH24:MI') AS at FROM publications WHERE campaign_id = ? AND client_id = ? ORDER BY created_at DESC LIMIT 10", [id, s.clientId]);
  const meta = platform === 'meta' ? await metaPublishSetup(d, s.clientId) : null;
  const main = String(profile.converts_where ?? 'whatsapp').split(',')[0];
  const destination = ['whatsapp', 'website'].includes(main) ? main : main === 'facebook_messenger' ? 'messenger' : main === 'instagram_dm' ? 'instagram_dm' : 'whatsapp';
  const budget = profile.monthly_ad_budget_ngn && conn?.currency === 'NGN' ? Math.max(1000, Math.round(Number(profile.monthly_ad_budget_ngn) / 30 / 100) * 100) : '';
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const hookIds = [...new Set(kept.map((k) => k.hook_id))];
  const working = pubs.some((p) => p.status === 'queued' || p.status === 'working');

  return (
    <Page title="Publish to your ad account" width="max-w-4xl"
      lead="Craft creates the campaign and ads straight in your own ad account — paused, so nothing spends until you check it there and switch it on. You keep full control; your card pays the platform directly.">
      {working && <AutoRefresh every={4000} />}
      <ErrorFromQuery error={sp.error} />
      {sp.sent && <Notice tone="good">Sent. Craft is creating your paused ads now; this page updates by itself.</Notice>}

      {!conns.length ? (
        <Notice>Connect your ad account first: <Link href="/connections" className="underline">Connected accounts</Link>.</Notice>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            {conns.map((c) => <Link key={c.platform} href={`/campaigns/${id}/publish?platform=${c.platform}`} className={`rounded-full border px-3 py-1.5 ${c.platform === platform ? 'border-brand bg-brand/15 text-white' : 'border-line text-muted hover:text-white'}`}>{CONN_LABEL[c.platform]}</Link>)}
          </div>
          {meta && !meta.canPublish && <Notice tone="warn">Your Meta connection allows reading only. <a href="/api/connections/meta/start" className="underline">Connect Meta again</a> and allow ad management so Craft can create your ads.</Notice>}
          {!hookIds.length && <Notice>Keep at least one picture or video first, in <Link href={`/campaigns/${id}/studio`} className="underline">Pictures and videos</Link>.</Notice>}
          {platform !== 'meta' && <Notice>{platform === 'tiktok' ? 'TikTok' : 'YouTube'} ads need a video. Make one from a picture in the studio, and keep it.</Notice>}

          <Card>
            <form action={publishAction} className="grid gap-4">
              <input type="hidden" name="campaign_id" value={id} />
              <input type="hidden" name="platform" value={platform} />
              <p className="text-sm text-muted">Ad account: <span className="text-white">{conn?.account_name}</span>{conn?.currency ? ` · ${conn.currency}` : ''}</p>
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label={`Daily budget (${conn?.currency ?? 'account currency'})`}><input name="daily_budget" required inputMode="numeric" defaultValue={budget} className={small} /></Field>
                <Field label="Start date"><input name="start_date" type="date" required min={tomorrow} defaultValue={tomorrow} className={small} /></Field>
                <Field label="Ages from"><input name="age_min" inputMode="numeric" defaultValue={18} className={small} /></Field>
                <Field label="to"><input name="age_max" inputMode="numeric" defaultValue={65} className={small} /></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Where a tap goes">
                  <select name="destination" defaultValue={destination} className={small}>
                    <option value="whatsapp">WhatsApp</option>
                    {platform === 'meta' && <option value="messenger">Messenger</option>}
                    {platform === 'meta' && <option value="instagram_dm">Instagram DM</option>}
                    <option value="website">A website</option>
                  </select>
                </Field>
                <Field label="WhatsApp number" hint="With country code."><input name="whatsapp_number" placeholder="+234…" className={small} /></Field>
                <Field label="Website (https://…)"><input name="website_url" type="url" className={small} /></Field>
              </div>
              {meta && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Facebook Page the ads run from">
                    <select name="page_id" className={small}>{meta.pages.map((pg) => <option key={pg.id} value={pg.id}>{pg.name}</option>)}</select>
                  </Field>
                  {profile.business_type === 'real_estate' && <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" name="housing" value="1" defaultChecked /> Declare as a housing ad (Meta may require it)</label>}
                </div>
              )}
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium">Ads to publish — one picture or video you kept for each</legend>
                {hookIds.map((h) => {
                  const options = kept.filter((k) => k.hook_id === h && (platform === 'meta' || k.kind === 'video') && AD_PLATFORM[platform!].concat(['facebook', 'instagram', 'tiktok', 'youtube']).includes(k.platform));
                  return (
                    <div key={h} className="rounded-xl border border-line p-3">
                      <p className="text-sm text-white">{hooks.get(h) ?? h}</p>
                      {options.length ? (
                        <div className="mt-2 flex flex-wrap gap-3">
                          {options.map((o, i) => (
                            <label key={o.id} className="flex cursor-pointer items-center gap-2">
                              <input type="radio" name={`ad_${h}`} value={o.id} defaultChecked={i === 0} />
                              {o.kind === 'video'
                                ? <video src={`/api/creative/media/${o.id}`} muted playsInline className="h-24 rounded-lg" />
                                : <img src={`/api/creative/media/${o.id}`} alt="Kept picture" className="h-24 rounded-lg" />}
                            </label>
                          ))}
                          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted"><input type="radio" name={`ad_${h}`} value="" /> Skip this ad</label>
                        </div>
                      ) : <p className="mt-1 text-xs text-muted">No {platform === 'meta' ? 'picture or video' : 'video'} kept for this ad yet.</p>}
                    </div>
                  );
                })}
              </fieldset>
              <div><Button type="submit" disabled={!hookIds.length || (meta ? !meta.canPublish || !meta.pages.length : false)}>Create paused ads</Button></div>
            </form>
          </Card>
        </>
      )}

      {pubs.length > 0 && (
        <Card>
          <h2 className="font-semibold">What Craft has published</h2>
          <ul className="mt-2 divide-y divide-line text-sm">
            {pubs.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{CONN_LABEL[p.platform as ConnPlatform]} · {p.at}</span>
                <span className={p.status === 'failed' ? 'text-bad' : p.status === 'done' ? 'text-good' : 'text-muted'}>
                  {p.status === 'done' ? <>Created, paused. {p.created?.manage_url && <a href={p.created.manage_url} target="_blank" rel="noopener noreferrer" className="underline">Check and switch on ↗</a>}</>
                    : p.status === 'failed' ? `Failed: ${p.error}` : 'Creating…'}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-sm text-muted"><Link href={`/campaigns/${id}/package`} className="hover:underline">Back to your package</Link></p>
    </Page>
  );
}
