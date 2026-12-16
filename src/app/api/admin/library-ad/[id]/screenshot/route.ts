import { currentSession, db } from '../../../../../../web/server.ts';

/** A saved ad's screenshot, for the back office only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.isAdmin) return new Response('Back office only.', { status: 403 });
  const { id } = await params;
  const row = await (await db()).one<{ screenshot: Buffer | null; screenshot_type: string | null }>('SELECT screenshot, screenshot_type FROM library_ads WHERE id = ?', [id]);
  if (!row?.screenshot) return new Response('No screenshot.', { status: 404 });
  return new Response(new Uint8Array(row.screenshot), { headers: { 'Content-Type': row.screenshot_type ?? 'image/png', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
}
