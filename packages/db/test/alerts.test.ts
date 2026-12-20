import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { completeTelegramLink, createTelegramLink, planAlertChannels, resolveAlertChannels, type AlertExtras } from '../src/alerts';
import { sendAlert, type Mail } from '../src/notify';
import { creditBalances, memberships, notificationPreferences, notifications, organizations, profiles, userContacts, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';
import type { WaTemplateSend, WhatsAppClient } from '../src/whatsapp';

let t: TestDb;
let owner: string, orgId: string, wsId: string;
const mails: Mail[] = [];
const tg: { chat: string; text: string }[] = [];
const wa: WaTemplateSend[] = [];
const waClient: WhatsAppClient = { sendTemplate: async (m) => (wa.push(m), `wamid.${wa.length}`), sendText: async () => 'x' };
const extras: AlertExtras = { telegram: { send: async (chat, text) => void tg.push({ chat, text }) }, wa: waClient };
const alert = () => ({ orgId, workspaceId: wsId, kind: 'publish_failed' as const, title: 'Post failed on X', body: 'Token expired.', actionUrl: 'https://x/fix', actionLabel: 'Fix', payload: { targetId: 't1' } });

beforeAll(async () => {
  t = await createTestDb();
  owner = await t.createUser('owner@example.test');
  await t.db.insert(profiles).values({ userId: owner, email: 'owner@example.test' }).onConflictDoNothing();
  const [org] = await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'free' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId: owner, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId, name: 'Cafe', slug: 'cafe' }).returning();
  wsId = ws!.id;
});
afterAll(async () => t?.close());

describe('alerts by plan and preference (Phase 5 step 3)', () => {
  it('plan rules: Free in-app+email, Starter adds Telegram, Pro/Agency add WhatsApp', () => {
    expect(planAlertChannels('free')).toEqual(['in_app', 'email']);
    expect(planAlertChannels('starter')).toContain('telegram');
    expect(planAlertChannels('starter')).not.toContain('whatsapp');
    expect(planAlertChannels('pro')).toContain('whatsapp');
  });

  it('Telegram linking: one-time code, expires in 15 minutes', async () => {
    const now = new Date();
    const code = await createTelegramLink(t.db, owner, now);
    expect(await completeTelegramLink(t.db, code, '555', new Date(now.getTime() + 16 * 60_000))).toBe(false);
    const code2 = await createTelegramLink(t.db, owner, now);
    expect(await completeTelegramLink(t.db, code2, '555', now)).toBe(true);
    expect(await completeTelegramLink(t.db, code2, '666', now)).toBe(false); // single use
    await t.db.update(userContacts).set({ whatsappE164: '+919800000009', whatsappConsentAt: now }).where(eq(userContacts.userId, owner));
  });

  it('Free plan: preferences for Telegram/WhatsApp are ignored', async () => {
    await t.db.insert(notificationPreferences).values({ userId: owner, orgId, kind: 'publish_failed', channels: ['telegram', 'whatsapp'] });
    await sendAlert(t.db, alert(), async (m) => void mails.push(m), extras);
    expect(tg).toHaveLength(0);
    expect(wa).toHaveLength(0);
    expect(mails).toHaveLength(0); // email was turned off in the preference
    expect((await t.db.select().from(notifications).where(eq(notifications.userId, owner))).length).toBe(1); // in-app always
  });

  it('Pro plan: Telegram and WhatsApp follow the preference; WhatsApp is metered; STOP is respected', async () => {
    await t.db.update(organizations).set({ plan: 'pro' }).where(eq(organizations.id, orgId));
    await sendAlert(t.db, alert(), async (m) => void mails.push(m), extras);
    expect(tg.at(-1)).toMatchObject({ chat: '555' });
    expect(wa.at(-1)!.bodyParams).toEqual(['Post failed on X', 'Token expired.', 'https://x/fix']);
    const [bal] = await t.db.select().from(creditBalances).where(eq(creditBalances.orgId, orgId));
    expect(bal!.waMessagesUsed).toBe(1);
    await t.db.update(userContacts).set({ whatsappOptOutAt: new Date() }).where(eq(userContacts.userId, owner));
    await sendAlert(t.db, alert(), async (m) => void mails.push(m), extras);
    expect(wa).toHaveLength(1);
  });

  it('no preference row → in-app + email', async () => {
    const m = await resolveAlertChannels(t.db, orgId, [owner], 'channel_expiring');
    expect(m.get(owner)).toEqual(['in_app', 'email']);
  });
});
