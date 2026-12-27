import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, generateNonce, securityHeaders } from './lib/security/headers';
import { limit } from './lib/security/rate-limit';
import { clientIp, originAllowlist } from './lib/security/request';

const PROTECTED = ['/app', '/onboarding', '/admin'];
const isDev = process.env.NODE_ENV !== 'production';

function applySecurityHeaders(res: NextResponse, csp: string) {
  for (const [k, v] of Object.entries(securityHeaders(csp, isDev))) res.headers.set(k, v);
  return res;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const nonce = generateNonce();
  const csp = buildCsp({ nonce, supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, isDev, r2AccountId: process.env.R2_ACCOUNT_ID });

  // ---- API: CORS allowlist + per-IP rate limit -------------------------------------------
  if (pathname.startsWith('/api/')) {
    const origin = req.headers.get('origin');
    const allowed = originAllowlist();
    if (req.method === 'OPTIONS') {
      if (!origin || !allowed.includes(origin)) return new NextResponse(null, { status: 403 });
      return new NextResponse(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '600',
          Vary: 'Origin',
        },
      });
    }
    if (origin && !allowed.includes(origin)) {
      return applySecurityHeaders(NextResponse.json({ error: 'Forbidden' }, { status: 403 }), csp);
    }
    if (pathname === '/api/health') return applySecurityHeaders(NextResponse.next(), csp);
    let rl: Awaited<ReturnType<typeof limit>>;
    try {
      rl = await limit('api:ip', clientIp(req.headers), 120, '1 m');
    } catch (e) {
      // Fail closed: without the rate-limit store (Upstash in production) the API refuses work.
      console.error('rate limiter unavailable', (e as Error).message);
      return applySecurityHeaders(
        NextResponse.json({ error: 'Service temporarily unavailable' }, { status: 503, headers: { 'Retry-After': '30' } }),
        csp,
      );
    }
    if (!rl.success) {
      return applySecurityHeaders(
        NextResponse.json(
          { error: 'Too many requests', retryAfter: rl.retryAfter },
          { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } },
        ),
        csp,
      );
    }
  }

  // ---- Client portal hosts ------------------------------------------------------------------
  // PORTAL_HOST (e.g. portal.sendiz.app once the domain exists): /{slug} -> /portal/{slug}.
  // Verified Agency custom domains: "/" -> /portal/d/{host}, which resolves the workspace. Any
  // other path on a foreign host is refused, so a client domain only ever serves the portal.
  const host = (req.headers.get('host') ?? '').toLowerCase().split(':')[0] ?? '';
  const appHost = (() => { try { return new URL(process.env.APP_URL ?? 'http://localhost').hostname; } catch { return 'localhost'; } })();
  const portalHost = (process.env.PORTAL_HOST || process.env.PORTAL_BASE_DOMAIN)?.toLowerCase();
  if (portalHost && host === portalHost && !pathname.startsWith('/portal') && !pathname.startsWith('/_next')) {
    const u = req.nextUrl.clone();
    u.pathname = `/portal${pathname === '/' ? '' : pathname}`;
    return applySecurityHeaders(NextResponse.rewrite(u), csp);
  }
  const foreign = host && host !== appHost && host !== portalHost && host !== 'localhost' && host !== '127.0.0.1' && !host.endsWith('.vercel.app');
  if (foreign && !pathname.startsWith('/api/') && !pathname.startsWith('/portal') && !pathname.startsWith('/_next')) {
    if (pathname !== '/') return applySecurityHeaders(new NextResponse('Not found', { status: 404 }), csp);
    const u = req.nextUrl.clone();
    u.pathname = `/portal/d/${encodeURIComponent(host)}`;
    return applySecurityHeaders(NextResponse.rewrite(u), csp);
  }

  // ---- Forward the nonce so Next.js stamps it on its own <script> tags -------------------
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-pathname', pathname);
  requestHeaders.set('Content-Security-Policy', csp);
  let res = NextResponse.next({ request: { headers: requestHeaders } });

  // ---- Refresh the Supabase session cookie (HttpOnly, Secure, SameSite=Lax) --------------
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let userId: string | null = null;
  if (url && anon) {
    const supabase = createServerClient(url, anon, {
      cookieOptions: { httpOnly: true, secure: !isDev, sameSite: 'lax', path: '/' },
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) req.cookies.set(name, value);
          res = NextResponse.next({ request: { headers: requestHeaders } });
          for (const { name, value, options } of list) {
            res.cookies.set(name, value, { ...options, httpOnly: true, secure: !isDev, sameSite: 'lax' });
          }
        },
      },
    });
    // Checks the token's signature locally (and refreshes an expired session) instead of asking
    // Supabase on every request; pages and actions still re-validate with getUser().
    const { data } = await supabase.auth.getClaims();
    userId = data?.claims.sub ?? null;
  }

  if (!userId && PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    const login = req.nextUrl.clone();
    login.pathname = '/login';
    login.search = `?next=${encodeURIComponent(pathname)}`;
    return applySecurityHeaders(NextResponse.redirect(login), csp);
  }

  return applySecurityHeaders(res, csp);
}

export const config = {
  matcher: [
    // Everything except static assets and image optimisation.
    '/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
