import 'server-only';
import { getDb, writeAudit } from '@sendiz/db';
import { LoginGuard } from './security/rate-limit';
import { supabaseServer } from './supabase/server';

export const mfaGuard = () => new LoginGuard({ maxFailures: 5 });

export function relyingParty() {
  const app = new URL(process.env.APP_URL ?? 'http://localhost:3000');
  return { rpId: app.hostname, rpOrigins: [app.origin] };
}

/**
 * Calls the Supabase Auth REST API with the user's access token. Used for the WebAuthn relay,
 * where options/credentials must stay base64url JSON between browser and Auth server.
 */
export async function authRest<T>(path: string, body: unknown): Promise<{ data: T | null; error: string | null }> {
  const supabase = await supabaseServer();
  const { data: s } = await supabase.auth.getSession();
  const token = s.session?.access_token;
  if (!token) return { data: null, error: 'Sign in required' };
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1${path}`, {
    method: 'POST',
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { msg?: string; message?: string };
  if (!res.ok) return { data: null, error: json.msg ?? json.message ?? `Auth error ${res.status}` };
  return { data: json, error: null };
}

/** After a successful MFA verify the Auth server returns an aal2 session: store it in cookies. */
export async function adoptSession(session: { access_token: string; refresh_token: string }) {
  const supabase = await supabaseServer();
  await supabase.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
}

export async function auditMfa(userId: string, action: 'auth.mfa_enrolled' | 'auth.mfa_removed', meta: Record<string, unknown>) {
  await writeAudit(getDb(), { action, actorUserId: userId, meta });
}
