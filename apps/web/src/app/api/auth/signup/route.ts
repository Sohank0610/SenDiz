import { getDb, recordConsent, writeAudit } from '@sendiz/db';
import { z } from 'zod';
import { emailSchema } from '@/lib/auth-flows';
import { sendLoginCode } from '@/lib/login-code';
import { checkPassword } from '@/lib/security/password';
import { limit, tooManyRequests } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';
import { verifyTurnstile } from '@/lib/security/turnstile';
import { rejectCrossOrigin, sha } from '@/lib/server-auth';

const schema = z.object({
  email: emailSchema,
  password: z.string().max(128),
  fullName: z.string().trim().min(1).max(80),
  turnstileToken: z.string().max(2048).optional(),
  /** Terms and privacy policy must be accepted; product emails are optional. */
  acceptTerms: z.literal(true),
  productEmails: z.boolean().optional(),
});

/** Email + password sign-up. Passwords: >= 10 chars and not in Have I Been Pwned. */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const termsMissing = parsed.error.issues.some((i) => i.path[0] === 'acceptTerms');
    return Response.json({ error: termsMissing ? 'Please accept the terms and privacy policy.' : 'Check your name, email and password.' }, { status: 400 });
  }
  const ip = clientIp(req.headers);
  const rl = await limit('signup:ip', sha(ip), 5, '1 h');
  if (!rl.success) return tooManyRequests(rl.retryAfter);
  if (!(await verifyTurnstile(parsed.data.turnstileToken, ip))) {
    return Response.json({ error: 'Please complete the human check and try again.' }, { status: 403 });
  }
  const pw = await checkPassword(parsed.data.password);
  if (!pw.ok) return Response.json({ error: pw.error }, { status: 400 });

  const { userId, failed } = await sendLoginCode({ type: 'signup', email: parsed.data.email, password: parsed.data.password, fullName: parsed.data.fullName });
  // No userId means the email already has a confirmed account: nothing is written for it.
  if (userId) {
    await writeAudit(getDb(), { action: 'auth.signup', actorUserId: userId, meta: { method: 'password' }, ip });
    const subject = { subjectType: 'user' as const, subjectId: userId, source: 'signup', ip };
    await recordConsent(getDb(), { ...subject, purpose: 'terms', granted: true });
    await recordConsent(getDb(), { ...subject, purpose: 'privacy', granted: true });
    await recordConsent(getDb(), { ...subject, purpose: 'product_emails', granted: parsed.data.productEmails ?? false });
  }
  if (failed?.status === 429) return tooManyRequests(60);
  if (failed) return Response.json({ error: failed.error }, { status: failed.status });
  // Same answer for new and existing emails (no enumeration).
  return Response.json({ ok: true, confirm: true });
}
