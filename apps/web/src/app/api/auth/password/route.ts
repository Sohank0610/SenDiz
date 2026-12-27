import { getDb, writeAudit } from '@sendiz/db';
import { z } from 'zod';
import { getMfaState } from '@/lib/auth';
import { checkPassword } from '@/lib/security/password';
import { limit, tooManyRequests } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';
import { revokeAllSessions } from '@/lib/sessions';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';
import { twoFactorOn } from '@/lib/two-factor';

const schema = z.object({ password: z.string().max(128) });

/** Set or change the password; then every session (including this one) is revoked. */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const rl = await limit('pwchange:user', auth.user.id, 5, '1 h');
  if (!rl.success) return tooManyRequests(rl.retryAfter);
  const mfa = await getMfaState();
  if (twoFactorOn() && mfa.verifiedFactors.length > 0 && mfa.currentLevel !== 'aal2') {
    return Response.json({ error: 'Verify your second factor first.' }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });
  const pw = await checkPassword(parsed.data.password);
  if (!pw.ok) return Response.json({ error: pw.error }, { status: 400 });
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return Response.json({ error: 'Could not update the password.' }, { status: 400 });
  await revokeAllSessions(auth.user.id);
  await supabase.auth.signOut({ scope: 'local' });
  await writeAudit(getDb(), {
    action: 'auth.password_changed',
    actorUserId: auth.user.id,
    ip: clientIp(req.headers),
  });
  return Response.json({ ok: true, signedOut: true });
}
