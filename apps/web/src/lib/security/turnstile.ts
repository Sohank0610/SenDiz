import { z } from 'zod';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const response = z.object({ success: z.boolean(), 'error-codes': z.array(z.string()).optional() });

/**
 * Verify a Cloudflare Turnstile token server-side. Fails closed in production when unconfigured;
 * in local development without keys it allows the request so the app can run offline.
 */
export async function verifyTurnstile(token: string | null | undefined, ip?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return process.env.NODE_ENV !== 'production';
  if (!token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const res = await fetch(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    const parsed = response.safeParse(await res.json());
    return parsed.success && parsed.data.success;
  } catch {
    return false;
  }
}
