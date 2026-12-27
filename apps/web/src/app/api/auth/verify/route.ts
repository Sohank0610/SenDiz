import { otpVerify } from '@/lib/auth-flows';
import { after } from 'next/server';
import { clientIp } from '@/lib/security/request';
import { alertIfNewDevice, credentialDeps, flowResponse, ipGuard, rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';
import { twoFactorOn } from '@/lib/two-factor';

export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const body = await req.json().catch(() => null);
  const supabase = await supabaseServer();
  let email = '';
  let mfa = false;
  const result = await otpVerify(
    body,
    clientIp(req.headers),
    {
      ...credentialDeps(req),
      verify: async (e, code) => {
        const { data, error } = await supabase.auth.verifyOtp({ email: e, token: code, type: 'email' });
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
