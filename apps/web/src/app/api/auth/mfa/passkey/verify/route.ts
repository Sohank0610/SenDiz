import { z } from 'zod';
import { adoptSession, auditMfa, authRest, mfaGuard, relyingParty } from '@/lib/mfa';
import { tooManyRequests } from '@/lib/security/rate-limit';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

const schema = z.object({
  factorId: z.string().uuid(),
  challengeId: z.string().uuid(),
  type: z.enum(['create', 'request']),
  credential: z.record(z.string(), z.unknown()),
});

/** Passkey step 2: verify the authenticator response and store the aal2 session. */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const supabase = await supabaseServer();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });
  const guard = mfaGuard();
  const key = `mfa:${u.user.id}`;
  const locked = await guard.lockedFor(key);
  if (locked) return tooManyRequests(locked);
  const { data, error } = await authRest<{ access_token: string; refresh_token: string }>(
    `/factors/${parsed.data.factorId}/verify`,
    {
      challenge_id: parsed.data.challengeId,
      webauthn: { type: parsed.data.type, ...relyingParty(), credential_response: parsed.data.credential },
    },
  );
  if (error || !data) {
    const lock = await guard.fail(key);
    if (lock) return tooManyRequests(lock);
    return Response.json({ error: 'Passkey verification failed.' }, { status: 401 });
  }
  await guard.succeed(key);
  await adoptSession(data);
  if (parsed.data.type === 'create') await auditMfa(u.user.id, 'auth.mfa_enrolled', { type: 'webauthn' });
  return Response.json({ ok: true });
}
