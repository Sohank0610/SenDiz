import { createHash } from 'node:crypto';
import type { DB } from './client';
import { auditLogs } from './schema';

export type AuditAction =
  | 'auth.login'
  | 'brand_voice.learned'
  | 'billing.checkout_started'
  | 'billing.plan_change_requested'
  | 'billing.cancel_requested'
  | 'auth.login_failed'
  | 'auth.locked_out'
  | 'auth.logout'
  | 'auth.signup'
  | 'auth.otp_sent'
  | 'auth.password_changed'
  | 'auth.mfa_enrolled'
  | 'auth.mfa_removed'
  | 'auth.sessions_revoked'
  | 'org.created'
  | 'org.updated'
  | 'workspace.created'
  | 'workspace.updated'
  | 'workspace.deleted'
  | 'member.invited'
  | 'member.invite_revoked'
  | 'member.joined'
  | 'member.role_changed'
  | 'member.removed'
  | 'member.workspace_assigned'
  | 'member.workspace_unassigned'
  | 'approval.sent'
  | 'approval.decided'
  | 'portal.access_created'
  | 'portal.access_revoked'
  | 'admin.plan_override'
  | 'admin.trial_extended'
  | 'admin.flag_changed'
  | 'admin.refund'
  | 'admin.impersonation_started'
  | 'admin.impersonation_ended'
  | 'admin.dead_letter_retry'
  | 'admin.webhook_replay'
  | 'authz.denied';

export interface AuditEntry {
  action: AuditAction;
  orgId?: string | null;
  actorUserId?: string | null;
  actorReviewerId?: string | null;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  ip?: string | null;
}

/** Salted hash so logs can correlate abuse from one IP without storing the raw address. */
export function hashIp(ip: string | null | undefined, salt = process.env.IP_HASH_SALT ?? ''): string | null {
  if (!ip) return null;
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

/** Append-only write through the server connection (audit_logs has no client INSERT grant). */
export async function writeAudit(db: DB, e: AuditEntry): Promise<void> {
  await db.insert(auditLogs).values({
    action: e.action,
    orgId: e.orgId ?? null,
    actorUserId: e.actorUserId ?? null,
    actorReviewerId: e.actorReviewerId ?? null,
    targetType: e.targetType ?? null,
    targetId: e.targetId ?? null,
    meta: e.meta ?? {},
    ipHash: hashIp(e.ip),
  });
}
