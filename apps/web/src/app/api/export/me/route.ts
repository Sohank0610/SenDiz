import { exportUserData, writeAudit } from '@sendiz/db';
import { getSessionUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { limit, tooManyRequests } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** DPDP / GDPR right of access: the signed-in person's own data as JSON. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return new Response('Not found', { status: 404 });
  const rl = await limit('export:user', user.id, 5, '1 h');
  if (!rl.success) return tooManyRequests(rl.retryAfter);
  const data = await exportUserData(db(), user.id);
  await writeAudit(db(), { action: 'privacy.export', actorUserId: user.id, meta: { scope: 'user' }, ip: clientIp(req.headers) });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="sendiz-my-data-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
