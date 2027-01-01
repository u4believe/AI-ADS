import { media } from '../../../../../core/services.ts';
import { streamed } from '../../../../../web/file.ts';
import { currentSession, platform } from '../../../../../web/server.ts';

/** One of the owner's own reference pictures, from the media service. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  await platform();
  const row = await media().asset(s.clientId, Number((await params).id) || 0);
  if (!row) return new Response('Not found.', { status: 404 });
  return new Response(streamed(row.data), { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
}
