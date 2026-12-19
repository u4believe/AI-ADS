import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MAX_ASSETS, preferenceNotes } from '../../../../../core/creative.ts';
import { decideCreativeAction, deleteAssetAction, makeImagesAction, makeVideoAction } from '../../../../../web/actions.ts';
import { AutoRefresh } from '../../../../../web/components/client.tsx';
import { Button, Card, ErrorFromQuery, inputClass, Notice, Page, Pill } from '../../../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../../../web/server.ts';

const PLATFORM: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };
const KIND: Record<string, string> = { logo: 'Logo', product: 'Product photo', screenshot: 'Screenshot', other: 'Other' };
const small = `${inputClass.replace('w-full ', '')} w-full py-2 text-sm`;

/** Pictures and short videos for each ad, made from its shot list and the owner's own reference pictures. */
export default async function Studio({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; uploaded?: string }> }) {
  const s = await requireOwner();
  const [{ id }, { error, uploaded }] = await Promise.all([params, searchParams]);
  const d = await db();
  const campaign = await d.one<{ copy_and_briefs: any }>('SELECT copy_and_briefs FROM campaigns WHERE id = ? AND client_id = ?', [id, s.clientId]);
  if (!campaign) notFound();
  const ads: any[] = campaign.copy_and_briefs?.ads ?? [];
  const hooks = new Map((await d.all<{ id: string; text: string }>('SELECT id, text FROM hooks WHERE campaign_id = ?', [id])).map((h) => [h.id, h.text]));
  const [assets, creatives, notes] = await Promise.all([
    d.all<{ id: number; kind: string; name: string | null }>('SELECT id, kind, name FROM brand_assets WHERE client_id = ? ORDER BY created_at DESC', [s.clientId]),
    d.all<any>(`SELECT id, hook_id, platform, kind, status, review, decision, error, source_creative_id, mime FROM creatives WHERE campaign_id = ? AND client_id = ? ORDER BY created_at`, [id, s.clientId]),
    preferenceNotes(d, s.clientId),
  ]);
  const pending = creatives.some((c) => ['queued', 'working', 'rendering'].includes(c.status));

  return (
    <Page title="Pictures and videos" width="max-w-5xl"
      lead="Craft makes pictures and short videos for each ad from its shot list, using your own logo and product photos so they look like your business — and like a real photo, not AI. Check each one: what you keep teaches Craft what you like.">
      {pending && <AutoRefresh every={5000} />}
      <ErrorFromQuery error={error} />
      {uploaded && <Notice tone="good">Saved. Craft uses these pictures for every ad.</Notice>}

      <Card>
        <h2 className="font-semibold">Your pictures</h2>
        <p className="mt-1 text-sm text-muted">Add your logo, clear photos of the product, and any screenshots you want used (a menu, a website page, a review). The better these are, the more the results look like your real business. Up to {MAX_ASSETS}.</p>
        <form action="/api/creative/assets" method="post" encType="multipart/form-data" className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="campaign_id" value={id} />
          <label className="text-sm"><span className="text-muted">What they are</span>
            <select name="kind" className={`${small} mt-1`}>{Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <input type="file" name="files" accept="image/png,image/jpeg,image/webp" multiple required className="text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-4 file:py-2 file:text-sm file:text-white" />
          <Button type="submit" variant="secondary">Upload</Button>
        </form>
        {assets.length > 0 && (
          <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-6">
            {assets.map((a) => (
              <li key={a.id} className="space-y-1">
                <img src={`/api/creative/assets/${a.id}`} alt={a.name ?? KIND[a.kind]} className="aspect-square w-full rounded-lg border border-line object-cover" />
                <div className="flex items-center justify-between gap-1 text-xs text-muted"><span className="truncate">{KIND[a.kind]}</span>
                  <form action={deleteAssetAction}><input type="hidden" name="asset_id" value={a.id} /><input type="hidden" name="campaign_id" value={id} /><button className="hover:text-bad">Remove</button></form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {notes && (
        <Card>
          <h2 className="font-semibold">What Craft has learned you like</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{notes}</p>
        </Card>
      )}

      {!ads.length && <Notice>Your ads are not written yet. Finish the campaign first, then come back here.</Notice>}
      {ads.map((ad) => {
        const mine = creatives.filter((c) => c.hook_id === ad.hook_id && c.platform === ad.platform);
        return (
          <Card key={`${ad.hook_id}-${ad.platform}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wider text-faint">{PLATFORM[ad.platform] ?? ad.platform}</p>
                <h3 className="mt-1 font-semibold">{hooks.get(ad.hook_id) ?? ad.video_script?.[0]?.spoken}</h3>
                <p className="mt-1 text-xs text-muted">Shot list: {ad.shot_list.slice(0, 2).join(' · ')}{ad.shot_list.length > 2 ? ' …' : ''}</p>
              </div>
              <form action={makeImagesAction}>
                <input type="hidden" name="campaign_id" value={id} /><input type="hidden" name="hook_id" value={ad.hook_id} /><input type="hidden" name="platform" value={ad.platform} />
                <Button type="submit">{mine.length ? 'Make 2 more pictures' : 'Make 2 pictures'}</Button>
              </form>
            </div>
            {mine.length > 0 && (
              <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {mine.map((c) => (
                  <li key={c.id} className="rounded-xl border border-line p-3">
                    <div className="flex items-center justify-between text-xs text-muted">
                      <span>{c.kind === 'video' ? 'Video' : 'Picture'}</span>
                      {c.decision && <Pill tone={c.decision === 'accepted' ? 'brand' : 'neutral'}>{c.decision === 'accepted' ? 'kept' : 'rejected'}</Pill>}
                    </div>
                    {c.status === 'ready'
                      ? (c.mime?.startsWith('video/')
                        ? <video src={`/api/creative/media/${c.id}`} controls playsInline className="mt-2 w-full rounded-lg" />
                        : <img src={`/api/creative/media/${c.id}`} alt="Generated for this ad" className="mt-2 w-full rounded-lg" />)
                      : <div className="mt-2 flex aspect-[4/5] items-center justify-center rounded-lg bg-white/[0.04] p-4 text-center text-sm text-muted">
                          {c.status === 'failed' ? `Could not make this: ${c.error ?? 'unknown error'}` : c.status === 'rendering' ? 'Rendering the video… this can take a few minutes.' : 'Making it…'}
                        </div>}
                    {c.review && <p className="mt-2 text-xs text-muted">{c.review.summary} <span className="text-faint">Looks real: {c.review.natural}/10</span></p>}
                    {c.status === 'ready' && (
                      <div className="mt-3 space-y-2">
                        {!c.decision && (
                          <form action={decideCreativeAction} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="creative_id" value={c.id} /><input type="hidden" name="campaign_id" value={id} />
                            <input name="reason" placeholder="Why? (optional)" maxLength={300} className={`${small} min-w-0 flex-1`} />
                            <Button type="submit" name="decision" value="accepted">Keep</Button>
                            <Button type="submit" name="decision" value="rejected" variant="secondary">Reject</Button>
                          </form>
                        )}
                        <div className="flex flex-wrap gap-3 text-sm">
                          <a href={`/api/creative/media/${c.id}?download=1`} className="text-brand hover:underline">Download</a>
                          {c.kind === 'image' && (
                            <form action={makeVideoAction}><input type="hidden" name="creative_id" value={c.id} /><input type="hidden" name="campaign_id" value={id} />
                              <button className="text-brand hover:underline">Make a video from this</button></form>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );
      })}
      <p className="text-sm text-muted"><Link href={`/campaigns/${id}/package`} className="hover:underline">Back to your package</Link></p>
    </Page>
  );
}
