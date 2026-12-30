import { AiNotSetUp, gatewayFromEnv } from '../../../../core/ai/providers.ts';
import { CapReached } from '../../../../core/ai/gateway.ts';
import { LibraryError, parseAdLink, saveLibraryAd, type Platform } from '../../../../core/library/ads.ts';
import { analyzeLibraryAd } from '../../../../core/library/analyze.ts';
import { currentSession, db, learningDb } from '../../../../web/server.ts';

/**
 * Saves a Nigerian ad from the back office: its library link, words, dates and an optional screenshot, then breaks
 * it down with the AI. A route rather than a server action: screenshots can pass the 1 MB server-action limit.
 */
export async function POST(req: Request) {
  const s = await currentSession();
  if (!s?.isAdmin) return new Response('Back office only.', { status: 403 });
  const back = (params: Record<string, string>) => Response.redirect(new URL(`/admin/ad-library?${new URLSearchParams(params)}`, req.url), 303);
  const f = await req.formData();
  const str = (k: string) => String(f.get(k) ?? '').trim();
  try {
    const link = parseAdLink(str('link'));
    const platform = (str('platform') || link.platform) as Platform;
    const file = f.get('screenshot');
    const screenshot = file instanceof File && file.size > 0 ? { data: Buffer.from(await file.arrayBuffer()), type: file.type } : null;
    const running = str('still_running') === 'on';
    const d = await learningDb();
    const { id, created } = await saveLibraryAd(d, {
      source: 'manual', platform, externalId: link.externalId, url: link.url, market: 'NG',
      advertiser: str('advertiser'), businessType: str('business_type') || null, format: str('format') || null,
      adText: str('ad_text'), headline: str('headline'), callToAction: str('call_to_action'),
      startedOn: str('started_on') || null, lastSeenRunning: running ? new Date().toISOString().slice(0, 10) : null, notes: str('notes'),
      screenshot, addedBy: s.email ?? s.userId,
    });
    let note = created ? 'Ad saved' : 'Ad updated';
    if (str('ad_text') || str('headline')) {
      try {
        await analyzeLibraryAd(d, await gatewayFromEnv(await db()), id);
        note += ' and broken down';
      } catch (err) {
        if (!(err instanceof AiNotSetUp || err instanceof CapReached || err instanceof LibraryError)) throw err;
        note += `; the breakdown did not run: ${err.message}`;
      }
    }
    return back({ ok: note, view: 'nigerian' });
  } catch (err) {
    if (err instanceof LibraryError) return back({ error: err.message });
    throw err;
  }
}
