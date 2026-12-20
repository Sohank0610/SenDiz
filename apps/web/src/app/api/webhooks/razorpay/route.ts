import { Razorpay } from '@sendiz/billing/providers';
import { handleWebhook } from '@/lib/billing-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Razorpay webhooks (X-Razorpay-Signature, HMAC-SHA256 of the raw body). */
export async function POST(req: Request) {
  const p = Razorpay.fromEnv();
  return handleWebhook(req, p && { verify: (raw, h) => p.verifyWebhook(raw, h), parse: (raw, h) => p.parseWebhook(raw, h) });
}
