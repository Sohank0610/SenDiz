import { handleInbound, metaWhatsApp, notifyDecision, parseWebhook, recordStatuses, verifyWebhookChallenge, verifyWebhookSignature, writeAudit } from '@sendiz/db';
import { clientIp } from '@/lib/security/request';
import { approvalItems, approvalRequests } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { appUrl } from '@/lib/approval-service';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 1_000_000;

/** Meta's subscription handshake (hub.mode=subscribe&hub.verify_token=…&hub.challenge=…). */
export async function GET(req: Request) {
  const challenge = verifyWebhookChallenge(new URL(req.url).searchParams);
  return challenge ? new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } }) : new Response('Forbidden', { status: 403 });
}

/**
 * Inbound messages and delivery statuses. Signed with X-Hub-Signature-256 (app secret).
 * Button taps are decided synchronously so an approval lands within seconds.
 */
export async function POST(req: Request) {
  if (!process.env.WHATSAPP_APP_SECRET) return new Response('WhatsApp is not configured', { status: 503 });
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) return new Response('Too large', { status: 413 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return new Response('Too large', { status: 413 });
  if (!verifyWebhookSignature(raw, req.headers.get('x-hub-signature-256'))) {
    await writeAudit(db(), { action: 'webhook.signature_failed', meta: { provider: 'whatsapp' }, ip: clientIp(req.headers) });
    return new Response('Bad signature', { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response('Bad payload', { status: 400 });
  }
  const { messages, statuses } = parseWebhook(body);
  const wa = metaWhatsApp();
  for (const m of messages) {
    try {
      const r = await handleInbound(db(), m, wa);
      if ((r.action === 'approved' || r.action === 'changes_requested') && r.detail) {
        const [req] = await db().select().from(approvalRequests).where(eq(approvalRequests.id, r.detail));
        if (req) {
          const items = await db().select().from(approvalItems).where(eq(approvalItems.requestId, req.id));
          await notifyDecision(
            db(),
            {
              requestId: req.id,
              orgId: req.orgId,
              workspaceId: req.workspaceId,
              results: items
                .filter((i) => i.decision === 'approved' || i.decision === 'changes_requested')
                .map((i) => ({ postId: i.postId, outcome: i.decision === 'approved' ? ('approved' as const) : ('changes_requested' as const) })),
            },
            appUrl(),
          ).catch((e) => console.error('approval notify failed', (e as Error).message));
        }
      }
    } catch (e) {
      // Never make Meta retry the whole batch for one bad message; it's recorded and logged.
      console.error('whatsapp inbound failed', m.id, (e as Error).message);
    }
  }
  await recordStatuses(db(), statuses).catch((e) => console.error('whatsapp status failed', (e as Error).message));
  return new Response('ok', { status: 200 });
}
