import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';
import { twoFactorOn } from '@/lib/two-factor';

/** Start TOTP enrollment: returns the QR code (SVG data URL) and the manual-entry secret. */
export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  if (!twoFactorOn()) return Response.json({ error: 'Two-factor sign-in is off.' }, { status: 404 });
  const supabase = await supabaseServer();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)} ${crypto.randomUUID().slice(0, 4)}`,
  });
  if (error || !data) return Response.json({ error: error?.message ?? 'Could not start enrollment' }, { status: 400 });
  return Response.json({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
}
