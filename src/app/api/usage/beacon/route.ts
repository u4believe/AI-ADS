import { recordActivity } from '../../../../core/activity.ts';
import { currentSession } from '../../../../web/server.ts';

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
  } catch { /* a malformed beacon is ignored */ }
  return new Response(null, { status: 204 });
}
