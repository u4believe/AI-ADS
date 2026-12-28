import { forgetDevice, registerDevice } from '../../../../../core/push.ts';
import { ApiError, body, ok, requireApiSession, route, str } from '../../../../../web/api.ts';
import { db } from '../../../../../web/server.ts';

/** Registers this phone for push notifications: { "token": "<FCM token>", "platform": "android" }. */
export const POST = route(async (req) => {
  const s = await requireApiSession(req);
  const b = await body(req);
  const platform = str(b, 'platform') || 'android';
  if (platform !== 'android' && platform !== 'ios') throw new ApiError(400, 'invalid', 'Unknown platform.');
  await registerDevice(await db(), s.userId, str(b, 'token'), platform, s.family).catch((e) => { throw new ApiError(400, 'invalid', e.message); });
  return ok({ registered: true });
});

/** Stops push notifications to this phone. */
export const DELETE = route(async (req) => {
  const s = await requireApiSession(req);
  await forgetDevice(await db(), s.userId, str(await body(req), 'token'));
  return ok({ removed: true });
});
