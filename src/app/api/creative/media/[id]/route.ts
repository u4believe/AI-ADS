import { media } from '../../../../../core/services.ts';
import { streamed } from '../../../../../web/file.ts';
import { currentSession, platform } from '../../../../../web/server.ts';

/** A picture or video made for the owner's ad, from the media service. ?download=1 saves it as a file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  await platform();
  const { id } = await params;
  const row = await media().creativeFile(s.clientId, Number(id) || 0);
  if (!row) return new Response('Not ready.', { status: 404 });
  const ext = row.mime === 'image/jpeg' ? 'jpg' : row.mime === 'image/webp' ? 'webp' : row.kind === 'video' ? 'mp4' : 'png';
  const download = new URL(req.url).searchParams.has('download');
  return new Response(streamed(row.data), { headers: {
    'Content-Type': row.mime ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
    ...(download ? { 'Content-Disposition': `attachment; filename="craft-${row.kind}-${id}.${ext}"` } : {}),
  } });
}
