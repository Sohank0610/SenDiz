import { getDb, recordConsent, writeAudit } from '@sendiz/db';
import { z } from 'zod';
import { emailSchema } from '@/lib/auth-flows';
import { checkPassword } from '@/lib/security/password';
import { limit, tooManyRequests } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';
import { verifyTurnstile } from '@/lib/security/turnstile';
import { rejectCrossOrigin, sha } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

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

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.fullName },
      emailRedirectTo: `${process.env.APP_URL}/auth/callback?next=/onboarding`,
    },
  });
  if (error) console.error('signup failed', error.message);
  if (data.user) {
    await writeAudit(getDb(), { action: 'auth.signup', actorUserId: data.user.id, meta: { method: 'password' }, ip });
    // Supabase returns a placeholder user (no identities) for an email that already exists.
    if (data.user.identities?.length) {
      const subject = { subjectType: 'user' as const, subjectId: data.user.id, source: 'signup', ip };
      await recordConsent(getDb(), { ...subject, purpose: 'terms', granted: true });
      await recordConsent(getDb(), { ...subject, purpose: 'privacy', granted: true });
      await recordConsent(getDb(), { ...subject, purpose: 'product_emails', granted: parsed.data.productEmails ?? false });
    }
  }
  // Same answer for new and existing emails (no enumeration); Supabase sends the confirmation.
  return Response.json({ ok: true, confirm: true });
}
