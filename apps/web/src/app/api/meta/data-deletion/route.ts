import { handleMetaDeletion, parseMetaSignedRequest, writeAudit } from '@sendiz/db';
import { clientIp } from '@/lib/security/request';
import { db } from '@/lib/db';
import { siteUrl } from '@/lib/seo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Meta data-deletion callback (Facebook Login and Threads apps). Meta POSTs a form field
 * `signed_request` signed with the app secret; we delete the channels that person connected,
 * with their tokens, and answer with a status URL and confirmation code as Meta requires.
 * Docs: developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
 */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const signed = form?.get('signed_request');
  if (typeof signed !== 'string' || signed.length > 4096) return Response.json({ error: 'signed_request missing' }, { status: 400 });
  const apps = [
    { app: 'meta' as const, secret: process.env.META_APP_SECRET },
    { app: 'threads' as const, secret: process.env.THREADS_APP_SECRET },
  ];
  for (const { app, secret } of apps) {
    if (!secret) continue;
    const parsed = parseMetaSignedRequest(signed, secret);
    if (!parsed) continue;
    const r = await handleMetaDeletion(db(), { app, metaUserId: parsed.userId });
    return Response.json({ url: `${siteUrl()}/data-deletion?code=${r.confirmationCode}`, confirmation_code: r.confirmationCode });
  }
  await writeAudit(db(), { action: 'webhook.signature_failed', meta: { provider: 'meta_data_deletion' }, ip: clientIp(req.headers) });
  return Response.json({ error: 'invalid signature' }, { status: 403 });
}
