import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';

let middleware: (req: NextRequest) => Promise<Response>;

beforeAll(async () => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.APP_URL = 'https://sendiz.app';
  ({ middleware } = await import('../src/middleware'));
});

const req = (path: string, init?: { method?: string; headers?: Record<string, string> }) =>
  new NextRequest(new URL(path, 'https://sendiz.app'), init);

describe('security headers and CSP (B9)', () => {
  it('sets a strict nonce CSP and the hardening headers on pages', async () => {
    const res = await middleware(req('/login'));
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).not.toContain("'unsafe-inline' 'unsafe-eval'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
  });

  it('uses a fresh nonce per request', async () => {
    const a = (await middleware(req('/login'))).headers.get('content-security-policy');
    const b = (await middleware(req('/login'))).headers.get('content-security-policy');
    expect(a).not.toEqual(b);
  });
});

describe('CORS allowlist and route protection', () => {
  it('rejects cross-origin API calls with 403', async () => {
    const res = await middleware(req('/api/auth/login', { method: 'POST', headers: { origin: 'https://evil.example' } }));
    expect(res.status).toBe(403);
    const pre = await middleware(req('/api/auth/login', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
    expect(pre.status).toBe(403);
  });

  it('allows same-origin preflight', async () => {
    const pre = await middleware(req('/api/auth/login', { method: 'OPTIONS', headers: { origin: 'https://sendiz.app' } }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://sendiz.app');
  });

  it('redirects signed-out users away from /app', async () => {
    const res = await middleware(req('/app/settings/members'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login?next=%2Fapp%2Fsettings%2Fmembers');
  });

  it('rate limits API calls per IP with 429 + Retry-After', async () => {
    let last: Response | undefined;
    for (let i = 0; i < 121; i++) {
      last = await middleware(req('/api/auth/otp', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.100.9', origin: 'https://sendiz.app' } }));
    }
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('production policy', () => {
  it('has no unsafe-eval, upgrades insecure requests and sends HSTS preload', async () => {
    const { buildCsp, securityHeaders } = await import('../src/lib/security/headers');
    const csp = buildCsp({ nonce: 'abc', supabaseUrl: 'https://x.supabase.co', isDev: false });
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).toContain('connect-src \'self\' https://x.supabase.co wss://x.supabase.co');
    // ZAP's CSP rule (10055) is ignored in .zap/rules.tsv for img-src https: and style-src
    // 'unsafe-inline'; these assertions keep the parts that matter strict.
    const script = /script-src ([^;]*)/.exec(csp)![1]!;
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toMatch(/(^|\s)(\*|https:|http:|'unsafe-inline')(\s|$)/);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(buildCsp({ nonce: 'abc', r2AccountId: '0123456789abcdef0123456789abcdef' })).toContain('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    const h = securityHeaders(csp, false);
    expect(h['Strict-Transport-Security']).toBe('max-age=63072000; includeSubDomains; preload');
  });
});

describe('fail-closed rate limiting', () => {
  it('health stays up, other API calls get 503 when the limiter store is unavailable', async () => {
    const kv = await import('../src/lib/security/kv');
    kv.setKvForTests({
      incr: async () => { throw new Error('store down'); },
      get: async () => null,
      set: async () => {},
      del: async () => {},
      ttl: async () => -2,
    });
    try {
      expect((await middleware(req('/api/health'))).status).toBe(200);
      const r = await middleware(req('/api/auth/otp', { method: 'POST', headers: { origin: 'https://sendiz.app' } }));
      expect(r.status).toBe(503);
    } finally {
      kv.setKvForTests(undefined);
    }
  });
});
