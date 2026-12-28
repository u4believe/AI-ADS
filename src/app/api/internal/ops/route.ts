/**
 * Core's operations for the mobile service (src/core/ownerops.ts), over the private network. Only a request signed
 * with CRAFT_SERVICE_SECRET is answered; each operation still resolves the owner from their own access token.
 */
import { localCoreOps } from '../../../../core/ownerops.ts';
import { ServiceError, verifyRequest } from '../../../../platform/internal.ts';
import { captureError, recordRequest, withRequest } from '../../../../platform/observe.ts';
import { platform } from '../../../../web/server.ts';

export async function POST(req: Request) {
  return withRequest(req.headers.get('x-request-id'), async () => {
    const started = Date.now();
    const raw = await req.text();
    const send = (status: number, body: unknown) => { recordRequest('internal', status, Date.now() - started); return Response.json(body, { status }); };
    if (!verifyRequest('POST', '/api/internal/ops', raw, Object.fromEntries(req.headers))) return send(401, { error: { code: 'unauthorized', message: 'Not allowed.' } });
    try {
      const { op, token, body, meta } = JSON.parse(raw) as { op: string; token: string | null; body?: Record<string, unknown>; meta?: { client?: string; route?: string } };
      return send(200, await localCoreOps(await platform()).call(String(op), token ?? null, body ?? {}, meta ?? {}));
    } catch (err) {
      if (err instanceof ServiceError) return send(err.status, { error: { code: err.code, message: err.message } });
      await captureError(err, { route: 'POST /api/internal/ops' });
      return send(500, { error: { code: 'error', message: 'Something went wrong. Please try again.' } });
    }
  });
}
