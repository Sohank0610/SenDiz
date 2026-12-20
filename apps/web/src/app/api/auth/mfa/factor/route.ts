import { z } from 'zod';
import { getMfaState } from '@/lib/auth';
import { auditMfa } from '@/lib/mfa';
import { rejectCrossOrigin } from '@/lib/server-auth';
import { supabaseServer } from '@/lib/supabase/server';

/** Remove a second factor. Requires an aal2 session; owners/admins must keep at least one. */
export async function DELETE(req: Request) {
  const blocked = rejectCrossOrigin(req);
  if (blocked) return blocked;
  const supabase = await supabaseServer();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const parsed = z.object({ factorId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });
  const mfa = await getMfaState();
  if (mfa.currentLevel !== 'aal2') return Response.json({ error: 'Verify a second factor first.' }, { status: 403 });
  const { data: roles } = await supabase.from('memberships').select('org_role').eq('user_id', u.user.id);
  const privileged = (roles ?? []).some((r) => r.org_role === 'owner' || r.org_role === 'admin');
  if (privileged && mfa.verifiedFactors.length <= 1) {
    return Response.json({ error: 'Owners and admins must keep at least one second factor.' }, { status: 400 });
  }
  const { error } = await supabase.auth.mfa.unenroll({ factorId: parsed.data.factorId });
  if (error) return Response.json({ error: 'Could not remove that factor.' }, { status: 400 });
  await auditMfa(u.user.id, 'auth.mfa_removed', { factorId: parsed.data.factorId });
  return Response.json({ ok: true });
}
