import { Ratelimit } from '@upstash/ratelimit';
import { getKv, getRedis, type KV } from './kv';

export interface LimitResult {
  success: boolean;
  /** Seconds until the caller may retry (0 when allowed). */
  retryAfter: number;
  remaining: number;
}

type Window = `${number} s` | `${number} m` | `${number} h`;

function windowSeconds(w: Window): number {
  const [n, unit] = w.split(' ') as [string, 's' | 'm' | 'h'];
  return Number(n) * (unit === 'h' ? 3600 : unit === 'm' ? 60 : 1);
}

const upstashLimiters = new Map<string, Ratelimit>();

/**
 * Generic limiter keyed per IP, user or org: `limit('api:ip', ip, 120, '1 m')`.
 * Uses @upstash/ratelimit sliding windows in production, a fixed window in memory locally.
 */
export async function limit(
  bucket: string,
  id: string,
  max: number,
  window: Window,
  kv?: KV,
): Promise<LimitResult> {
  const redis = kv ? undefined : getRedis();
  if (redis) {
    const name = `${bucket}:${max}:${window}`;
    let rl = upstashLimiters.get(name);
    if (!rl) {
      rl = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(max, window), prefix: `rl:${bucket}` });
      upstashLimiters.set(name, rl);
    }
    const r = await rl.limit(id);
    return {
      success: r.success,
      remaining: r.remaining,
      retryAfter: r.success ? 0 : Math.max(1, Math.ceil((r.reset - Date.now()) / 1000)),
    };
  }
  const store = kv ?? getKv();
  const key = `rl:${bucket}:${id}`;
  const n = await store.incr(key, windowSeconds(window));
  if (n <= max) return { success: true, remaining: max - n, retryAfter: 0 };
  return { success: false, remaining: 0, retryAfter: Math.max(1, await store.ttl(key)) };
}

// ---------------------------------------------------------------- login lockout

export const LOGIN_WINDOW_SEC = 15 * 60;
export const LOCK_BASE_SEC = 15 * 60;
export const LOCK_MAX_SEC = 24 * 60 * 60;

export interface LockoutOptions {
  /** Failures allowed inside the window before locking. Spec: 5 per 15 minutes. */
  maxFailures?: number;
  kv?: KV;
}

/**
 * Exponential lockout for credential checks (spec B9: 5 attempts per 15 minutes, then
 * exponential lockout, 429 with Retry-After). Each consecutive lockout within 24h doubles:
 * 15 min, 30 min, 1 h, ... capped at 24 h.
 */
export class LoginGuard {
  private kv: KV;
  private max: number;
  constructor(opts: LockoutOptions = {}) {
    this.kv = opts.kv ?? getKv();
    this.max = opts.maxFailures ?? 5;
  }

  /** Returns seconds remaining if `id` is locked, otherwise 0. */
  async lockedFor(id: string): Promise<number> {
    const t = await this.kv.ttl(`lock:${id}`);
    return t > 0 ? t : 0;
  }

  /** Record a failed attempt; returns the lock duration in seconds if this failure locks. */
  async fail(id: string): Promise<number> {
    const n = await this.kv.incr(`lf:${id}`, LOGIN_WINDOW_SEC);
    if (n < this.max) return 0;
    const k = await this.kv.incr(`lockn:${id}`, LOCK_MAX_SEC);
    const duration = Math.min(LOCK_BASE_SEC * 2 ** (k - 1), LOCK_MAX_SEC);
    await this.kv.set(`lock:${id}`, '1', duration);
    await this.kv.del(`lf:${id}`);
    return duration;
  }

  async succeed(id: string): Promise<void> {
    await this.kv.del(`lf:${id}`);
  }
}

/** Standard 429 response with Retry-After. */
export function tooManyRequests(retryAfter: number, message = 'Too many attempts. Try again later.') {
  return Response.json(
    { error: message, retryAfter },
    { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfter))) } },
  );
}
