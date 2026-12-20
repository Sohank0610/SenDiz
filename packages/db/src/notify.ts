/**
 * Alerts to people (in-app + email). Used by the worker for failures and expiring channels, and
 * by the web app. Email goes through Resend; without a key (local dev) it is logged instead.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import { alertExtrasFromEnv, resolveAlertChannels, sendExtraAlert, type AlertExtras } from './alerts';
import type { DB } from './client';
import { memberships, notifications, profiles, workspaceMembers } from './schema';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type Mailer = (mail: Mail) => Promise<void>;

export const resendMailer: Mailer = async (mail) => {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === 'production') throw new Error('RESEND_API_KEY is not set');
    console.info(`[email:dev] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM ?? 'SenDiz <no-reply@sendiz.app>', to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Resend error ${res.status}`);
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Workspace managers plus org owners/admins (and an extra user, e.g. the post author). */
export async function workspaceAlertRecipients(db: DB, orgId: string, workspaceId: string, extraUserId?: string | null) {
  const managers = await db.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'manager')));
  const admins = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.orgId, orgId), or(eq(memberships.orgRole, 'owner'), eq(memberships.orgRole, 'admin'))));
  const ids = [...new Set([...managers, ...admins].map((r) => r.userId).concat(extraUserId ? [extraUserId] : []))];
  if (!ids.length) return [];
  return db.select({ userId: profiles.userId, email: profiles.email, name: profiles.fullName }).from(profiles).where(inArray(profiles.userId, ids));
}

export interface AlertInput {
  orgId: string;
  workspaceId: string;
  kind: 'publish_failed' | 'channel_expiring' | 'channel_broken' | 'publish_uncertain' | 'approval_decided' | 'approval_comment';
  title: string;
  body: string;
  actionUrl: string;
  actionLabel: string;
  payload: Record<string, unknown>;
  extraUserId?: string | null;
}

/**
 * In-app notification to every recipient, then email / Telegram / WhatsApp per each person's
 * preferences and the org's plan. Returns the number of people alerted.
 */
export async function sendAlert(db: DB, a: AlertInput, mailer: Mailer = resendMailer, extras: AlertExtras = alertExtrasFromEnv()): Promise<number> {
  const people = await workspaceAlertRecipients(db, a.orgId, a.workspaceId, a.extraUserId);
  const now = new Date();
  if (!people.length) return 0;
  const channels = await resolveAlertChannels(db, a.orgId, people.map((p) => p.userId), a.kind);
  await db.insert(notifications).values(
    people.map((p) => ({ orgId: a.orgId, userId: p.userId, kind: a.kind, channel: 'in_app' as const, payload: { ...a.payload, title: a.title, body: a.body, actionUrl: a.actionUrl }, sentAt: now })),
  );
  await Promise.all(
    people.map(async (p) => {
      const ch = channels.get(p.userId) ?? ['in_app', 'email'];
      if (ch.includes('email')) {
        await mailer({
          to: p.email,
          subject: a.title,
          text: `${a.body}\n\n${a.actionLabel}: ${a.actionUrl}`,
          html: `<p>${escapeHtml(a.body)}</p><p><a href="${escapeHtml(a.actionUrl)}">${escapeHtml(a.actionLabel)}</a></p>`,
        }).catch((e) => console.error('alert email failed', (e as Error).message));
      }
      await sendExtraAlert(db, { orgId: a.orgId, workspaceId: a.workspaceId, userId: p.userId, title: a.title, body: a.body, actionUrl: a.actionUrl, channels: ch, refId: String(a.payload.targetId ?? a.payload.postId ?? a.kind) }, extras);
    }),
  );
  return people.length;
}

export type OrgAlertKind = 'billing_past_due' | 'billing_halted' | 'billing_receipt' | 'billing_mismatch' | 'workspaces_suspended';

/** In-app + email alert to an org's owners and admins (billing events). */
export async function sendOrgAlert(
  db: DB,
  a: { orgId: string; kind: OrgAlertKind; title: string; body: string; actionUrl: string; actionLabel: string; payload?: Record<string, unknown> },
  mailer: Mailer = resendMailer,
): Promise<number> {
  const admins = await db.select({ userId: memberships.userId }).from(memberships).where(and(eq(memberships.orgId, a.orgId), or(eq(memberships.orgRole, 'owner'), eq(memberships.orgRole, 'admin'))));
  if (!admins.length) return 0;
  const people = await db.select({ userId: profiles.userId, email: profiles.email }).from(profiles).where(inArray(profiles.userId, admins.map((r) => r.userId)));
  const now = new Date();
  if (!people.length) return 0;
  await db.insert(notifications).values(people.map((p) => ({ orgId: a.orgId, userId: p.userId, kind: a.kind, channel: 'in_app' as const, payload: { ...(a.payload ?? {}), title: a.title, body: a.body, actionUrl: a.actionUrl }, sentAt: now })));
  await Promise.all(
    people.map((p) =>
      mailer({
        to: p.email,
        subject: a.title,
        text: `${a.body}\n\n${a.actionLabel}: ${a.actionUrl}`,
        html: `<p>${escapeHtml(a.body)}</p><p><a href="${escapeHtml(a.actionUrl)}">${escapeHtml(a.actionLabel)}</a></p>`,
      }).catch((e) => console.error('billing email failed', (e as Error).message)),
    ),
  );
  return people.length;
}
