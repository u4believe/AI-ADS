/** Server errors anywhere in the web app (pages, actions, routes) are logged and, with SENTRY_DSN, reported to Sentry. */
import type { Instrumentation } from 'next';

export function register() {}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  // Craft runs on Node.js only; the Edge build of this file has nothing to report with.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { captureError } = await import('./platform/observe.ts');
  const { recordActivity } = await import('./core/activity.ts');
  recordActivity({ client: 'web', screen: request.path, status: 500, ms: 0 });
  await captureError(err, { path: request.path, method: request.method, route: context.routePath, kind: context.routeType,
    digest: typeof err === 'object' && err !== null && 'digest' in err ? String((err as { digest: unknown }).digest) : undefined });
};
