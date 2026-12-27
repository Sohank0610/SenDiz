import { describe, expect, it, vi } from 'vitest';
import { otpSendError, passwordLogin, type PasswordDeps } from '../src/lib/auth-flows';
import { MemoryKV } from '../src/lib/security/kv';
import { LoginGuard } from '../src/lib/security/rate-limit';

describe('password login with an unconfirmed email', () => {
  it('asks for the emailed code and never counts towards the lockout', async () => {
    const kv = new MemoryKV(() => Date.now());
    const deps: PasswordDeps = {
      guard: new LoginGuard({ kv, maxFailures: 5 }),
      verifyTurnstile: async () => true,
      hash: (v) => v,
      audit: vi.fn(async () => {}),
      signIn: async () => ({ unconfirmed: true }),
    };
    const ipGuard = new LoginGuard({ kv, maxFailures: 20 });
    for (let i = 0; i < 7; i++) {
      const r = await passwordLogin({ email: 'new@example.test', password: 'right password' }, '203.0.113.7', deps, ipGuard);
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ needsCode: true });
    }
  });
});

describe('otpSendError', () => {
  it('reports rate limits and delivery failures, but not account state', () => {
    expect(otpSendError(null)).toBeNull();
    expect(otpSendError({ status: 422 })).toBeNull();
    expect(otpSendError({ status: 429 })?.status).toBe(429);
    expect(otpSendError({ status: 500 })?.status).toBe(502);
    expect(otpSendError({ status: 400 })?.status).toBe(502);
  });
});
