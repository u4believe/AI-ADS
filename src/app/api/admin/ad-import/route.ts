import { ImportError, importKey, importResults, isKeySheet } from '../../../../core/adresults/import.ts';
import { readSheet } from '../../../../core/adresults/files.ts';
import { currentSession, learningDb } from '../../../../web/server.ts';

/**
 * Uploads one Ads Manager export or key sheet, from the back office. A route rather than a server action because
 * exports are often over the 1 MB server-action limit, and raising that limit would raise it for every form.
 */
export async function POST(req: Request) {
  const s = await currentSession();
  if (!s?.isAdmin) return new Response('Back office only.', { status: 403 });
  const back = (params: Record<string, string>) => Response.redirect(new URL(`/admin/ad-results?${new URLSearchParams(params)}`, req.url), 303);
  const form = await req.formData();
  const file = form.get('file');
  const account = String(form.get('account') ?? '').trim();
  if (!(file instanceof File) || file.size === 0) return back({ error: 'Choose a file to upload.' });
  if (file.size > 25 * 1024 * 1024) return back({ error: 'That file is over 25 MB. Export a shorter date range.' });
  if (!account) return back({ error: 'Say whose ad account the file is from.' });
  try {
    const data = Buffer.from(await file.arrayBuffer());
    const table = readSheet(file.name, data);
    if (isKeySheet(table)) {
      const r = await importKey(await learningDb(), { account, fileName: file.name, table });
      return back({ ok: `Key sheet: ${r.rowsSaved} campaigns matched to a business type` });
    }
    const r = await importResults(await learningDb(), { account, fileName: file.name, data, source: 'upload', importedBy: s.email ?? s.userId });
    return back({ ok: r.alreadyImported ? `${file.name} was already imported` : `${file.name}: ${r.rowsSaved} days of results from ${r.campaigns} campaigns` });
  } catch (err) {
    if (err instanceof ImportError) return back({ error: err.message });
    throw err;
  }
}
