import { refreshTokens } from '../../../../../core/apiauth.ts';
import { ApiError, body, ok, route, str } from '../../../../../web/api.ts';
import { db } from '../../../../../web/server.ts';

/** A new token pair for a refresh token. Each refresh token works once; a reused one ends the sign-in. */
export const POST = route(async (req) => {
  const t = str(await body(req), 'refresh_token');
  if (!t) throw new ApiError(400, 'auth', 'Please sign in again.');
  return ok(await refreshTokens(await db(), t));
});
