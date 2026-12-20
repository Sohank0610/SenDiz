'use client';
import { createBrowserClient } from '@supabase/ssr';

/**
 * Browser client for flows that must run client-side (OAuth redirect, MFA/passkey ceremonies).
 * Session cookies are written HttpOnly by the server; this client never sees refresh tokens
 * in localStorage.
 */
export function supabaseBrowser() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
