import { signInWithCode } from '../../../../../core/apiauth.ts';
import { body, ok, route, str } from '../../../../../web/api.ts';
import { db } from '../../../../../web/server.ts';

/** Step 2: the emailed code for an access token (1 hour) and a refresh token (60 days, single use). */
export const POST = route(async (req) => {
  const b = await body(req);
  return ok(await signInWithCode(await db(), str(b, 'email'), str(b, 'code'), str(b, 'device') || null));
});
