import { textToPdf } from '../../../../../core/pdf.ts';
import { packageToText } from '../../../../../core/tools/campaign.ts';
import { asOwner, currentSession } from '../../../../../web/server.ts';

/** The package as a PDF. Built on request from the saved package, for the logged-in owner only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s) return new Response('Log in first.', { status: 401 });
  const { id } = await params;
  const out = await asOwner(s, 'get_campaign_package', { campaign_id: id });
  if (!out.ok) return new Response(out.message, { status: 404 });
  const pdf = textToPdf(packageToText((out as { result: any }).result));
  return new Response(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="campaign-${id}.pdf"`, 'Cache-Control': 'private, no-store' },
  });
}
