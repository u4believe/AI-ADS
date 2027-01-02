import { media } from '../../../../../core/services.ts';
import { streamed } from '../../../../../web/file.ts';
import { currentSession, platform } from '../../../../../web/server.ts';

/** One banner of the owner's own banner set, from the media service. ?download=1 saves it as a file. */
export async function GET(req: Request, { params }: { params: Promise<{ set: string; size: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  await platform();
  const { set, size } = await params;
  const row = await media().bannerFile(s.clientId, Number(set) || 0, size);
  if (!row) return new Response('Not found.', { status: 404 });
  const download = new URL(req.url).searchParams.has('download');
  return new Response(streamed(row.data), { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
    ...(download ? { 'Content-Disposition': `attachment; filename="banner-${size}.${row.mime === 'image/gif' ? 'gif' : 'jpg'}"` } : {}) } });
}
