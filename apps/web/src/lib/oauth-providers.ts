import 'server-only';
import { unstable_cache } from 'next/cache';
import { z } from 'zod';

export type OAuthProvider = 'google' | 'apple';
const settings = z.object({ external: z.object({ google: z.boolean().default(false), apple: z.boolean().default(false) }) });

/** A provider can be switched on without its secret; Supabase then answers 400 instead of redirecting. */
async function works(base: string, provider: OAuthProvider): Promise<boolean> {
  const res = await fetch(`${base}/authorize?provider=${provider}`, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(2000) });
  return res.status >= 300 && res.status < 400;
}

/** Providers that can really sign someone in, so sign-in never offers a button that cannot work. */
export async function checkOAuthProviders(): Promise<OAuthProvider[]> {
  try {
    const base = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;
    const res = await fetch(`${base}/settings`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '' },
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return [];
    const { external } = settings.parse(await res.json());
    const on = (['google', 'apple'] as const).filter((p) => external[p]);
    const ok = await Promise.all(on.map((p) => works(base, p)));
    return on.filter((_, i) => ok[i]);
  } catch {
    return [];
  }
}

/** Checked at most once a minute. */
export const enabledOAuthProviders = unstable_cache(checkOAuthProviders, ['oauth-providers-v2'], { revalidate: 60 });
