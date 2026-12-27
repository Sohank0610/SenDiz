import { afterEach, expect, it, vi } from 'vitest';
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
import { checkOAuthProviders } from '../src/lib/oauth-providers';

afterEach(() => vi.unstubAllGlobals());
const supabase = (external: object, authorizeStatus = 302) =>
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/authorize') ? new Response(null, { status: authorizeStatus }) : Response.json({ external }));

it('offers only the providers switched on in Supabase', async () => {
  supabase({ google: false, apple: false, email: true });
  expect(await checkOAuthProviders()).toEqual([]);
  supabase({ google: true, apple: false });
  expect(await checkOAuthProviders()).toEqual(['google']);
});

it('hides a provider that is on but has no secret', async () => {
  supabase({ google: true, apple: false }, 400);
  expect(await checkOAuthProviders()).toEqual([]);
});

it('offers none when Supabase cannot be reached', async () => {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  expect(await checkOAuthProviders()).toEqual([]);
});
