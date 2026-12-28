import { requestCode } from '../../../../../core/auth.ts';
import { body, ok, route, str } from '../../../../../web/api.ts';
import { db } from '../../../../../web/server.ts';

/** Step 1 of signing in on the app: emails a 6-digit code (the same codes as the website). */
export const POST = route(async (req) => {
  await requestCode(await db(), str(await body(req), 'email'));
  return ok({ sent: true });
});
