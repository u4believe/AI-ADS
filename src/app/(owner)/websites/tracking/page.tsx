import { websiteTrackingAction } from '../../../../web/actions.ts';
import { CopyButton } from '../../../../web/components/client.tsx';
import { Bullets, Steps } from '../../../../web/components/websites.tsx';
import { Button, Card, ErrorFromQuery, Field, inputClass, Notice, Page } from '../../../../web/components/ui.tsx';
import { latestWork } from '../../../../core/openweb/store.ts';
import { SIZES } from '../../../../core/openweb/data.ts';
import { db, requireOwner } from '../../../../web/server.ts';

/** Step 4: a tagged link per site, size and week, the ad tag to give the publisher, and the Google Analytics setup. */
export default async function Tracking({ searchParams }: { searchParams: Promise<{ id?: string; error?: string }> }) {
  const s = await requireOwner();
  const { id, error } = await searchParams;
  const d = await db();
  const [saved, sites] = await Promise.all([
    latestWork(d, s.clientId, 'tracking_plan', Number(id) || undefined),
    d.all<{ domain: string }>("SELECT DISTINCT domain FROM site_reports WHERE client_id = ? AND verdict NOT IN ('cannot_buy', 'avoid') ORDER BY domain", [s.clientId]),
  ]);
  const t = saved?.output;
  const i = saved?.input ?? {};
  const chosenSites = new Set<string>((i.placements ?? []).map((p: any) => p.site));
  const chosenSizes = new Set<string>((i.placements ?? []).map((p: any) => p.size));
  const tagged = (t?.placements ?? []) as { site: string; size: string; week: string; trackedUrl: string }[];

  return (
    <Page title="Tracking" width="max-w-5xl"
      lead="So you count the views, clicks and sales yourself, instead of trusting the website’s numbers. Craft makes a separate link for every site, size and week, the ad tag your publisher installs, and the Google Analytics events to set up.">
      <Steps current="/websites/tracking" />
      <ErrorFromQuery error={error} />
      <Card>
        <form action={websiteTrackingAction} className="grid gap-4">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Campaign name"><input name="campaign_name" required maxLength={120} placeholder="e.g. Shea December" defaultValue={i.campaign_name ?? ''} className={inputClass} /></Field>
            <Field label="Where the ads send people" hint="A web page or your wa.me link from the brief."><input name="destination_url" type="url" required placeholder="https://" defaultValue={i.destination_url ?? ''} className={inputClass} /></Field>
            <Field label="Google Analytics ID (optional)" hint="Starts with G-"><input name="ga4_measurement_id" placeholder="G-XXXXXXX" defaultValue={i.ga4_measurement_id ?? ''} className={inputClass} /></Field>
          </div>
          <fieldset>
            <legend className="text-sm font-medium text-white">Sites</legend>
            {sites.length ? (
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {sites.map((x) => <label key={x.domain} className="flex items-center gap-2 text-zinc-200"><input type="checkbox" name="sites" value={x.domain} defaultChecked={chosenSites.has(x.domain)} />{x.domain}</label>)}
              </div>
            ) : <p className="mt-2 text-sm text-muted">Check a site first, under “Check sites”. Sites Craft advised against are left out.</p>}
          </fieldset>
          <fieldset>
            <legend className="text-sm font-medium text-white">Banner sizes</legend>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {SIZES.map(({ size, name }) => <label key={size} className="flex items-center gap-2 text-zinc-200"><input type="checkbox" name="sizes" value={size} defaultChecked={chosenSizes.size ? chosenSizes.has(size) : ['300x250', '320x50'].includes(size)} /><span className="font-mono">{size}</span><span className="text-muted">{name}</span></label>)}
            </div>
          </fieldset>
          <div><Button type="submit" disabled={!sites.length}>Make the links</Button></div>
        </form>
      </Card>

      {t && (
        <>
          <Card className="overflow-x-auto">
            <h3 className="font-semibold text-white">Your links ({tagged.length})</h3>
            <p className="text-sm text-muted">Give each website the link for its own size. A new week gets new links, so you can compare week by week.</p>
            <table className="mt-3 w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs uppercase text-muted"><tr><th className="py-2 pr-3 font-medium">Site</th><th className="py-2 pr-3 font-medium">Size</th><th className="py-2 pr-3 font-medium">Week</th><th className="py-2 font-medium">Link</th></tr></thead>
              <tbody className="divide-y divide-line">
                {tagged.map((p) => (
                  <tr key={p.trackedUrl}><td className="py-2 pr-3 text-white">{p.site}</td><td className="py-2 pr-3 font-mono">{p.size}</td><td className="py-2 pr-3 text-muted">{p.week}</td>
                    <td className="py-2"><div className="flex items-center gap-2"><span className="max-w-[420px] truncate font-mono text-xs text-zinc-300">{p.trackedUrl}</span><CopyButton text={p.trackedUrl} /></div></td></tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <h3 className="font-semibold text-white">The ad tag (for the publisher)</h3>
              <p className="mt-2 text-sm text-zinc-300">{t.adServer.recommendation}</p>
              <p className="mt-2 text-sm text-muted">{t.adServer.whyNotAnImage}</p>
              <Bullets items={t.adServer.instructions} />
            </Card>
            <Card>
              <h3 className="font-semibold text-white">Google Analytics{t.ga4.measurementId ? ` (${t.ga4.measurementId})` : ''}</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {[...t.ga4.conversionEvents.map((e: any) => ({ name: e.name, text: e.trigger, tag: 'result' })), ...t.ga4.engagementEvents.map((e: any) => ({ name: e.name, text: `${e.trigger} — ${e.why}`, tag: 'real person?' }))].map((e) => (
                  <li key={e.name}><span className="font-mono text-brand-light">{e.name}</span> <span className="text-xs text-faint">{e.tag}</span><div className="text-zinc-300">{e.text}</div></li>
                ))}
              </ul>
              <Bullets items={t.ga4.instructions} className="text-muted" />
            </Card>
            <Card>
              <h3 className="font-semibold text-white">Every week, compare</h3>
              <Bullets items={t.weeklyReviewQuery.compare} />
              <p className="mt-2 text-sm text-muted">{t.weeklyReviewQuery.divergenceRule}</p>
            </Card>
            <Card>
              <h3 className="font-semibold text-white">Who does what</h3>
              <p className="mt-2 text-xs uppercase tracking-wider text-faint">Craft</p><Bullets items={t.ownedBy.craft} />
              <p className="mt-3 text-xs uppercase tracking-wider text-faint">You</p><Bullets items={t.ownedBy.advertiser} />
              <p className="mt-3 text-xs uppercase tracking-wider text-faint">The website</p><Bullets items={t.ownedBy.publisher} />
            </Card>
          </div>
          <Notice>Once the ads run, enter the numbers each week under <a className="underline" href="/websites/audit">Weekly check</a>.</Notice>
        </>
      )}
    </Page>
  );
}
