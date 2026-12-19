import { makeBannersAction, websiteCreativeAction } from '../../../../web/actions.ts';
import { BANNER_SIZES } from '../../../../core/openweb/banners.ts';
import { AutoRefresh, CopyButton } from '../../../../web/components/client.tsx';
import { Bullets, Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page, Pill } from '../../../../web/components/ui.tsx';
import { latestWork } from '../../../../core/openweb/store.ts';
import { db, requireOwner } from '../../../../web/server.ts';

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

/** Step 3: the banner brief — format, sizes, words, where the click goes, and what not to do. */
export default async function CreativeBrief({ searchParams }: { searchParams: Promise<{ id?: string; error?: string; banners?: string }> }) {
  const s = await requireOwner();
  const { id, error, banners: bannersSent } = await searchParams;
  const d = await db();
  const [saved, campaigns] = await Promise.all([
    latestWork(d, s.clientId, 'creative_brief', Number(id) || undefined),
    // Campaigns with starred hooks: those hooks lead the headline options.
    d.all<{ id: string; label: string; starred: number }>(
      `SELECT c.id, COALESCE(c.goal, 'Campaign') || ' · ' || to_char(c.created_at, 'DD Mon') AS label, COUNT(h.*) FILTER (WHERE h.selected)::int AS starred
         FROM campaigns c LEFT JOIN hooks h ON h.campaign_id = c.id WHERE c.client_id = ? GROUP BY c.id ORDER BY c.created_at DESC LIMIT 20`, [s.clientId]),
  ]);
  const b = saved?.output;
  const [sets, kept] = await Promise.all([
    d.all<{ id: number; status: string; headline: string; error: string | null; review: any; at: string }>(
      "SELECT id, status, headline, error, review, to_char(created_at, 'DD Mon, HH24:MI') AS at FROM banner_sets WHERE client_id = ? ORDER BY created_at DESC LIMIT 6", [s.clientId]),
    d.all<{ id: number }>("SELECT id FROM creatives WHERE client_id = ? AND kind = 'image' AND status = 'ready' AND decision = 'accepted' ORDER BY created_at DESC LIMIT 12", [s.clientId]),
  ]);
  const bannerPending = sets.some((x) => x.status === 'queued' || x.status === 'working');
  const i = saved?.input ?? {};
  const dest = i.destination ?? {};

  return (
    <Page title="Creative brief" width="max-w-5xl"
      lead="What to make for website ads: the format that works best, every banner size with a file-size limit that loads on Nigerian mobile data, the words, and where a tap takes people. Give it to your designer as it is.">
      <Steps current="/websites/creative" />
      <ErrorFromQuery error={error} />
      <Card>
        <form action={websiteCreativeAction} className="grid gap-3 md:grid-cols-2">
          <Field label="What the ad sells, in a few words"><input name="offer" required maxLength={200} placeholder="e.g. Shea butter body cream, 500ml" defaultValue={i.offer ?? ''} className={inputClass} /></Field>
          <Field label="Price (₦, optional)"><input name="price_ngn" inputMode="numeric" defaultValue={i.price_ngn ?? ''} className={inputClass} /></Field>
          <Field label="Where a tap goes">
            <select name="destination_kind" defaultValue={dest.kind ?? 'whatsapp'} className={inputClass}>
              <option value="whatsapp">WhatsApp chat</option><option value="landing_page">A web page</option><option value="call">A phone call</option><option value="instagram">Instagram</option>
            </select>
          </Field>
          <Field label="WhatsApp number" hint="For WhatsApp: with country code, e.g. +234 803 000 0000."><input name="whatsapp_number" defaultValue={dest.whatsapp_number ?? ''} className={inputClass} /></Field>
          <Field label="Web or Instagram address" hint="For a web page or Instagram."><input name="url" type="url" placeholder="https://" defaultValue={dest.url ?? ''} className={inputClass} /></Field>
          <Field label="First message, already typed for them (optional)"><input name="prefilled_message" maxLength={300} placeholder="Hi, I saw your ad. Is the 500ml still available?" defaultValue={dest.prefilled_message ?? ''} className={inputClass} /></Field>
          <Field label="Tone">
            <select name="tone" defaultValue={i.tone ?? 'direct'} className={inputClass}><option value="direct">Direct</option><option value="warm">Warm</option><option value="premium">Premium</option><option value="urgent">Urgent</option></select>
          </Field>
          <Field label="Start from the hooks you starred in" hint="Optional: your best hooks become the first headlines.">
            <select name="campaign_id" defaultValue={i.campaign_id ?? ''} className={inputClass}>
              <option value="">No campaign</option>
              {campaigns.map((c) => <option key={c.id} value={c.id} disabled={!c.starred}>{c.label}{c.starred ? ` (${c.starred} starred)` : ' (no starred hooks yet)'}</option>)}
            </select>
          </Field>
          <div className="md:col-span-2"><Button type="submit">Write the brief</Button></div>
        </form>
      </Card>

      {bannerPending && <AutoRefresh every={5000} />}
      {bannersSent && <Notice tone="good">Craft is making your banners. They appear below in a minute or two.</Notice>}
      {b && (
        <>
          <Card>
            <h3 className="font-semibold text-white">Make the banners</h3>
            <p className="mt-1 text-sm text-muted">Craft makes every banner size from one photo, with your headline, button and logo added cleanly (no AI-garbled text), each small enough to load fast on mobile data. Add your logo and product photos in a campaign's “Pictures and videos” page first for the best result.</p>
            <form action={makeBannersAction} className="mt-4 grid gap-3 md:grid-cols-3">
              <input type="hidden" name="brief_id" value={saved!.id} />
              <Field label="Headline on the banner"><input name="headline" required maxLength={90} defaultValue={b.copy.headlines[0] ?? ''} className={inputClass} /></Field>
              <Field label="Button"><input name="cta" required maxLength={24} defaultValue={b.copy.ctas[0] ?? 'Chat on WhatsApp'} className={inputClass} /></Field>
              <Field label="Photo">
                <select name="source_creative_id" className={inputClass}>
                  <option value="">Make a new photo for these banners</option>
                  {kept.map((k, i) => <option key={k.id} value={k.id}>Use a picture you kept ({i + 1})</option>)}
                </select>
              </Field>
              <div className="md:col-span-3"><Button type="submit">Make banners</Button></div>
            </form>
            {sets.map((x) => (
              <div key={x.id} className="mt-5 border-t border-line pt-4">
                <p className="text-sm text-white">{x.headline} <span className="text-muted">· {x.at}</span></p>
                {x.status === 'ready' ? (
                  <>
                    {x.review?.summary && <p className="text-xs text-muted">{x.review.summary}</p>}
                    <div className="mt-3 flex flex-wrap items-start gap-3">
                      {BANNER_SIZES.map((size) => (
                        <a key={size} href={`/api/web-banners/${x.id}/${size}?download=1`} className="text-center text-xs text-muted hover:text-white">
                          <img src={`/api/web-banners/${x.id}/${size}`} alt={`Banner ${size}`} style={{ width: Math.min(Number(size.split('x')[0]), 300) }} className="rounded border border-line" />
                          <span className="mt-1 block">{size} · download</span>
                        </a>
                      ))}
                    </div>
                  </>
                ) : <p className="mt-2 text-sm text-muted">{x.status === 'failed' ? `Could not make these: ${x.error}` : 'Making the banners…'}</p>}
              </div>
            ))}
          </Card>

          <Card>
            <div className="font-mono text-xs uppercase tracking-wider text-faint">{b.businessName} · made {saved!.created_at}</div>
            <h2 className="mt-1 font-display text-xl font-bold text-white">{b.recommendedFormat.label}</h2>
            <p className="mt-1 text-sm text-zinc-300">{b.recommendedFormat.why}</p>
            <p className="mt-1 text-sm text-muted">Expect a click rate of {b.recommendedFormat.expectedCtrRange}. Make new versions every {b.refreshCadenceWeeks} weeks.</p>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            {([['Headlines', b.copy.headlines], ['Second lines', b.copy.subheads], ['Buttons', b.copy.ctas]] as const).map(([title, list]) => (
              <Card key={title}>
                <h3 className="font-semibold text-white">{title}</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {(list as string[]).map((t) => <li key={t} className="flex items-start justify-between gap-2 text-zinc-200"><span>{t}</span><CopyButton text={t} /></li>)}
                </ul>
              </Card>
            ))}
          </div>
          <Card><h3 className="font-semibold text-white">Rules for the words</h3><Bullets items={b.copy.rules} /></Card>

          <Card>
            <h3 className="font-semibold text-white">Where a tap goes</h3>
            {b.destination.resolvedUrl
              ? <div className="mt-2 flex flex-wrap items-center gap-3 break-all font-mono text-sm text-brand-light">{b.destination.resolvedUrl}<CopyButton text={b.destination.resolvedUrl} /></div>
              : <p className="mt-2 text-sm text-warn">No link yet: add the number or address above.</p>}
            <p className="mt-2 text-sm text-muted">{b.destination.why} {b.destination.testInstruction}</p>
          </Card>

          <Card className="overflow-x-auto">
            <h3 className="font-semibold text-white">Sizes to make</h3>
            <p className="text-sm text-muted">Keep each file under {kb(b.weightBudget.nigeriaTargetBytes)} (Google refuses anything over {kb(b.weightBudget.googleHardLimitBytes)}). {b.weightBudget.why}</p>
            <table className="mt-3 w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Size</th><th className="py-2 pr-3 font-medium">Name</th><th className="py-2 pr-3 font-medium">Where it shows</th><th className="py-2 font-medium">Priority</th></tr></thead>
              <tbody className="divide-y divide-line">
                {b.sizes.map((z: any) => <tr key={z.size}><td className="py-2 pr-3 font-mono text-white">{z.size}</td><td className="py-2 pr-3">{z.name}</td><td className="py-2 pr-3 text-muted">{z.where}</td><td className="py-2"><Pill tone={z.priority === 1 ? 'brand' : 'neutral'}>{z.priority === 1 ? 'make first' : `priority ${z.priority}`}</Pill></td></tr>)}
              </tbody>
            </table>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            <Card><h3 className="font-semibold text-white">Design direction</h3><Bullets items={b.designDirection} /></Card>
            <Card><h3 className="font-semibold text-white">Don’t</h3><Bullets items={b.mustNotDo} /></Card>
            <Card><h3 className="font-semibold text-white">Before you hand it over</h3><Bullets items={b.productionChecklist} /></Card>
          </div>
        </>
      )}
    </Page>
  );
}
