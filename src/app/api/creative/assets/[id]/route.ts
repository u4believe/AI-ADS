import { currentSession, db } from '../../../../../web/server.ts';

/** One of the owner's own reference pictures. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  const { id } = await params;
  const row = await (await db()).one<{ mime: string; data: Buffer }>('SELECT mime, data FROM brand_assets WHERE id = ? AND client_id = ?', [Number(id) || 0, s.clientId]);
  if (!row) return new Response('Not found.', { status: 404 });
  return new Response(new Uint8Array(row.data), { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
}
