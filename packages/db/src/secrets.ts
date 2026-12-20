import { sql } from 'drizzle-orm';
import type { DB, Tx } from './client';
import { decryptSecret, encryptSecret } from './crypto';

type Exec = Pick<DB, 'execute'> | Pick<Tx, 'execute'>;

function rowsOf<T>(r: unknown): T[] {
  return (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];
}

/**
 * Token store on Supabase Vault. Values are AES-256-GCM encrypted by SenDiz before they are
 * handed to Vault, so neither Vault nor a database dump alone reveals a token. Server/worker only.
 * Never log the return values.
 */
export async function putSecret(db: Exec, value: unknown, name?: string): Promise<string> {
  const enc = encryptSecret(JSON.stringify(value));
  const r = await db.execute(sql`select vault.create_secret(${enc}, ${name ?? null}, 'sendiz') as id`);
  return rowsOf<{ id: string }>(r)[0]!.id;
}

export async function getSecret<T = unknown>(db: Exec, id: string): Promise<T | null> {
  const r = await db.execute(sql`select decrypted_secret from vault.decrypted_secrets where id = ${id}::uuid`);
  const row = rowsOf<{ decrypted_secret: string | null }>(r)[0];
  if (!row?.decrypted_secret) return null;
  return JSON.parse(decryptSecret(row.decrypted_secret)) as T;
}

export async function updateSecret(db: Exec, id: string, value: unknown): Promise<void> {
  const enc = encryptSecret(JSON.stringify(value));
  await db.execute(sql`select vault.update_secret(${id}::uuid, ${enc})`);
}

/** Disconnecting a channel deletes its tokens (spec B5). */
export async function deleteSecret(db: Exec, id: string): Promise<void> {
  await db.execute(sql`delete from vault.secrets where id = ${id}::uuid`);
}
