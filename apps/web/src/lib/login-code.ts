import 'server-only';
import { otpSendError } from './auth-flows';
import { sendEmail } from './email';
import { supabaseAdmin } from './supabase/admin';

type Request =
  | { type: 'magiclink'; email: string }
  | { type: 'signup'; email: string; password: string; fullName?: string };

export interface LoginCodeResult {
  /** The account the code belongs to; null when none was issued. */
  userId: string | null;
  failed: ReturnType<typeof otpSendError>;
}

/**
 * Creates a one-time sign-in code and emails it ourselves. Supabase's own emails are not used:
 * their link and template depend on dashboard settings, while this app signs in with a code.
 * `magiclink` creates the account on first use; both types also confirm the address. For an
 * unconfirmed password account use `signup`: confirming by `magiclink` wipes its password.
 */
export async function sendLoginCode(req: Request): Promise<LoginCodeResult> {
  const admin = supabaseAdmin().auth.admin;
  const create = () =>
    req.type === 'signup'
      ? admin.generateLink({ type: 'signup', email: req.email, password: req.password, options: req.fullName ? { data: { full_name: req.fullName } } : undefined })
      : admin.generateLink({ type: 'magiclink', email: req.email });
  let { data, error } = await create();
  if (req.type === 'signup' && !error && data.user) {
    // Supabase keeps the first password of an unconfirmed account, so whoever registered this
    // address earlier could sign in after its real owner confirms. Replace it, then issue a new
    // code (changing the password cancels the previous one).
    const updated = await admin.updateUserById(data.user.id, { password: req.password });
    if (updated.error) {
      console.error('signup password not set', updated.error.status, updated.error.code);
      return { userId: null, failed: otpSendError({ status: 500 }) };
    }
    ({ data, error } = await create());
  }
  const code = data?.properties?.email_otp;
  if (error || !code || !data.user) {
    const failed = otpSendError(error ?? { status: 500 });
    if (failed) console.error('login code not created', error?.status, error?.code);
    return { userId: null, failed };
  }
  try {
    await sendEmail({
      to: req.email,
      subject: 'Your SenDiz sign-in code',
      text: `Your SenDiz sign-in code is ${code}\n\nEnter it on the SenDiz page you have open. If you did not ask for this code, ignore this email and do not share it.`,
      html: `<p>Your SenDiz sign-in code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>Enter it on the SenDiz page you have open. If you did not ask for this code, ignore this email and do not share it.</p>`,
    });
  } catch (e) {
    console.error('login code email failed', (e as Error).message);
    return { userId: data.user.id, failed: otpSendError({ status: 502 }) };
  }
  return { userId: data.user.id, failed: null };
}
