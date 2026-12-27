import 'server-only';
import { z } from 'zod';

export type OAuthProvider = 'google' | 'apple';
const settings = z.object({ external: z.object({ google: z.boolean().default(false), apple: z.boolean().default(false) }) });

/** Providers switched on in Supabase Auth, so sign-in never offers a button that cannot work. */
export async function enabledOAuthProviders(): Promise<OAuthProvider[]> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '' },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return [];
    const { external } = settings.parse(await res.json());
    return (['google', 'apple'] as const).filter((p) => external[p]);
  } catch {
    return [];
  }
}
