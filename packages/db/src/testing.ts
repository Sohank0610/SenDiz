/**
 * Test harness: a real Postgres (PGlite, in-process WASM) with every migration applied,
 * so RLS policies are exercised exactly as written. Test-only; never imported by app code.
 */
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DB } from './client';
import { loadMigrations } from './migrations';
import * as schema from './schema';

export interface TestDb {
  pg: PGlite;
  db: DB;
  createUser(email?: string): Promise<string>;
  close(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const pg = new PGlite();
  for (const m of loadMigrations()) {
    for (const chunk of m.chunks) await pg.exec(chunk);
  }
  const db = drizzle(pg, { schema }) as unknown as DB;
  return {
    pg,
    db,
    async createUser(email = `${randomUUID()}@example.test`) {
      const id = randomUUID();
      await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
      return id;
    },
    close: () => pg.close(),
  };
}

/** pg-boss database adapter over PGlite (flattens multi-statement results as pg-boss requires). */
export function pgBossDb(pg: PGlite) {
  return {
    executeSql: async (text: string, values?: unknown[]) => {
      if (values && values.length) return pg.query(text, values as never[]) as Promise<{ rows: unknown[] }>;
      const results = await pg.exec(text);
      return { rows: results.flatMap((r) => r.rows) };
    },
  };
}
