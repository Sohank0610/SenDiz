import 'server-only';
import { getDb } from '@sendiz/db';
import { sql } from '@sendiz/db/orm';

/**
 * Revoke every session (and refresh token) for a user: used on password change, role change
 * and removal (spec B9). Access tokens expire within the JWT lifetime (set to 15 minutes in
 * Supabase Auth settings); authorization is re-checked against the DB on every action anyway.
 */
export async function revokeAllSessions(userId: string): Promise<void> {
  await getDb().execute(
    sql`delete from auth.sessions where user_id = ${userId}::uuid`,
  );
}
