import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Schema = typeof schema;
/** Any Drizzle Postgres database over our schema (postgres-js in prod, PGlite in tests). */
export type DB = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

let cached: DB | undefined;

/**
 * On the shared (transaction) pooler, queries sent back to back on one connection outside a
 * transaction hang. So: one query at a time per connection, and no type lookup, which postgres-js
 * would otherwise send together with a new connection's first query (Drizzle parses arrays itself).
 */
export const POOL_OPTIONS = { max: 5, prepare: false, idle_timeout: 20, max_pipeline: 1, fetch_types: false };

/**
 * Supabase's pooler on port 5432 gives every client its own connection (15 in total on the free
 * plan), which a few serverless instances use up. Port 6543 shares them per transaction. That is
 * safe here: no prepared statements, and `withUser()` sets its role and claims inside a transaction.
 */
export function sharedPoolUrl(url: string): string {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith('.pooler.supabase.com') || u.port !== '5432') return url;
    u.port = '6543';
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * Server-side connection. It connects as the database owner and BYPASSES RLS, so use it only for:
 * authorization lookups (requireRole), audit writes, the worker, and webhooks.
 * Everything acting on behalf of a user must go through `withUser()`.
 */
export function getDb(url = process.env.DATABASE_URL): DB {
  if (cached) return cached;
  if (!url) throw new Error('DATABASE_URL is not set');
  const client = postgres(sharedPoolUrl(url), POOL_OPTIONS);
  cached = drizzle(client, { schema }) as unknown as DB;
  allowDateParams(client);
  return cached;
}

/**
 * Run `fn` inside a transaction as the `authenticated` role with `auth.uid() = userId`,
 * so every query is filtered by Row Level Security exactly as Supabase would filter it.
 */
export async function withUser<T>(db: DB, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' });
  return db.transaction(async (tx) => {
    // One round trip. `set_config('role', …, true)` is `SET LOCAL ROLE`: it ends with the transaction.
    await tx.execute(sql`select set_config('request.jwt.claims', ${claims}, true), set_config('request.jwt.claim.sub', ${userId}, true), set_config('role', 'authenticated', true)`);
    return fn(tx);
  });
}

/**
 * Drizzle replaces postgres-js's date/time serializers with pass-through ones (its own column
 * types send strings). A raw `sql\`... <= ${new Date()}\`` parameter is then handed to the wire
 * as a Date object and postgres-js throws. Serialise Dates to ISO strings for those types.
 * (PGlite, used by the tests, accepts Date objects, which is why only production hit this.)
 */
export function allowDateParams(client: { options: { serializers: Record<number, (v: unknown) => unknown> } }): void {
  // timestamptz, timestamp, date, time, timetz
  for (const oid of [1184, 1114, 1082, 1083, 1266]) {
    const prev = client.options.serializers[oid];
    client.options.serializers[oid] = (v: unknown) => (v instanceof Date ? v.toISOString() : prev ? prev(v) : v);
  }
}
