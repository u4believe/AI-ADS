import { media } from '../../../../core/services.ts';
import { streamed } from '../../../../web/file.ts';
import { currentSession, platform } from '../../../../web/server.ts';

/** What a banner will look like with these choices, drawn at once and without AI. Nothing is saved. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  await platform();
  const q = new URL(req.url).searchParams;
  let design = {};
  try { design = JSON.parse(q.get('design') ?? '{}'); } catch { /* the media service falls back to its defaults */ }
  const [from, id] = (q.get('photo') ?? '').split(':');
  const f = await media().previewBanner(s.clientId, { size: q.get('size') ?? '300x250', headline: q.get('headline') ?? '', cta: q.get('cta') ?? '', design,
    sourceCreativeId: from === 'kept' ? Number(id) || null : null, sourceSetId: from === 'set' ? Number(id) || null : null });
  if (!f) return new Response('Not found.', { status: 404 });
  return new Response(streamed(f.data), { headers: { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' } });
}
