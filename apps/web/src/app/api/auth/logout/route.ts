import { getDb, writeAudit } from '@sendiz/db';
import { clientIp } from '@/lib/security/request';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

export async function POST(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  await supabase.auth.signOut({ scope: 'local' });
  if (data.user) {
    await writeAudit(getDb(), { action: 'auth.logout', actorUserId: data.user.id, ip: clientIp(req.headers) });
  }
  return Response.json({ ok: true });
}
