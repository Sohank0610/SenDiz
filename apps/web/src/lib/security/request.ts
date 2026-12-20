/** Client IP behind Cloudflare / the Coolify proxy. Cloudflare's header wins when present. */
export function clientIp(headers: Headers): string {
  return (
    headers.get('cf-connecting-ip') ??
    headers.get('x-real-ip') ??
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    '0.0.0.0'
  );
}

/**
 * CSRF / CORS allowlist check for state-changing custom route handlers.
 * Browsers always send Origin on cross-site POSTs; we accept only our own origins.
 */
export function isAllowedOrigin(origin: string | null, allowlist: string[]): boolean {
  if (!origin) return false;
  return allowlist.includes(origin);
}

export function originAllowlist(): string[] {
  const list = [process.env.APP_URL];
  if (process.env.NODE_ENV !== 'production') list.push('http://localhost:3000', 'http://127.0.0.1:3000');
  return list.filter((v): v is string => Boolean(v)).map((u) => new URL(u).origin);
}
