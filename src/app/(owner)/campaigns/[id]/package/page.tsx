import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CopyButton } from '../../../../../web/components/client.tsx';
import { ButtonLink, Card, Notice, Page, Pill } from '../../../../../web/components/ui.tsx';
import { asOwner, naira, requireOwner } from '../../../../../web/server.ts';

const YT_FORMAT: Record<string, string> = { skippable_in_stream: 'Skippable in-stream (before other videos; skip after 5 seconds, 16:9)', shorts: 'YouTube Shorts (vertical 9:16, under 60 seconds)', in_feed: 'In-feed (thumbnail and text in search and recommendations)' };
const PLATFORM_LABEL: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };

function Block({ label, text, children }: { label: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
        <CopyButton text={text} />
      </div>
      {children ?? <p className="mt-1.5 whitespace-pre-wrap">{text}</p>}
    </div>
  );
}

export default async function PackagePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireOwner();
  const { id } = await params;
  const out = await asOwner(s, 'get_campaign_package', { campaign_id: id });
  if (!out.ok) redirect(`/campaigns/${id}`);
  const pkg = (out as { result: any }).result;
  const ads: any[] = pkg.copy_and_briefs.ads;
  const tp = pkg.tracking_plan;
  const flagged = ads.filter((a) => a.policy_flags?.length).length;

  return (
    <Page title="Your campaign package" width="max-w-4xl"
      lead="Everything you need to publish, in one place. Every block has a copy button for pasting straight into each platform's ads manager.">
      <div className="flex flex-wrap gap-3">
        <a href={`/api/campaigns/${id}/pdf`} className="inline-flex items-center rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-zinc-200">Download PDF</a>
        <ButtonLink href={`/campaigns/${id}/studio`} variant="secondary">Make pictures and videos</ButtonLink>
        <ButtonLink href={`/campaigns/${id}/publish`} variant="secondary">Publish to your ad account</ButtonLink>
        <ButtonLink href="/ad-account" variant="secondary">Set up your ad account</ButtonLink>
        <ButtonLink href="/publish-guide" variant="secondary">How to publish</ButtonLink>
      </div>
      {flagged > 0 && <Notice tone="warn">{flagged} ad{flagged > 1 ? 's have' : ' has'} wording the platform often rejects. It is marked below with a suggested fix — change it before you publish.</Notice>}

      <Card>
        <h2 className="text-lg font-semibold">Offer</h2>
        <div className="mt-3 space-y-2">
          <Block label="Offer" text={`${pkg.offer.title} — ${naira(pkg.offer.price_ngn)}\n${pkg.offer.what_customer_gets}`} />
          <p className="text-sm text-muted">You keep {naira(pkg.offer.numbers.margin_ngn)} per sale. Pay no more than {naira(pkg.offer.numbers.max_cost_per_customer_ngn)} per customer; aim for {naira(pkg.offer.numbers.target_cost_per_customer_ngn)}.</p>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Angles</h2>
        <ul className="mt-3 space-y-2">
          {pkg.angles.map((a: any) => <li key={a.id}><span className="font-medium">{a.title}.</span> <span className="text-muted">{a.description}</span></li>)}
        </ul>
      </Card>

      {pkg.hooks.map((h: any) => (
        <Card key={h.id}>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Hook</p>
          <h2 className="mt-1 text-xl font-semibold">{h.text}</h2>
          <div className="mt-4 space-y-6">
            {ads.filter((a) => a.hook_id === h.id).map((a) => (
              <section key={a.platform} className="space-y-2">
                <h3 className="flex items-center gap-2 font-semibold">{PLATFORM_LABEL[a.platform] ?? a.platform}{a.policy_flags?.length ? <Pill tone="warn">Check wording</Pill> : null}</h3>
                {a.policy_flags?.map((f: any) => (
                  <Notice key={f.rule_id} tone="warn"><strong>&ldquo;{f.matched}&rdquo;</strong> — {f.reason} {f.suggestion}</Notice>
                ))}
                <Block label={a.platform === 'tiktok' ? 'Ad caption' : a.platform === 'youtube' ? 'Video description' : 'Primary text'} text={a.primary_text} />
                {a.platform !== 'youtube' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {a.headline && a.platform !== 'tiktok' && <Block label="Headline" text={a.headline} />}
                    {a.call_to_action && <Block label={a.platform === 'tiktok' ? 'Button (pick the closest in TikTok)' : 'Call to action'} text={a.call_to_action} />}
                  </div>
                )}
                {a.tiktok && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Block label="Display name (max 20 characters)" text={a.tiktok.display_name} />
                    <Block label="Spark Ads?" text={a.tiktok.spark_ads} />
                  </div>
                )}
                {a.youtube && (
                  <>
                    <p className="text-sm text-muted">Format: <span className="text-ink">{YT_FORMAT[a.youtube.format] ?? a.youtube.format}</span>. Upload the video to your YouTube channel (public or unlisted) first.</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Block label="Headlines (max 40 characters)" text={a.youtube.headlines.join('\n')} />
                      <Block label="Long headlines (max 90)" text={a.youtube.long_headlines.join('\n')} />
                      <Block label="Descriptions (max 90)" text={a.youtube.descriptions.join('\n')} />
                      <Block label="Business name (max 25)" text={a.youtube.business_name} />
                    </div>
                  </>
                )}
                <Block label="Video script" text={a.video_script.map((l: any) => `${l.time}  ${l.spoken}${l.on_screen ? `  [${l.on_screen}]` : ''}`).join('\n')}>
                  <table className="mt-2 w-full text-sm">
                    <tbody className="divide-y divide-line">
                      {a.video_script.map((l: any, i: number) => (
                        <tr key={i}><td className="w-16 py-1.5 pr-3 align-top tabular-nums text-muted">{l.time}</td><td className="py-1.5 pr-3 align-top">{l.spoken}</td><td className="py-1.5 align-top text-muted">{l.on_screen}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </Block>
                <Block label="Shot list" text={a.shot_list.map((x: string, i: number) => `${i + 1}. ${x}`).join('\n')}>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-5">{a.shot_list.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol>
                </Block>
              </section>
            ))}
          </div>
        </Card>
      ))}

      <Card>
        <h2 className="text-lg font-semibold">Tracking plan</h2>
        <div className="mt-3 space-y-2">
          <Block label="What counts as a result" text={tp.conversion} />
          <Block label={tp.other_platforms?.length ? 'Objective to choose (Meta Ads Manager)' : 'Objective to choose in Ads Manager'} text={tp.objective} />
          <Block label="Set-up steps" text={tp.steps.map((x: string, i: number) => `${i + 1}. ${x}`).join('\n')}>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5">{tp.steps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol>
          </Block>
          {tp.link_tags && <Block label="Link tags" text={tp.link_tags} />}
          <Block label="Recording sales" text={tp.record_sales} />
          <Block label="Reading your results" text={tp.how_to_read_results} />
        </div>
        {tp.other_platforms?.map((o: any) => (
          <div key={o.platform} className="mt-5 space-y-2 border-t border-line pt-4">
            <h3 className="font-semibold">{PLATFORM_LABEL[o.platform] ?? o.platform}</h3>
            <Block label="Objective to choose" text={o.objective} />
            <Block label="Set-up steps" text={o.steps.map((x: string, i: number) => `${i + 1}. ${x}`).join('\n')}>
              <ol className="mt-1.5 list-decimal space-y-1 pl-5">{o.steps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol>
            </Block>
          </div>
        ))}
      </Card>
      <p className="text-sm text-muted"><Link href="/dashboard" className="hover:underline">Back to dashboard</Link></p>
    </Page>
  );
}
