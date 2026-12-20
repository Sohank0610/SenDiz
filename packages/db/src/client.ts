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
 * Server-side connection. It connects as the database owner and BYPASSES RLS, so use it only for:
 * authorization lookups (requireRole), audit writes, the worker, and webhooks.
 * Everything acting on behalf of a user must go through `withUser()`.
 */
export function getDb(url = process.env.DATABASE_URL): DB {
  if (cached) return cached;
  if (!url) throw new Error('DATABASE_URL is not set');
  const client = postgres(url, { max: 10, prepare: false, idle_timeout: 20 });
  cached = drizzle(client, { schema }) as unknown as DB;
  return cached;
}

/**
 * Run `fn` inside a transaction as the `authenticated` role with `auth.uid() = userId`,
 * so every query is filtered by Row Level Security exactly as Supabase would filter it.
 */
export async function withUser<T>(db: DB, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' });
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('request.jwt.claims', ${claims}, true)`);
    await tx.execute(sql`select set_config('request.jwt.claim.sub', ${userId}, true)`);
    await tx.execute(sql.raw('set local role authenticated'));
    return fn(tx);
  });
}
