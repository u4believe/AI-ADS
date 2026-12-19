import { currentSession, db } from '../../../../../web/server.ts';

/** A picture or video made for the owner's ad. ?download=1 saves it as a file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  const { id } = await params;
  const row = await (await db()).one<{ mime: string | null; data: Buffer | null; kind: string }>(
    "SELECT mime, data, kind FROM creatives WHERE id = ? AND client_id = ? AND status = 'ready'", [Number(id) || 0, s.clientId]);
  if (!row?.data) return new Response('Not ready.', { status: 404 });
  const ext = row.mime === 'image/jpeg' ? 'jpg' : row.mime === 'image/webp' ? 'webp' : row.kind === 'video' ? 'mp4' : 'png';
  const download = new URL(req.url).searchParams.has('download');
  return new Response(new Uint8Array(row.data), { headers: {
    'Content-Type': row.mime ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
    ...(download ? { 'Content-Disposition': `attachment; filename="craft-${row.kind}-${id}.${ext}"` } : {}),
  } });
}
