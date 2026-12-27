import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { supabaseServer } from './supabase/server';
import { twoFactorOn } from './two-factor';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string | null;
}

/** Verified user (supabase.auth.getUser re-validates the JWT with Supabase Auth). */
const getAuthUser = cache(async () => {
  const supabase = await supabaseServer();
  return supabase.auth.getUser();
});

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const { data, error } = await getAuthUser();
  if (error || !data.user) return null;
  return {
    id: data.user.id,
    email: data.user.email ?? '',
    fullName: (data.user.user_metadata?.full_name as string | undefined) ?? null,
  };
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  return user;
}

export interface MfaState {
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
  verifiedFactors: { id: string; type: string; friendlyName: string | null }[];
}

export const getMfaState = cache(async (): Promise<MfaState> => {
  const { data, error } = await getAuthUser();
  if (error || !data.user) return { currentLevel: null, nextLevel: null, verifiedFactors: [] };
  // The level comes from the signed token, the factors from the user record already loaded.
  const { data: token } = await (await supabaseServer()).auth.getClaims();
  const currentLevel = token?.claims.sub === data.user.id ? ((token.claims.aal as MfaState['currentLevel']) ?? null) : null;
  const verifiedFactors = (data.user.factors ?? [])
    .filter((f) => f.status === 'verified')
    .map((f) => ({ id: f.id, type: f.factor_type, friendlyName: f.friendly_name ?? null }));
  return { currentLevel, nextLevel: verifiedFactors.length ? 'aal2' : currentLevel, verifiedFactors };
});

/**
 * Spec B9: TOTP or passkey MFA is mandatory for owners and admins.
 * Nothing is asked for while two-factor sign-in is off (lib/two-factor.ts).
 * Returns where to send the user, or null if the session satisfies the policy.
 */
export function mfaRedirectFor(isPrivileged: boolean, mfa: MfaState): string | null {
  if (!twoFactorOn()) return null;
  if (!isPrivileged) {
    // Anyone who enrolled MFA must still complete it.
    return mfa.nextLevel === 'aal2' && mfa.currentLevel !== 'aal2' ? '/auth/mfa' : null;
  }
  if (mfa.verifiedFactors.length === 0) return '/app/settings/security?mfa=required';
  if (mfa.currentLevel !== 'aal2') return '/auth/mfa';
  return null;
}
