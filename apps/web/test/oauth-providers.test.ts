import { afterEach, expect, it, vi } from 'vitest';
import { enabledOAuthProviders } from '../src/lib/oauth-providers';

afterEach(() => vi.unstubAllGlobals());
const reply = (external: object) => vi.stubGlobal('fetch', async () => Response.json({ external }));

it('offers only the providers switched on in Supabase', async () => {
  reply({ google: false, apple: false, email: true });
  expect(await enabledOAuthProviders()).toEqual([]);
  reply({ google: true, apple: false });
  expect(await enabledOAuthProviders()).toEqual(['google']);
});

it('offers none when Supabase cannot be reached', async () => {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  expect(await enabledOAuthProviders()).toEqual([]);
});
