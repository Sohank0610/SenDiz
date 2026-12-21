import { timingSafeEqual } from 'node:crypto';
import { completeTelegramLink, telegramBot, writeAudit } from '@sendiz/db';
import { clientIp } from '@/lib/security/request';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Telegram bot updates (set with setWebhook + secret_token). Only "/start <code>" is handled:
 * it links the chat to the SenDiz user who generated the code.
 */
export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return new Response('Not configured', { status: 503 });
  const got = Buffer.from(req.headers.get('x-telegram-bot-api-secret-token') ?? '');
  const want = Buffer.from(secret);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    await writeAudit(db(), { action: 'webhook.signature_failed', meta: { provider: 'telegram' }, ip: clientIp(req.headers) });
    return new Response('Forbidden', { status: 401 });
  }
  const raw = await req.text();
  if (raw.length > 100_000) return new Response('Too large', { status: 413 });
  let update: { message?: { chat?: { id?: number }; text?: string } };
  try {
    update = JSON.parse(raw);
  } catch {
    return new Response('Bad payload', { status: 400 });
  }
  const chatId = update.message?.chat?.id;
  const m = /^\/start\s+([A-Za-z0-9_-]{16,64})$/.exec(update.message?.text?.trim() ?? '');
  if (chatId && m) {
    const ok = await completeTelegramLink(db(), m[1]!, String(chatId));
    await telegramBot()?.send(String(chatId), ok ? 'Connected. SenDiz alerts will arrive here.' : 'That link has expired. Open SenDiz → Settings → Notifications and try again.').catch(() => undefined);
  }
  return new Response('ok');
}
