import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { supabaseServer } from './supabase/server';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string | null;
}

/** Verified user (supabase.auth.getUser re-validates the JWT with Supabase Auth). */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getUser();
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
  const supabase = await supabaseServer();
  const [{ data: aal }, { data: factors }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  return {
    currentLevel: (aal?.currentLevel as MfaState['currentLevel']) ?? null,
    nextLevel: (aal?.nextLevel as MfaState['nextLevel']) ?? null,
    verifiedFactors: (factors?.all ?? [])
      .filter((f) => f.status === 'verified')
      .map((f) => ({ id: f.id, type: f.factor_type, friendlyName: f.friendly_name ?? null })),
  };
});

/**
 * Spec B9: TOTP or passkey MFA is mandatory for owners and admins.
 * Returns where to send the user, or null if the session satisfies the policy.
 */
export function mfaRedirectFor(isPrivileged: boolean, mfa: MfaState): string | null {
  if (!isPrivileged) {
    // Anyone who enrolled MFA must still complete it.
    return mfa.nextLevel === 'aal2' && mfa.currentLevel !== 'aal2' ? '/auth/mfa' : null;
  }
  if (mfa.verifiedFactors.length === 0) return '/app/settings/security?mfa=required';
  if (mfa.currentLevel !== 'aal2') return '/auth/mfa';
  return null;
}
