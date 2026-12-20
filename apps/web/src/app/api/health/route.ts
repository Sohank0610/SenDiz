export const dynamic = 'force-dynamic';

/** Liveness probe for Docker/Coolify and Better Stack. No secrets, no DB details. */
export function GET() {
  return Response.json({ ok: true, service: 'web', time: new Date().toISOString() });
}
