import { otpVerify } from '@/lib/auth-flows';
import { clientIp } from '@/lib/security/request';
import { alertIfNewDevice, credentialDeps, flowResponse, ipGuard, rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const body = await req.json().catch(() => null);
  const supabase = await supabaseServer();
  let email = '';
  const result = await otpVerify(
    body,
    clientIp(req.headers),
    {
      ...credentialDeps(req),
      verify: async (e, code) => {
        const { data, error } = await supabase.auth.verifyOtp({ email: e, token: code, type: 'email' });
        if (error || !data.user) return null;
        email = data.user.email ?? e;
        return { userId: data.user.id };
      },
    },
    ipGuard(),
  );
  if (result.status === 200) await alertIfNewDevice(req, result.body.userId, email);
  return flowResponse(result);
}
