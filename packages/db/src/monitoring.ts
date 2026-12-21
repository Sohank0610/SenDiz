/**
 * Error reporting to Sentry without an SDK: one envelope POST per event (the documented
 * ingestion protocol, develop.sentry.dev/sdk/envelopes). Server and worker only. No-op when
 * SENTRY_DSN is unset. Never send secrets: callers pass error objects and short tags only.
 */
// Web Crypto (global in Node 20+ and the edge runtime): this module is also bundled for instrumentation.

interface Dsn {
  url: string;
  publicKey: string;
}

export function parseDsn(dsn: string | undefined): Dsn | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\/+|\/+$/g, '');
    if (!u.username || !/^\d+$/.test(projectId) || u.protocol !== 'https:') return null;
    return { url: `${u.protocol}//${u.host}/api/${projectId}/envelope/`, publicKey: u.username };
  } catch {
    return null;
  }
}

const REDACT = /(authorization|cookie|token|secret|password|apikey|api_key)=([^&\s]+)/gi;
const scrub = (s: string) => s.replace(REDACT, '$1=[redacted]').slice(0, 8000);

export interface CaptureContext {
  service: 'web' | 'worker';
  tags?: Record<string, string>;
  level?: 'error' | 'warning' | 'info';
}

export function buildEnvelope(event: { message?: string; error?: unknown }, ctx: CaptureContext, dsn: Dsn, env = process.env) {
  const eventId = globalThis.crypto.randomUUID().replace(/-/g, '');
  const err = event.error instanceof Error ? event.error : null;
  const payload = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'node',
    level: ctx.level ?? 'error',
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV ?? 'development',
    server_name: ctx.service,
    tags: { service: ctx.service, ...ctx.tags },
    ...(err
      ? { exception: { values: [{ type: err.name, value: scrub(err.message), stacktrace: { frames: frames(err.stack) } }] } }
      : { message: { formatted: scrub(event.message ?? String(event.error)) } }),
  };
  const body = `${JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(payload)}`;
  return { eventId, body, headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=sendiz/1.0, sentry_key=${dsn.publicKey}` } };
}

function frames(stack: string | undefined) {
  if (!stack) return [];
  return stack
    .split('\n')
    .slice(1, 30)
    .map((l) => /at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ function: m[1] ?? '?', filename: m[2], lineno: Number(m[3]), colno: Number(m[4]), in_app: !m[2]!.includes('node_modules') }))
    .reverse();
}

/** Sends one event; never throws and never blocks more than 3 seconds. */
export async function captureError(error: unknown, ctx: CaptureContext, fetchImpl: typeof fetch = fetch, env = process.env): Promise<string | null> {
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) return null;
  const e = buildEnvelope({ error }, ctx, dsn, env);
  try {
    await fetchImpl(dsn.url, { method: 'POST', headers: e.headers, body: e.body, signal: AbortSignal.timeout(3000) });
    return e.eventId;
  } catch {
    return null;
  }
}

export async function captureMessage(message: string, ctx: CaptureContext, fetchImpl: typeof fetch = fetch, env = process.env): Promise<string | null> {
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) return null;
  const e = buildEnvelope({ message }, { level: 'warning', ...ctx }, dsn, env);
  try {
    await fetchImpl(dsn.url, { method: 'POST', headers: e.headers, body: e.body, signal: AbortSignal.timeout(3000) });
    return e.eventId;
  } catch {
    return null;
  }
}
