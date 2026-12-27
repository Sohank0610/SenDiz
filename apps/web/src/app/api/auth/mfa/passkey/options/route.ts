import { z } from 'zod';
import { authRest, relyingParty } from '@/lib/mfa';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';
import { twoFactorOn } from '@/lib/two-factor';

const schema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('create'), friendlyName: z.string().trim().min(1).max(60) }),
  z.object({ mode: z.literal('request'), factorId: z.string().uuid() }),
]);

interface ChallengeJson {
  id: string;
  webauthn: { type: 'create' | 'request'; credential_options: { publicKey: unknown } };
}

/** Passkey step 1: enroll (if new) and fetch WebAuthn options as JSON for the browser. */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  if (!twoFactorOn()) return Response.json({ error: 'Two-factor sign-in is off.' }, { status: 404 });
  const supabase = await supabaseServer();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });
  let factorId: string;
  if (parsed.data.mode === 'create') {
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'webauthn', friendlyName: parsed.data.friendlyName });
    if (error || !data) return Response.json({ error: error?.message ?? 'Could not add a passkey' }, { status: 400 });
    factorId = data.id;
  } else {
    factorId = parsed.data.factorId;
  }
  const { data, error } = await authRest<ChallengeJson>(`/factors/${factorId}/challenge`, {
    factorId,
    webauthn: relyingParty(),
  });
  if (error || !data) return Response.json({ error: error ?? 'Challenge failed' }, { status: 400 });
  return Response.json({
    factorId,
    challengeId: data.id,
    type: data.webauthn.type,
    publicKey: data.webauthn.credential_options.publicKey,
  });
}
