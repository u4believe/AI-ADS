import { textToPdf } from '../../../../core/pdf.ts';
import { APP_NAME } from '../../../../web/brand.ts';
import { samplePackageText } from '../../../../web/sample.ts';

/** The landing page's sample package as a PDF. Public: it contains no client data. */
export function GET() {
  const pdf = textToPdf(samplePackageText(APP_NAME));
  return new Response(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="sample-campaign-package.pdf"', 'Cache-Control': 'public, max-age=3600' },
  });
}
