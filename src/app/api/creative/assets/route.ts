import { MAX_ASSET_BYTES, MAX_ASSETS } from '../../../../core/creative.ts';
import { currentSession, db } from '../../../../web/server.ts';

const KINDS = ['logo', 'product', 'screenshot', 'other'];
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** The owner uploads reference pictures (logo, products, screenshots) for the creative studio. */
export async function POST(req: Request) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  const f = await req.formData();
  const campaign = String(f.get('campaign_id') ?? '').replace(/[^\w-]/g, '');
  const back = (error?: string) => Response.redirect(new URL(`/campaigns/${campaign}/studio${error ? `?error=${encodeURIComponent(error)}` : '?uploaded=1'}`, req.url), 303);
  const kind = KINDS.includes(String(f.get('kind'))) ? String(f.get('kind')) : 'other';
  const files = f.getAll('files').filter((x): x is File => x instanceof File && x.size > 0);
  if (!files.length) return back('Choose at least one picture.');
  const d = await db();
  const have = (await d.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM brand_assets WHERE client_id = ?', [s.clientId]))!.n;
  if (have + files.length > MAX_ASSETS) return back(`You can keep up to ${MAX_ASSETS} reference pictures. Remove some first.`);
  for (const file of files) {
    if (!TYPES.includes(file.type)) return back(`${file.name}: use a PNG, JPEG or WebP picture.`);
    if (file.size > MAX_ASSET_BYTES) return back(`${file.name} is over 5 MB.`);
  }
  for (const file of files) {
    await d.run('INSERT INTO brand_assets (client_id, kind, name, mime, data) VALUES (?,?,?,?,?)',
      [s.clientId, kind, file.name.slice(0, 120), file.type, Buffer.from(await file.arrayBuffer())]);
  }
  return back();
}
