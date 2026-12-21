/**
 * Security headers and the strict nonce-based Content Security Policy (spec B9).
 * Pure functions so they can be unit-tested; applied in src/middleware.ts.
 */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export interface CspOptions {
  nonce: string;
  supabaseUrl?: string;
  isDev?: boolean;
  /** White-label portal pages may be framed by the agency's own domain (Phase 5). */
  frameAncestors?: string;
  /** Cloudflare account id: presigned uploads then go only to this account's R2 host. */
  r2AccountId?: string;
}

export function buildCsp({ nonce, supabaseUrl, isDev = false, frameAncestors = "'none'", r2AccountId }: CspOptions): string {
  const r2 = r2AccountId && /^[a-f0-9]{32}$/i.test(r2AccountId) ? `https://${r2AccountId}.r2.cloudflarestorage.com` : 'https://*.r2.cloudflarestorage.com';
  const supabase = supabaseUrl ? new URL(supabaseUrl).origin : '';
  const supabaseWs = supabase ? supabase.replace(/^http/, 'ws') : '';
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      'https://challenges.cloudflare.com',
      // Payment checkouts (Razorpay for INR, Paddle for USD).
      'https://checkout.razorpay.com',
      'https://cdn.paddle.com',
      ...(isDev ? ["'unsafe-eval'"] : []),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:'],
    // R2 presigned uploads go straight from the browser to the bucket.
    'connect-src': ["'self'", supabase, supabaseWs, 'https://challenges.cloudflare.com', r2, 'https://api.razorpay.com', 'https://lumberjack.razorpay.com', 'https://*.paddle.com'].filter(Boolean),
    'frame-src': ['https://challenges.cloudflare.com', 'https://api.razorpay.com', 'https://checkout.razorpay.com', 'https://buy.paddle.com', 'https://sandbox-buy.paddle.com'],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': [frameAncestors],
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (!isDev) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}

export function securityHeaders(csp: string, isDev = false): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
    'X-DNS-Prefetch-Control': 'off',
  };
  if (!isDev) h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  return h;
}
