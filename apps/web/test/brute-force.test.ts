import { describe, expect, it, vi } from 'vitest';
import { passwordLogin, type PasswordDeps } from '../src/lib/auth-flows';
import { MemoryKV } from '../src/lib/security/kv';
import { LOCK_BASE_SEC, LoginGuard } from '../src/lib/security/rate-limit';

function setup(now = { t: Date.now() }) {
  const kv = new MemoryKV(() => now.t);
  const audit = vi.fn(async () => {});
  const signIn = vi.fn(async (_e: string, p: string) => (p === 'correct horse battery' ? { userId: 'u1' } : null));
  const deps: PasswordDeps = {
    guard: new LoginGuard({ kv, maxFailures: 5 }),
    verifyTurnstile: async () => true,
    hash: (v) => v,
    audit,
    signIn,
  };
  const ipGuard = new LoginGuard({ kv, maxFailures: 20 });
  const attempt = (password: string, ip = '203.0.113.7') =>
    passwordLogin({ email: 'victim@example.test', password }, ip, deps, ipGuard);
  return { attempt, audit, signIn, now };
}

describe('login brute force (B9: 5 per 15 min, exponential lockout, 429)', () => {
  it('locks out on the 5th failure and returns 429 with Retry-After', async () => {
    const { attempt } = setup();
    for (let i = 0; i < 4; i++) expect((await attempt('wrong')).status).toBe(401);
    const fifth = await attempt('wrong');
    expect(fifth.status).toBe(429);
    if (fifth.status === 429) expect(fifth.retryAfter).toBe(LOCK_BASE_SEC);
  });

  it('rejects even the correct password while locked, without checking it', async () => {
    const { attempt, signIn } = setup();
    for (let i = 0; i < 5; i++) await attempt('wrong');
    signIn.mockClear();
    const r = await attempt('correct horse battery');
    expect(r.status).toBe(429);
    expect(signIn).not.toHaveBeenCalled();
  });

  it('doubles the lockout each time (exponential) and unlocks after it expires', async () => {
    const { attempt, now } = setup();
    for (let i = 0; i < 5; i++) await attempt('wrong');
    now.t += LOCK_BASE_SEC * 1000 + 1000; // first lock (15 min) expires
    for (let i = 0; i < 4; i++) expect((await attempt('wrong')).status).toBe(401);
    const second = await attempt('wrong');
    expect(second.status).toBe(429);
    if (second.status === 429) expect(second.retryAfter).toBe(LOCK_BASE_SEC * 2);
    now.t += LOCK_BASE_SEC * 2 * 1000 + 1000;
    expect((await attempt('correct horse battery')).status).toBe(200);
  });

  it('audits failures and lockouts', async () => {
    const { attempt, audit } = setup();
    for (let i = 0; i < 5; i++) await attempt('wrong');
    const actions = audit.mock.calls.map((c) => (c as unknown[])[0]);
    expect(actions.filter((a) => a === 'auth.login_failed')).toHaveLength(5);
    expect(actions).toContain('auth.locked_out');
  });

  it('a failed Turnstile check is rejected with 403 and never reaches sign-in', async () => {
    const kv = new MemoryKV();
    const signIn = vi.fn();
    const r = await passwordLogin(
      { email: 'a@example.test', password: 'x' },
      '1.2.3.4',
      { guard: new LoginGuard({ kv }), verifyTurnstile: async () => false, hash: (v) => v, audit: async () => {}, signIn },
      new LoginGuard({ kv, maxFailures: 20 }),
    );
    expect(r.status).toBe(403);
    expect(signIn).not.toHaveBeenCalled();
  });
});
