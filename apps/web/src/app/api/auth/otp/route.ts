import { otpRequestSchema } from '@/lib/auth-flows';
import { sendLoginCode } from '@/lib/login-code';
import { limit, tooManyRequests } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';
import { verifyTurnstile } from '@/lib/security/turnstile';
import { rejectCrossOrigin, sha } from '@/lib/server-auth';

/** Send a 6-digit sign-in code by email (creates the account on first use). */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const parsed = otpRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Enter a valid email.' }, { status: 400 });
  const ip = clientIp(req.headers);
  const { email, turnstileToken } = parsed.data;
  const [byIp, byEmail] = await Promise.all([
    limit('otp:ip', sha(ip), 10, '15 m'),
    limit('otp:email', sha(email), 5, '15 m'),
  ]);
  if (!byIp.success || !byEmail.success) {
    return tooManyRequests(Math.max(byIp.retryAfter, byEmail.retryAfter));
  }
  if (!(await verifyTurnstile(turnstileToken, ip))) {
    return Response.json({ error: 'Please complete the human check and try again.' }, { status: 403 });
  }
  // Same response whether or not the account exists (no user enumeration).
  const { failed } = await sendLoginCode({ type: 'magiclink', email });
  if (failed?.status === 429) return tooManyRequests(60);
  if (failed) return Response.json({ error: failed.error }, { status: failed.status });
  return Response.json({ ok: true });
}
