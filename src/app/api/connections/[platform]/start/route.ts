import { NextResponse } from 'next/server';
import { CONN_PLATFORMS, ConnectionError, startConnection, type ConnPlatform } from '../../../../../core/connections.ts';
import { db, requireOwner } from '../../../../../web/server.ts';

/** Sends the logged-in owner to TikTok's or Google's own sign-in page. */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const s = await requireOwner();
  const { platform } = await params;
  const back = new URL('/connections', req.url);
  if (!CONN_PLATFORMS.includes(platform as ConnPlatform)) return NextResponse.redirect(back);
  try {
    // ?return=interview: come back to the interview after signing in (only pages on a fixed list are allowed).
    const ret = new URL(req.url).searchParams.get('return');
    return NextResponse.redirect(await startConnection(await db(), s.clientId, platform as ConnPlatform, ret ? `/${ret}` : null));
  } catch (err) {
    back.searchParams.set('error', err instanceof ConnectionError ? err.message : 'Could not start the connection. Please try again.');
    return NextResponse.redirect(back);
  }
}
