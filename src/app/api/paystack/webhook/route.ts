import { handleWebhook, verifySignature } from '../../../../core/billing.ts';
import { db } from '../../../../web/server.ts';

/** Paystack's webhook. Only signed requests are believed; a replayed event changes nothing. */
export async function POST(req: Request) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) {
    console.error('Paystack webhook received but PAYSTACK_SECRET_KEY is not set.');
    return new Response('Payments are not configured', { status: 503 });
  }
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get('x-paystack-signature'), key)) return new Response('Bad signature', { status: 401 });
  let event: { event: string; data: unknown };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  const result = await handleWebhook(await db(), event as any);
  return Response.json({ received: true, result });
}
