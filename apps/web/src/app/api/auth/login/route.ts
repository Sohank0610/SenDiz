import { passwordLogin } from '@/lib/auth-flows';
import { sendLoginCode } from '@/lib/login-code';
import { limit } from '@/lib/security/rate-limit';
import { after } from 'next/server';
import { clientIp } from '@/lib/security/request';
import { alertIfNewDevice, credentialDeps, flowResponse, ipGuard, rejectCrossOrigin, sha } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';
import { twoFactorOn } from '@/lib/two-factor';

export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const body = await req.json().catch(() => null);
  const supabase = await supabaseServer();
  let email = '';
  let mfa = false;
  const result = await passwordLogin(
    body,
    clientIp(req.headers),
    {
      ...credentialDeps(req),
      signIn: async (e, password) => {
        const { data, error } = await supabase.auth.signInWithPassword({ email: e, password });
        // Supabase reports this only after the password matched, so it does not reveal accounts.
        if (error?.code === 'email_not_confirmed') {
          // Same allowance as asking for a code directly, so retries cannot flood an inbox.
          const rl = await limit('otp:email', sha(e), 5, '15 m');
          if (rl.success) await sendLoginCode({ type: 'signup', email: e, password });
          return { unconfirmed: true };
        }
        if (error || !data.user) return null;
        email = data.user.email ?? e;
        mfa = twoFactorOn() && !!data.user.factors?.some((x) => x.status === 'verified');
        return { userId: data.user.id };
      },
    },
    ipGuard(),
  );
  if (result.status !== 200) return flowResponse(result);
  const { userId } = result.body;
  after(() => alertIfNewDevice(req, userId, email)); // never makes the user wait
  return Response.json({ ...result.body, mfa });
}
