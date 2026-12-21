import 'server-only';
import type { NormalizedEvent } from '@sendiz/billing/providers';
import { applyBillingEvent, resendMailer, sellerFromEnv, writeAudit } from '@sendiz/db';
import { clientIp } from './security/request';
import { NextResponse } from 'next/server';
import { runFollowUps } from './billing-service';
import { db } from './db';

const MAX_BODY = 1_000_000;

/**
 * Shared webhook handling: verify the signature on the raw body, then apply exactly once.
 * 401 for a bad signature; 200 for processed, duplicate, ignored or rejected (recorded, no retry);
 * 500 on unexpected errors so the provider retries (the transaction rolled back).
 */
export async function handleWebhook(req: Request, provider: { verify: (raw: string, h: Headers) => boolean; parse: (raw: string, h: Headers) => NormalizedEvent } | null) {
  if (!provider) return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  if (!provider.verify(raw, req.headers)) {
    await writeAudit(db(), { action: 'webhook.signature_failed', meta: { provider: new URL(req.url).pathname.split('/').pop() }, ip: clientIp(req.headers) });
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }
  let ev: NormalizedEvent;
  let body: unknown;
  try {
    body = JSON.parse(raw);
    ev = provider.parse(raw, req.headers);
  } catch {
    return NextResponse.json({ error: 'Bad payload' }, { status: 400 });
  }
  try {
    const r = await applyBillingEvent(db(), ev, body, { seller: sellerFromEnv(), appUrl: process.env.APP_URL ?? '', mailer: resendMailer });
    if (r.status === 'rejected') console.warn('billing webhook rejected', ev.provider, ev.rawType, r.reason);
    await runFollowUps(r.followUps);
    return NextResponse.json({ ok: true, status: r.status });
  } catch (e) {
    console.error('billing webhook failed', ev.provider, ev.rawType, (e as Error).message);
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
  }
}
