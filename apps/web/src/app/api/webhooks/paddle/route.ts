import { Paddle } from '@sendiz/billing/providers';
import { handleWebhook } from '@/lib/billing-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Paddle webhooks (Paddle-Signature: ts and h1 = HMAC-SHA256 of "ts:raw body"). */
export async function POST(req: Request) {
  const p = Paddle.fromEnv();
  return handleWebhook(req, p && { verify: (raw, h) => p.verifyWebhook(raw, h), parse: (raw) => p.parseWebhook(raw) });
}
