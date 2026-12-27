import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/lib/supabase/server', () => ({ supabaseServer: vi.fn() }));
import { mfaRedirectFor, type MfaState } from '../src/lib/auth';

const none: MfaState = { currentLevel: 'aal1', nextLevel: 'aal1', verifiedFactors: [] };
const enrolled: MfaState = { currentLevel: 'aal1', nextLevel: 'aal2', verifiedFactors: [{ id: 'f', type: 'totp', friendlyName: null }] };
afterEach(() => vi.unstubAllEnvs());

describe('second step at sign-in', () => {
  it('is never asked for by default, for owners or members', () => {
    for (const state of [none, enrolled]) for (const owner of [true, false]) expect(mfaRedirectFor(owner, state)).toBeNull();
  });
  it('comes back for owners when switched on', () => {
    vi.stubEnv('TWO_FACTOR_LOGIN', 'on');
    expect(mfaRedirectFor(true, none)).toContain('/app/settings/security');
    expect(mfaRedirectFor(true, enrolled)).toBe('/auth/mfa');
    expect(mfaRedirectFor(false, none)).toBeNull();
  });
});
