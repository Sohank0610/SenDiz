/**
 * Alert channels beyond in-app + email (spec Phase 5 step 3).
 *
 * - In-app is always recorded (it is the notification history). Email, Telegram and WhatsApp
 *   follow each person's preferences per alert kind.
 * - By plan: Free = in-app + email; Starter and up add Telegram; Pro and Agency add WhatsApp
 *   (each WhatsApp alert uses one WhatsApp message from the org's allowance).
 * - WhatsApp needs a number with recorded consent and no STOP; Telegram needs a linked chat.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { PlanId } from '@sendiz/billing';
import type { DB } from './client';
import { chargeWa, orgPlan } from './metering';
import { notificationPreferences, userContacts, waMessages } from './schema';
import { metaWhatsApp, type WhatsAppClient } from './whatsapp';

export type AlertChannel = 'in_app' | 'email' | 'telegram' | 'whatsapp';

export const ALERT_KINDS = {
  publish_failed: 'A post failed to publish',
  publish_uncertain: 'A post may not have published',
  channel_expiring: 'A channel connection is about to expire',
  channel_broken: 'A channel stopped working',
  approval_decided: 'A client approved or asked for changes',
} as const;
export type AlertKind = keyof typeof ALERT_KINDS;

export const DEFAULT_CHANNELS: AlertChannel[] = ['in_app', 'email'];

export function planAlertChannels(plan: PlanId): AlertChannel[] {
  if (plan === 'free') return ['in_app', 'email'];
  if (plan === 'starter') return ['in_app', 'email', 'telegram'];
  return ['in_app', 'email', 'telegram', 'whatsapp'];
}

export interface TelegramSender {
  send(chatId: string, text: string): Promise<void>;
}

export function telegramBot(env = process.env, fetchImpl: typeof fetch = fetch): TelegramSender | null {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  return {
    async send(chatId, text) {
      const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Telegram error ${res.status}`);
    },
  };
}

export interface AlertExtras {
  telegram: TelegramSender | null;
  wa: WhatsAppClient | null;
  waCostMicros?: number;
}

export function alertExtrasFromEnv(env = process.env): AlertExtras {
  return { telegram: telegramBot(env), wa: metaWhatsApp(env), waCostMicros: Number(env.WHATSAPP_UTILITY_RATE_MICROS ?? 0) || 0 };
}

/** Resolve which channels each person gets for this kind (preferences ∩ plan). */
export async function resolveAlertChannels(db: DB, orgId: string, userIds: string[], kind: string): Promise<Map<string, AlertChannel[]>> {
  const { plan } = await orgPlan(db, orgId);
  const allowed = planAlertChannels(plan);
  const prefs = userIds.length
    ? await db.select().from(notificationPreferences).where(and(eq(notificationPreferences.orgId, orgId), eq(notificationPreferences.kind, kind), inArray(notificationPreferences.userId, userIds)))
    : [];
  const out = new Map<string, AlertChannel[]>();
  for (const u of userIds) {
    const chosen = (prefs.find((p) => p.userId === u)?.channels as AlertChannel[] | undefined) ?? DEFAULT_CHANNELS;
    out.set(u, [...new Set<AlertChannel>(['in_app', ...chosen])].filter((c) => allowed.includes(c)));
  }
  return out;
}

/** Telegram + WhatsApp delivery for one person. Failures are logged, never thrown. */
export async function sendExtraAlert(
  db: DB,
  a: { orgId: string; workspaceId: string | null; userId: string; title: string; body: string; actionUrl: string; channels: AlertChannel[]; refId: string },
  extras: AlertExtras,
): Promise<{ telegram: boolean; whatsapp: boolean }> {
  const sent = { telegram: false, whatsapp: false };
  if (!a.channels.includes('telegram') && !a.channels.includes('whatsapp')) return sent;
  const [c] = await db.select().from(userContacts).where(eq(userContacts.userId, a.userId));
  if (!c) return sent;
  if (a.channels.includes('telegram') && c.telegramChatId && extras.telegram) {
    try {
      await extras.telegram.send(c.telegramChatId, `${a.title}\n\n${a.body}\n\n${a.actionUrl}`);
      sent.telegram = true;
    } catch (e) {
      console.error('telegram alert failed', (e as Error).message);
    }
  }
  if (a.channels.includes('whatsapp') && c.whatsappE164 && c.whatsappConsentAt && !c.whatsappOptOutAt && extras.wa) {
    try {
      await chargeWa(db, { orgId: a.orgId, workspaceId: a.workspaceId, costMicros: extras.waCostMicros ?? 0, refId: a.refId });
      // Approved utility template "sendiz_alert": body {{1}} title, {{2}} details, {{3}} link.
      const id = await extras.wa.sendTemplate({
        to: c.whatsappE164,
        template: process.env.WHATSAPP_TEMPLATE_ALERT ?? 'sendiz_alert',
        language: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? 'en',
        bodyParams: [a.title, a.body, a.actionUrl],
        quickReplyPayloads: [],
      });
      await db.insert(waMessages).values({ orgId: a.orgId, userId: a.userId, direction: 'out', waMessageId: id, waPhone: c.whatsappE164, kind: 'alert', status: 'sent' });
      sent.whatsapp = true;
    } catch (e) {
      console.error('whatsapp alert failed', (e as Error).message);
    }
  }
  return sent;
}

// ------------------------------------------------------------------ Telegram linking

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Start linking: returns a one-time code for https://t.me/<bot>?start=<code> (15 minutes). */
export async function createTelegramLink(db: DB, userId: string, now = new Date()): Promise<string> {
  const code = randomBytes(16).toString('base64url');
  const expires = new Date(now.getTime() + 15 * 60_000);
  await db
    .insert(userContacts)
    .values({ userId, telegramLinkTokenHash: sha256(code), telegramLinkExpiresAt: expires, updatedAt: now })
    .onConflictDoUpdate({ target: userContacts.userId, set: { telegramLinkTokenHash: sha256(code), telegramLinkExpiresAt: expires, updatedAt: now } });
  return code;
}

/** Bot received "/start <code>": bind the chat. Returns true when linked. */
export async function completeTelegramLink(db: DB, code: string, chatId: string, now = new Date()): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return false;
  const [c] = await db.select().from(userContacts).where(eq(userContacts.telegramLinkTokenHash, sha256(code)));
  if (!c || !c.telegramLinkExpiresAt || c.telegramLinkExpiresAt < now) return false;
  await db.update(userContacts).set({ telegramChatId: chatId, telegramLinkTokenHash: null, telegramLinkExpiresAt: null, updatedAt: now }).where(eq(userContacts.userId, c.userId));
  return true;
}
