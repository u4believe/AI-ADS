import { signOut } from '../../../../../core/apiauth.ts';
import { bearer, ok, route } from '../../../../../web/api.ts';
import { db } from '../../../../../web/server.ts';

/** Signs this device out: its tokens stop working and it stops getting notifications. */
export const POST = route(async (req) => {
  const t = bearer(req);
  if (t) await signOut(await db(), t);
  return ok({ signed_out: true });
});
