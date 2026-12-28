import { NextResponse } from 'next/server';
import { CONN_PLATFORMS, type ConnPlatform } from '../../../../../services/connections/connections.ts';
import { connections } from '../../../../../core/services.ts';
import { platform as ready, requireOwner } from '../../../../../web/server.ts';

/** Sends the logged-in owner to Meta's, TikTok's or Google's own sign-in page (started by the connections service). */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const s = await requireOwner();
  await ready();
  const { platform } = await params;
  const back = new URL('/connections', req.url);
  if (!CONN_PLATFORMS.includes(platform as ConnPlatform)) return NextResponse.redirect(back);
  try {
    // ?return=interview: come back to the interview after signing in (only pages on a fixed list are allowed).
    const ret = new URL(req.url).searchParams.get('return');
    return NextResponse.redirect(await connections().start(s.clientId, platform as ConnPlatform, ret ? `/${ret}` : null));
  } catch (err) {
    back.searchParams.set('error', err instanceof Error && !/^Something/.test(err.message) ? err.message : 'Could not start the connection. Please try again.');
    return NextResponse.redirect(back);
  }
}
