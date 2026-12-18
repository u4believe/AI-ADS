import { NextResponse } from 'next/server';
import { CONN_LABEL, CONN_PLATFORMS, ConnectionError, finishConnection, type ConnPlatform } from '../../../../../core/connections.ts';
import { db, requireOwner } from '../../../../../web/server.ts';

/**
 * Where TikTok or Google sends the owner back after signing in. The sign-in is accepted only for the business that
 * started it (the one-time state), and only for the owner who is logged in now.
 */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const s = await requireOwner();
  const { platform } = await params;
  const url = new URL(req.url);
  const back = new URL('/connections', req.url);
  if (!CONN_PLATFORMS.includes(platform as ConnPlatform)) return NextResponse.redirect(back);
  const p = platform as ConnPlatform;
  // TikTok returns auth_code; Google returns code, or error when the owner said no.
  const code = url.searchParams.get('auth_code') ?? url.searchParams.get('code');
  const state = url.searchParams.get('state') ?? '';
  if (!code) {
    back.searchParams.set('error', url.searchParams.get('error') === 'access_denied' ? `${CONN_LABEL[p]} was not connected: access was not allowed.` : `${CONN_LABEL[p]} did not complete the sign-in. Please try again.`);
    return NextResponse.redirect(back);
  }
  try {
    await finishConnection(await db(), s.clientId, p, state, code);
    back.searchParams.set('connected', p);
  } catch (err) {
    console.error(`Connecting ${p} failed: ${err instanceof Error ? err.message : err}`);
    back.searchParams.set('error', err instanceof ConnectionError ? err.message : `${CONN_LABEL[p]} could not be connected just now. Please try again.`);
  }
  return NextResponse.redirect(back);
}
