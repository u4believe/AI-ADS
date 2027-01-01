import { after } from 'next/server';
import { flushActivity, recordActivity } from '../../../../core/activity.ts';
import { flushStats } from '../../../../platform/observe.ts';
import { currentSession, db } from '../../../../web/server.ts';

/**
 * The web app's page views: which page (ids removed), how long it took to load, and the signed-in owner if there is
 * one. Nothing else: no IP address, no device details. Answers 204 whatever happens, so it never gets in the way.
 */
export async function POST(req: Request) {
  try {
    const raw = await req.text();
    if (raw.length > 2000) return new Response(null, { status: 204 });
    const b = JSON.parse(raw) as { screen?: string; ms?: number };
    const s = await currentSession().catch(() => null);
    recordActivity({ client: 'web', screen: String(b.screen ?? '/'), status: 200, ms: Number.isFinite(b.ms) ? Math.min(Number(b.ms), 120_000) : 0, userId: s?.userId, businessId: s?.clientId });
    // Vercel pauses a copy between requests, so the once-a-minute save may never come: save now, after answering.
    if (process.env.VERCEL) after(async () => { const d = await db(); await Promise.all([flushActivity(d), flushStats(d)]); });
  } catch { /* a malformed beacon is ignored */ }
  return new Response(null, { status: 204 });
}
