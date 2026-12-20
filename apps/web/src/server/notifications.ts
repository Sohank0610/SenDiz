'use server';
import { ALERT_KINDS, createTelegramLink, withUser } from '@sendiz/db';
import { notificationPreferences, notifications, userContacts } from '@sendiz/db/schema';
import { and, eq, isNull } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, currentUserOrThrow, guard, run } from '@/lib/action';
import { db } from '@/lib/db';

export async function markAllReadAction() {
  return run(async () => {
    const user = await currentUserOrThrow();
    await withUser(db(), user.id, (tx) => tx.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt))));
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

const CHANNELS = ['in_app', 'email', 'telegram', 'whatsapp'] as const;

/** Save which channels this person wants for each alert kind in the current org. */
export async function savePreferencesAction(input: { orgId: string; prefs: Record<string, string[]> }) {
  return run(async () => {
    const v = z.object({ orgId: z.string().uuid(), prefs: z.record(z.string(), z.array(z.enum(CHANNELS)).max(4)) }).parse(input);
    const access = await guard({ orgId: v.orgId });
    for (const [kind, channels] of Object.entries(v.prefs)) {
      if (!(kind in ALERT_KINDS)) continue;
      await withUser(db(), access.userId, (tx) =>
        tx
          .insert(notificationPreferences)
          .values({ userId: access.userId, orgId: v.orgId, kind, channels: [...new Set(channels)] })
          .onConflictDoUpdate({ target: [notificationPreferences.userId, notificationPreferences.orgId, notificationPreferences.kind], set: { channels: [...new Set(channels)], updatedAt: new Date() } }),
      );
    }
    revalidatePath('/app/settings/notifications');
    return undefined;
  });
}

/** Start Telegram linking; returns the t.me deep link (valid 15 minutes). */
export async function telegramLinkAction() {
  return run(async () => {
    const user = await currentUserOrThrow();
    const bot = process.env.TELEGRAM_BOT_USERNAME;
    if (!bot || !process.env.TELEGRAM_BOT_TOKEN) throw new ActionError('Telegram alerts are not set up on this server yet.');
    const code = await createTelegramLink(db(), user.id);
    return { url: `https://t.me/${bot}?start=${code}` };
  });
}

export async function disconnectTelegramAction() {
  return run(async () => {
    const user = await currentUserOrThrow();
    await db().update(userContacts).set({ telegramChatId: null, updatedAt: new Date() }).where(eq(userContacts.userId, user.id));
    revalidatePath('/app/settings/notifications');
    return undefined;
  });
}

/** Personal WhatsApp number for alerts. Consent is recorded with a time; STOP stays until START. */
export async function saveWhatsAppContactAction(input: { phone: string; consent: boolean }) {
  return run(async () => {
    const user = await currentUserOrThrow();
    const v = z.object({ phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Use the international format, like +919812345678.').or(z.literal('')), consent: z.boolean() }).parse(input);
    const phone = v.phone || null;
    const [cur] = await db().select().from(userContacts).where(eq(userContacts.userId, user.id));
    const same = cur?.whatsappE164 === phone;
    const values = {
      whatsappE164: phone,
      whatsappConsentAt: phone && v.consent ? (same && cur?.whatsappConsentAt ? cur.whatsappConsentAt : new Date()) : null,
      whatsappOptOutAt: same ? (cur?.whatsappOptOutAt ?? null) : null,
      updatedAt: new Date(),
    };
    await db().insert(userContacts).values({ userId: user.id, ...values }).onConflictDoUpdate({ target: userContacts.userId, set: values });
    revalidatePath('/app/settings/notifications');
    return { optedOut: !!values.whatsappOptOutAt };
  });
}
