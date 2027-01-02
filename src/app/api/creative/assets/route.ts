import { MAX_ASSET_BYTES, MAX_ASSETS } from '../../../../services/media/api.ts';
import { media } from '../../../../core/services.ts';
import { currentSession, platform } from '../../../../web/server.ts';

const KINDS = ['logo', 'product', 'screenshot', 'other', 'graphic'];
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** The owner uploads reference pictures (logo, products, screenshots) for the creative studio. Media keeps them. */
export async function POST(req: Request) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  await platform();
  const f = await req.formData();
  const campaign = String(f.get('campaign_id') ?? '').replace(/[^\w-]/g, '');
  // The banner designer stays on its page, so it asks for the answer as JSON.
  const json = (req.headers.get('accept') ?? '').includes('application/json');
  let id: number | null = null;
  const back = (error?: string) => json ? Response.json(error ? { error } : { id }, { status: error ? 400 : 200 }) : Response.redirect(new URL(`/campaigns/${campaign}/studio${error ? `?error=${encodeURIComponent(error)}` : '?uploaded=1'}`, req.url), 303);
  const kind = KINDS.includes(String(f.get('kind'))) ? String(f.get('kind')) : 'other';
  const files = f.getAll('files').filter((x): x is File => x instanceof File && x.size > 0);
  if (!files.length) return back('Choose at least one picture.');
  const have = (await media().assets(s.clientId)).filter((a) => a.kind !== 'graphic').length;
  if (kind !== 'graphic' && have + files.length > MAX_ASSETS) return back(`You can keep up to ${MAX_ASSETS} reference pictures. Remove some first.`);
  for (const file of files) {
    if (!TYPES.includes(file.type)) return back(`${file.name}: use a PNG, JPEG or WebP picture.`);
    if (file.size > MAX_ASSET_BYTES) return back(`${file.name} is over 5 MB.`);
  }
  try {
    for (const file of files) ({ id } = await media().addAsset(s.clientId, { kind, name: file.name.slice(0, 120), mime: file.type, data: Buffer.from(await file.arrayBuffer()) }));
  } catch (err) {
    return back(err instanceof Error ? err.message : 'Could not save the picture.');
  }
  return back();
}
