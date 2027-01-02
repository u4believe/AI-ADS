import { makeBannersAction, removeGraphicAction, websiteCreativeAction } from '../../../../web/actions.ts';
import { BANNER_SIZES } from '../../../../services/media/banners.ts';
import { cleanDesign, DEFAULT_DESIGN, DESIGN_FOR_TONE } from '../../../../services/media/design.ts';
import { media } from '../../../../core/services.ts';
import { AutoRefresh, CopyButton } from '../../../../web/components/client.tsx';
import { BannerDesigner } from '../../../../web/components/banner-designer.tsx';
import { DestinationFields } from '../../../../web/components/destination.tsx';
import { Bullets, Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page, Pill } from '../../../../web/components/ui.tsx';
import { latestWork } from '../../../../core/openweb/store.ts';
import { db, requireOwner } from '../../../../web/server.ts';

/** Each way of speaking, with an example, so the choice explains itself. */
const TONES = {
  direct: 'Straight to the point: “Order yours today”', warm: 'Friendly: “You’ll love this”',
  premium: 'Classy: “Done properly”', urgent: 'Hurry up: “Don’t wait”',
};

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
  const [sets, kept, graphics] = await Promise.all([
    media().bannerSets(s.clientId).then((list) => list.slice(0, 6).map((x) => ({ ...x, at: new Date(x.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) }))),
    media().creatives(s.clientId, { kind: 'image', ready: true, accepted: true }).then((list) => list.slice(0, 12)),
    media().assets(s.clientId).then((list) => list.filter((a) => a.kind === 'graphic').map(({ id, name }) => ({ id, name }))),
  ]);
  const photos = [
    { value: '', label: 'A new photo', src: '/banner/sample.jpg' },
    ...sets.filter((x) => x.status === 'ready').map((x) => ({ value: `set:${x.id}`, label: `From ${x.at}`, src: `/api/web-banners/${x.id}/google_square` })),
    ...kept.map((k, n) => ({ value: `kept:${k.id}`, label: `Kept picture ${n + 1}`, src: `/api/creative/media/${k.id}` })),
  ];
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
          <Field label="How the ad should sound" hint="Changes the headline ideas and the look Craft suggests first.">
            <select name="tone" defaultValue={i.tone ?? 'direct'} className={inputClass}>{Object.entries(TONES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </Field>
          <DestinationFields key={saved?.id ?? 'new'} initial={dest} />
          <Field label="Start from the hooks you starred in" hint="Optional: your best hooks become the first headlines.">
            <select name="campaign_id" defaultValue={i.campaign_id ?? ''} className={inputClass}>
              <option value="">No campaign</option>
              {campaigns.map((c) => <option key={c.id} value={c.id} disabled={!c.starred}>{c.label}{c.starred ? ` (${c.starred} starred)` : ' (no starred hooks yet)'}</option>)}
            </select>
          </Field>
          <div className="md:col-span-2"><Button type="submit" busy="Writing your brief…">Write the brief</Button></div>
        </form>
      </Card>

      {bannerPending && <AutoRefresh every={5000} />}
      {bannersSent && <Notice tone="good">Craft is making your banners. They appear below in a minute or two.</Notice>}
      {b && (
        <>
          <Card>
            <h3 id="banners" className="scroll-mt-6 font-semibold text-ink">Design your banners</h3>
            <p className="mt-1 text-sm text-muted">Pick a look and make it yours. What you see is what you get, in every size, light enough to load fast on mobile data. Your logo is added by itself once you upload it in a campaign’s “Pictures and videos” page.</p>
            <BannerDesigner key={saved!.id} briefId={saved!.id} headlines={b.copy.headlines} ctas={b.copy.ctas} photos={photos} own={graphics} sizes={BANNER_SIZES} action={makeBannersAction} removeGraphic={removeGraphicAction}
              initial={cleanDesign({ ...DEFAULT_DESIGN, ...DESIGN_FOR_TONE[i.tone ?? 'direct'] })} />
            {sets.map((x) => (
              <div key={x.id} className="mt-5 border-t border-line pt-4">
                <p className="text-sm text-ink">{x.headline} <span className="text-muted">· {x.at}</span></p>
                {x.status === 'ready' ? (
                  <>
                    {x.review?.summary && <p className="text-xs text-muted">{x.review.summary}</p>}
                    {[x.sizes.filter((z) => BANNER_SIZES.includes(z)), x.sizes.filter((z) => z.endsWith('_animated'))].map((list, moving) => list.length > 0 && (
                      <div key={moving} className="mt-3">
                        {x.sizes.some((z) => z.endsWith('_animated')) && <p className="text-xs font-semibold text-ink">{moving ? 'Moving (GIF)' : 'Still (JPG)'}</p>}
                        <div className="mt-1.5 flex flex-wrap items-start gap-3">
                          {BANNER_SIZES.filter((z) => list.includes(moving ? `${z}_animated` : z)).map((size) => (
                            <a key={size} href={`/api/web-banners/${x.id}/${size}${moving ? '_animated' : ''}?download=1`} className="group text-center text-xs text-muted hover:text-ink">
                              <img src={`/api/web-banners/${x.id}/${size}${moving ? '_animated' : ''}`} alt={`Banner ${size}`} loading="lazy" style={{ width: Math.min(Number(size.split('x')[0]), 300) }} className="rounded border border-line transition group-hover:border-ink group-hover:shadow-lg" />
                              <span className="mt-1 block underline decoration-line-strong underline-offset-4 group-hover:decoration-ink">{size} · download</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    ))}
                  </>
                ) : <p className="mt-2 text-sm text-muted">{x.status === 'failed' ? `Could not make these: ${/tokens|schema|format/.test(x.error ?? '') ? 'something went wrong on our side. Please try again.' : x.error}` : 'Making the banners…'}</p>}
              </div>
            ))}
          </Card>

          <Card>
            <div className="font-mono text-xs uppercase tracking-wider text-faint">{b.businessName} · made {saved!.created_at}</div>
            <h2 className="mt-1 font-display text-xl font-bold text-ink">{b.recommendedFormat.label}</h2>
            <p className="mt-1 text-sm text-body">{b.recommendedFormat.why}</p>
            <p className="mt-1 text-sm text-muted">Expect a click rate of {b.recommendedFormat.expectedCtrRange}. Make new versions every {b.refreshCadenceWeeks} weeks.</p>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            {([['Headlines', b.copy.headlines], ['Second lines', b.copy.subheads], ['Buttons', b.copy.ctas]] as const).map(([title, list]) => (
              <Card key={title}>
                <h3 className="font-semibold text-ink">{title}</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {(list as string[]).map((t) => <li key={t} className="flex items-start justify-between gap-2 text-body"><span>{t}</span><CopyButton text={t} /></li>)}
                </ul>
              </Card>
            ))}
          </div>
          <Card><h3 className="font-semibold text-ink">Rules for the words</h3><Bullets items={b.copy.rules} /></Card>

          <Card>
            <h3 className="font-semibold text-ink">Where a tap goes</h3>
            {b.destination.resolvedUrl
              ? <div className="mt-2 flex flex-wrap items-center gap-3 break-all font-mono text-sm text-accent">{b.destination.resolvedUrl}<CopyButton text={b.destination.resolvedUrl} /></div>
              : <p className="mt-2 text-sm text-warn">No link yet: add the number or address above.</p>}
            <p className="mt-2 text-sm text-muted">{b.destination.why} {b.destination.testInstruction}</p>
          </Card>

          <Card className="overflow-x-auto">
            <h3 className="font-semibold text-ink">Sizes to make</h3>
            <p className="text-sm text-muted">Keep each file under {kb(b.weightBudget.nigeriaTargetBytes)} (Google refuses anything over {kb(b.weightBudget.googleHardLimitBytes)}). {b.weightBudget.why}</p>
            <table className="mt-3 w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Size</th><th className="py-2 pr-3 font-medium">Name</th><th className="py-2 pr-3 font-medium">Where it shows</th><th className="py-2 font-medium">Priority</th></tr></thead>
              <tbody className="divide-y divide-line">
                {b.sizes.map((z: any) => <tr key={z.size}><td className="py-2 pr-3 font-mono text-ink">{z.size}</td><td className="py-2 pr-3">{z.name}</td><td className="py-2 pr-3 text-muted">{z.where}</td><td className="py-2"><Pill tone={z.priority === 1 ? 'brand' : 'neutral'}>{z.priority === 1 ? 'make first' : `priority ${z.priority}`}</Pill></td></tr>)}
              </tbody>
            </table>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            <Card><h3 className="font-semibold text-ink">Design direction</h3><Bullets items={b.designDirection} /></Card>
            <Card><h3 className="font-semibold text-ink">Don’t</h3><Bullets items={b.mustNotDo} /></Card>
            <Card><h3 className="font-semibold text-ink">Before you hand it over</h3><Bullets items={b.productionChecklist} /></Card>
          </div>
        </>
      )}
    </Page>
  );
}
