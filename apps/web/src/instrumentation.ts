/** Next.js instrumentation: report unhandled server errors (pages, routes, actions) to Sentry. */
export async function register() {}

export async function onRequestError(err: unknown, request: { path: string; method: string }, context: { routerKind: string; routeType: string }) {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || !process.env.SENTRY_DSN) return;
  const { captureError } = await import('@sendiz/db/monitoring');
  // Path only: query strings can carry tokens (approval links, portal), so they are never sent.
  await captureError(err, { service: 'web', tags: { route: request.path.split('?')[0]!.slice(0, 200), method: request.method, routeType: context.routeType } });
}
