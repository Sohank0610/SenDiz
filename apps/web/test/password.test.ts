import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkPassword } from '../src/lib/security/password';

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex').toUpperCase();

function fakeHibp(breached: string[]): typeof fetch {
  return (async (url: string | URL | Request) => {
    const prefix = String(url).split('/').pop()!;
    const lines = breached
      .map(sha1)
      .filter((h) => h.startsWith(prefix))
      .map((h) => `${h.slice(5)}:42`);
    return new Response([...lines, '0000000000000000000000000000000000A:0'].join('\r\n'));
  }) as typeof fetch;
}

describe('password policy (B9)', () => {
  it('requires at least 10 characters', async () => {
    expect((await checkPassword('short', fakeHibp([]))).ok).toBe(false);
  });
  it('rejects passwords found in Have I Been Pwned (k-anonymity range)', async () => {
    const r = await checkPassword('password123456', fakeHibp(['password123456']));
    expect(r).toMatchObject({ ok: false });
  });
  it('accepts a long unbreached password', async () => {
    expect((await checkPassword('violet-tram-oyster-91', fakeHibp(['password123456']))).ok).toBe(true);
  });
});
