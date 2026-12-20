import { z } from 'zod';
import { auditMfa, mfaGuard } from '@/lib/mfa';
import { tooManyRequests } from '@/lib/security/rate-limit';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

const schema = z.object({ factorId: z.string().uuid(), code: z.string().regex(/^\d{6}$/), enrolling: z.boolean().optional() });

/** Verify a TOTP code (enrollment or sign-in challenge). Upgrades the session to aal2. */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const supabase = await supabaseServer();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Enter the 6-digit code.' }, { status: 400 });
  const guard = mfaGuard();
  const key = `mfa:${u.user.id}`;
  const locked = await guard.lockedFor(key);
  if (locked) return tooManyRequests(locked);
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: parsed.data.factorId, code: parsed.data.code });
  if (error) {
    const lock = await guard.fail(key);
    if (lock) return tooManyRequests(lock);
    return Response.json({ error: 'That code is not right. Check the time on your device.' }, { status: 401 });
  }
  await guard.succeed(key);
  if (parsed.data.enrolling) await auditMfa(u.user.id, 'auth.mfa_enrolled', { type: 'totp' });
  return Response.json({ ok: true });
}
