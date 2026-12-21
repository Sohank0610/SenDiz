/**
 * Hosting helpers for running the worker on a free always-on host (Render free web service).
 * Render routes traffic to $PORT and spins a free service down after 15 minutes without
 * inbound requests, so the worker pings its own public /healthz to stay awake.
 */
type Env = Record<string, string | undefined>;

/** Port for the /healthz server: Render's PORT first, then WORKER_HEALTH_PORT, then 8081. */
export function healthPort(env: Env): number {
  const raw = env.PORT ?? env.WORKER_HEALTH_PORT;
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 && n < 65536 ? n : 8081;
}

/**
 * Public URL to ping so the host sees inbound traffic, or null when no keep-alive is needed.
 * KEEPALIVE_URL wins; otherwise Render's RENDER_EXTERNAL_URL. KEEPALIVE_URL=off disables it.
 */
export function keepAliveUrl(env: Env): string | null {
  const v = (env.KEEPALIVE_URL ?? env.RENDER_EXTERNAL_URL ?? '').trim();
  if (!v || v.toLowerCase() === 'off') return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  return new URL('/healthz', u).toString();
}

/** Ping interval: 10 minutes, safely under Render's 15-minute idle limit. */
export const KEEPALIVE_MS = 10 * 60_000;

/** One keep-alive ping; throws on a network error or a non-2xx answer so the timer logs it. */
export async function pingKeepAlive(url: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const res = await fetchFn(url, { method: 'GET', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'sendiz-worker-keepalive' } });
  if (!res.ok) throw new Error(`keep-alive ping returned ${res.status}`);
}
