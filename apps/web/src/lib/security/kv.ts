/**
 * Tiny key-value abstraction for rate limiting and lockouts.
 * Production: Upstash Redis (REST, works in Edge middleware). Local dev/tests: in-memory.
 * The in-memory store is refused in production (fail closed) by `getKv()`.
 */
import { Redis } from '@upstash/redis';

export interface KV {
  /** Increment and return the new value; sets the TTL when the key is created. */
  incr(key: string, ttlSec: number): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Remaining TTL in seconds, or -2 if the key does not exist. */
  ttl(key: string): Promise<number>;
}

export class MemoryKV implements KV {
  private store = new Map<string, { v: string; exp: number }>();
  constructor(private now: () => number = Date.now) {}
  private live(key: string) {
    const e = this.store.get(key);
    if (!e) return undefined;
    if (e.exp <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    return e;
  }
  async incr(key: string, ttlSec: number) {
    const e = this.live(key);
    const n = (e ? Number(e.v) : 0) + 1;
    this.store.set(key, { v: String(n), exp: e ? e.exp : this.now() + ttlSec * 1000 });
    return n;
  }
  async get(key: string) {
    return this.live(key)?.v ?? null;
  }
  async set(key: string, value: string, ttlSec: number) {
    this.store.set(key, { v: value, exp: this.now() + ttlSec * 1000 });
  }
  async del(key: string) {
    this.store.delete(key);
  }
  async ttl(key: string) {
    const e = this.live(key);
    return e ? Math.ceil((e.exp - this.now()) / 1000) : -2;
  }
}

export class UpstashKV implements KV {
  constructor(private redis: Redis) {}
  async incr(key: string, ttlSec: number) {
    const [n] = await this.redis.multi().incr(key).expire(key, ttlSec, 'NX').exec<[number, number]>();
    return n;
  }
  async get(key: string) {
    const v = await this.redis.get<string | number>(key);
    return v === null || v === undefined ? null : String(v);
  }
  async set(key: string, value: string, ttlSec: number) {
    await this.redis.set(key, value, { ex: ttlSec });
  }
  async del(key: string) {
    await this.redis.del(key);
  }
  async ttl(key: string) {
    return this.redis.ttl(key);
  }
}

let kv: KV | undefined;
let redis: Redis | undefined;

export function getRedis(): Redis | undefined {
  if (redis) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) redis = new Redis({ url, token });
  return redis;
}

export function getKv(): KV {
  if (kv) return kv;
  const r = getRedis();
  if (r) kv = new UpstashKV(r);
  else if (process.env.NODE_ENV === 'production') {
    throw new Error('UPSTASH_REDIS_REST_URL/TOKEN are required in production');
  } else kv = new MemoryKV();
  return kv;
}

/** Test hook. */
export function setKvForTests(next: KV | undefined) {
  kv = next;
}
