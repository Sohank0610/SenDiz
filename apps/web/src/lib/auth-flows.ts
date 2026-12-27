/**
 * Credential flows with brute-force protection, written against injected dependencies so the
 * security behaviour (lockout, 429 + Retry-After, Turnstile, audit) is unit-testable.
 */
import { z } from 'zod';
import type { LoginGuard } from './security/rate-limit';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  turnstileToken: z.string().max(2048).optional(),
});
export const otpRequestSchema = z.object({
  email: emailSchema,
  turnstileToken: z.string().max(2048).optional(),
});
export const otpVerifySchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6,8}$/),
});

export type FlowResult =
  | { status: 200; body: { ok: true; userId: string } }
  | { status: 400 | 401 | 403; body: { error: string; needsCode?: true } }
  | { status: 429; body: { error: string; retryAfter: number }; retryAfter: number };

export interface CredentialDeps {
  guard: LoginGuard;
  verifyTurnstile(token: string | undefined, ip: string): Promise<boolean>;
  audit(action: 'auth.login' | 'auth.login_failed' | 'auth.locked_out', meta: Record<string, unknown>, userId?: string): Promise<void>;
  hash(value: string): string;
}

export interface PasswordDeps extends CredentialDeps {
  /** `unconfirmed`: the password was right, but the email address is not confirmed yet. */
  signIn(email: string, password: string): Promise<{ userId: string } | { unconfirmed: true } | null>;
}
export interface OtpVerifyDeps extends CredentialDeps {
  verify(email: string, code: string): Promise<{ userId: string } | null>;
}

/**
 * What to tell the user when the sign-in email could not be sent. 422 depends on the account's
 * state, so it stays silent (no user enumeration).
 */
export function otpSendError(error: { status?: number } | null): { status: 429 | 502; error: string } | null {
  if (!error || error.status === 422) return null;
  if (error.status === 429) return { status: 429, error: 'Too many codes requested. Try again later.' };
  return { status: 502, error: 'We could not send the email. Please try again in a few minutes.' };
}

const locked = (retryAfter: number): FlowResult => ({
  status: 429,
  retryAfter,
  body: { error: 'Too many attempts. Try again later.', retryAfter },
});

/** Lockout keys: per account (5 failures) and per IP (20 failures, catches spraying). */
function keys(deps: CredentialDeps, email: string, ip: string) {
  return { account: `acct:${deps.hash(email)}`, ip: `ip:${deps.hash(ip)}` };
}

async function checkLocks(deps: CredentialDeps, ipGuard: LoginGuard, k: { account: string; ip: string }) {
  return Math.max(...(await Promise.all([deps.guard.lockedFor(k.account), ipGuard.lockedFor(k.ip)])));
}

async function onFailure(
  deps: CredentialDeps,
  ipGuard: LoginGuard,
  k: { account: string; ip: string },
  meta: Record<string, unknown>,
): Promise<FlowResult> {
  const [a, b] = await Promise.all([deps.guard.fail(k.account), ipGuard.fail(k.ip)]);
  const lock = Math.max(a, b);
  await deps.audit('auth.login_failed', meta);
  if (lock > 0) {
    await deps.audit('auth.locked_out', { ...meta, lockSeconds: lock });
    return locked(lock);
  }
  return { status: 401, body: { error: 'Email or password is incorrect.' } };
}

export async function passwordLogin(
  input: unknown,
  ip: string,
  deps: PasswordDeps,
  ipGuard: LoginGuard,
): Promise<FlowResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return { status: 400, body: { error: 'Enter a valid email and password.' } };
  const { email, password, turnstileToken } = parsed.data;
  const k = keys(deps, email, ip);

  // Locked accounts are rejected before the password is even checked.
  const lockedFor = await checkLocks(deps, ipGuard, k);
  if (lockedFor > 0) return locked(lockedFor);

  if (!(await deps.verifyTurnstile(turnstileToken, ip))) {
    return { status: 403, body: { error: 'Please complete the human check and try again.' } };
  }

  const res = await deps.signIn(email, password);
  const meta = { method: 'password', emailHash: deps.hash(email) };
  if (!res) return onFailure(deps, ipGuard, k, meta);
  if ('unconfirmed' in res) {
    return { status: 403, body: { error: 'Confirm your email first: enter the code we sent you.', needsCode: true } };
  }
  await Promise.all([deps.guard.succeed(k.account), ipGuard.succeed(k.ip)]);
  await deps.audit('auth.login', meta, res.userId);
  return { status: 200, body: { ok: true, userId: res.userId } };
}

export async function otpVerify(
  input: unknown,
  ip: string,
  deps: OtpVerifyDeps,
  ipGuard: LoginGuard,
): Promise<FlowResult> {
  const parsed = otpVerifySchema.safeParse(input);
  if (!parsed.success) return { status: 400, body: { error: 'Enter the code from your email.' } };
  const { email, code } = parsed.data;
  const k = keys(deps, email, ip);
  const lockedFor = await checkLocks(deps, ipGuard, k);
  if (lockedFor > 0) return locked(lockedFor);
  const res = await deps.verify(email, code);
  const meta = { method: 'email_otp', emailHash: deps.hash(email) };
  if (!res) {
    const r = await onFailure(deps, ipGuard, k, meta);
    return r.status === 401 ? { status: 401, body: { error: 'That code is wrong or has expired.' } } : r;
  }
  await Promise.all([deps.guard.succeed(k.account), ipGuard.succeed(k.ip)]);
  await deps.audit('auth.login', meta, res.userId);
  return { status: 200, body: { ok: true, userId: res.userId } };
}
