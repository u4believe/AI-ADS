import { currentSession, db } from '../../../../../web/server.ts';

/** One banner of the owner's own banner set. ?download=1 saves it as a file. */
export async function GET(req: Request, { params }: { params: Promise<{ set: string; size: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  const { set, size } = await params;
  const row = await (await db()).one<{ mime: string; data: Buffer }>(
    'SELECT b.mime, b.data FROM banners b JOIN banner_sets t ON t.id = b.set_id WHERE b.set_id = ? AND b.size = ? AND t.client_id = ?', [Number(set) || 0, size, s.clientId]);
  if (!row) return new Response('Not found.', { status: 404 });
  const download = new URL(req.url).searchParams.has('download');
  return new Response(new Uint8Array(row.data), { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
    ...(download ? { 'Content-Disposition': `attachment; filename="banner-${size}.jpg"` } : {}) } });
}
