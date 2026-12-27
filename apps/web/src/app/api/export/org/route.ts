import { AuthzError, exportOrgData, requireRole, writeAudit } from '@sendiz/db';
import { db } from '@/lib/db';
import { getMfaState, getSessionUser } from '@/lib/auth';
import { limit, tooManyRequests } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';
import { twoFactorOn } from '@/lib/two-factor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Owners and admins (with a second factor when it is on) download everything in the organization. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  const orgId = new URL(req.url).searchParams.get('orgId') ?? '';
  if (!user || !/^[0-9a-f-]{36}$/i.test(orgId)) return new Response('Not found', { status: 404 });
  try {
    await requireRole(db(), { userId: user.id, orgId, minOrgRole: 'admin' });
  } catch (e) {
    if (e instanceof AuthzError) return new Response('Not found', { status: 404 });
    throw e;
  }
  if (twoFactorOn() && (await getMfaState()).currentLevel !== 'aal2') return new Response('Verify your second factor first (Settings → Security).', { status: 403 });
  const rl = await limit('export:org', orgId, 3, '1 h');
  if (!rl.success) return tooManyRequests(rl.retryAfter);
  const data = await exportOrgData(db(), orgId);
  await writeAudit(db(), { action: 'privacy.export', orgId, actorUserId: user.id, meta: { scope: 'org', posts: data.posts.length }, ip: clientIp(req.headers) });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="sendiz-org-export-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
