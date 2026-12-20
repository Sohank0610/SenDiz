import { getDb, writeAudit } from '@sendiz/db';
import { clientIp } from '@/lib/security/request';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

/** "Sign out everywhere": revokes all refresh tokens for the user. */
export async function DELETE(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  await supabase.auth.signOut({ scope: 'global' });
  await writeAudit(getDb(), { action: 'auth.sessions_revoked', actorUserId: data.user.id, ip: clientIp(req.headers) });
  return Response.json({ ok: true });
}
