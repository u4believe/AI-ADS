/**
 * The mobile API in one-process mode: the same router as the mobile service (src/services/mobile), answered here with
 * core's operations in this process (a developer's machine, or a deployment without the mobile service).
 */
import { localCoreOps } from '../../../../core/ownerops.ts';
import { handleMobile } from '../../../../services/mobile/router.ts';
import { captureError, recordRequest, requestId, withRequest } from '../../../../platform/observe.ts';
import { platform } from '../../../../web/server.ts';

/**
 * Once the mobile service runs on its own (MOBILE_API_URL set), this copy stops answering, so app traffic only ever
 * takes one way and the web app never serves the app by accident.
 */
const separate = () => Boolean(process.env.MOBILE_API_URL?.trim());

async function answer(req: Request): Promise<Response> {
  if (separate()) {
    return Response.json({ error: { code: 'moved', message: 'Please update the app.' }, mobile_api: process.env.MOBILE_API_URL }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
  }
  return withRequest(req.headers.get('x-request-id'), async () => {
    const started = Date.now();
    let status = 500;
    let body: unknown = { error: { code: 'error', message: 'Something went wrong. Please try again.' } };
    try {
      const r = await handleMobile(localCoreOps(await platform()), {
        method: req.method, path: new URL(req.url).pathname, headers: Object.fromEntries(req.headers), body: await req.text(),
      });
      ({ status, body } = r);
    } catch (err) {
      await captureError(err, { route: new URL(req.url).pathname });
    }
    recordRequest('api_v1', status, Date.now() - started);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'x-request-id': requestId() ?? '' } });
  });
}

export const GET = answer;
export const POST = answer;
export const DELETE = answer;
