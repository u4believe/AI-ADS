import { billing } from '../../../../core/services.ts';
import { platform } from '../../../../web/server.ts';

/**
 * Paystack's webhook. The address Paystack calls stays here; the event is handed to billing as it arrived, and billing
 * checks Paystack's signature itself. Only signed requests are believed; a replayed event changes nothing.
 */
export async function POST(req: Request) {
  await platform();   // migrations, in one-process mode
  const raw = await req.text();
  try {
    const out = await billing().paystackWebhook(raw, req.headers.get('x-paystack-signature'));
    if (!out.ok) return new Response('Bad signature', { status: 401 });
    return Response.json({ received: true, result: out.result });
  } catch (err) {
    console.error('Paystack webhook could not be handed to billing:', err);
    // Paystack retries a failed webhook, so nothing is lost while billing is unreachable.
    return new Response('Try again later', { status: 503 });
  }
}
