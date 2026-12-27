import 'server-only';
import {
  AuthzError,
  captureError,
  DomainError,
  QuotaError,
  requireRole,
  writeAudit,
  type OrgAccess,
  type OrgRole,
  type WorkspaceAccess,
  type WorkspaceRole,
} from '@sendiz/db';
import { workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { headers } from 'next/headers';
import { ZodError } from 'zod';
import { getMfaState, getSessionUser, type SessionUser } from './auth';
import { db } from './db';
import { limit } from './security/rate-limit';
import { clientIp } from './security/request';
import { twoFactorOn } from './two-factor';

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]>; quota?: QuotaKind };

/** Which allowance ran out (the UI shows the buy-pack / upgrade modal). */
export type QuotaKind = 'ai' | 'x' | 'posts' | 'spend' | 'wa';

interface GuardBase {
  /** Owners/admins must have a verified second factor (aal2). Default true. */
  requireMfa?: boolean;
}
type OrgGuard = GuardBase & { orgId: string; minOrgRole?: OrgRole };
type WsGuard = GuardBase & { workspaceId: string; minWorkspaceRole?: WorkspaceRole };

export async function currentUserOrThrow(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AuthzError(401, 'Sign in required');
  const rl = await limit('action:user', user.id, 60, '1 m');
  if (!rl.success) throw new ActionError(`Too many requests. Try again in ${rl.retryAfter}s.`);
  return user;
}

/**
 * Server-side gate for every mutating action: session -> per-user rate limit -> requireRole
 * (IDs from the URL/form are verified against the DB, never trusted) -> MFA for privileged roles.
 */
export async function guard(g: OrgGuard): Promise<OrgAccess & { user: SessionUser }>;
export async function guard(g: WsGuard): Promise<WorkspaceAccess & { user: SessionUser }>;
export async function guard(g: OrgGuard | WsGuard) {
  const user = await currentUserOrThrow();
  let access: OrgAccess | WorkspaceAccess;
  try {
    access =
      'workspaceId' in g
        ? await requireRole(db(), { userId: user.id, workspaceId: g.workspaceId, minWorkspaceRole: g.minWorkspaceRole })
        : await requireRole(db(), { userId: user.id, orgId: g.orgId, minOrgRole: g.minOrgRole });
  } catch (e) {
    if (e instanceof AuthzError && e.status === 403) {
      await writeAudit(db(), {
        action: 'authz.denied',
        orgId: 'orgId' in g ? g.orgId : null,
        actorUserId: user.id,
        meta: { required: 'minOrgRole' in g ? g.minOrgRole : (g as WsGuard).minWorkspaceRole },
        ip: clientIp(await headers()),
      });
    }
    throw e;
  }
  // Workspaces above the plan's limit (e.g. after a halted payment) are read-only.
  if ('workspaceId' in g && g.minWorkspaceRole && g.minWorkspaceRole !== 'viewer') {
    const [ws] = await db().select({ suspendedAt: workspaces.suspendedAt }).from(workspaces).where(eq(workspaces.id, g.workspaceId));
    if (ws?.suspendedAt) throw new ActionError('This workspace is read-only on your current plan. Upgrade or add a workspace pack to edit it again.');
  }
  const privileged = access.orgRole === 'owner' || access.orgRole === 'admin';
  const needsPrivilege = 'minOrgRole' in g && (g.minOrgRole === 'admin' || g.minOrgRole === 'owner');
  if (twoFactorOn() && privileged && needsPrivilege && g.requireMfa !== false) {
    const mfa = await getMfaState();
    if (mfa.currentLevel !== 'aal2') {
      throw new AuthzError(403, 'Set up and verify two-factor authentication to do this.');
    }
  }
  return { ...access, user };
}

/** A user-facing error message (safe to show). */
export class ActionError extends Error {
  constructor(
    message: string,
    public quota?: QuotaKind,
  ) {
    super(message);
  }
}

export async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof AuthzError) return { ok: false, error: e.message };
    if (e instanceof DomainError) return { ok: false, error: e.message };
    if (e instanceof ActionError) return { ok: false, error: e.message, ...(e.quota ? { quota: e.quota } : {}) };
    if (e instanceof QuotaError) return { ok: false, error: e.message, quota: e.kind };
    if (e instanceof ZodError) {
      return { ok: false, error: 'Please check the highlighted fields.', fieldErrors: e.flatten().fieldErrors as Record<string, string[]> };
    }
    // next/navigation redirect() and notFound() throw control-flow errors: rethrow them.
    if (e && typeof e === 'object' && 'digest' in e) throw e;
    console.error(e);
    // Postgres "insufficient_privilege" (42501) means RLS or a grant refused the query: alert on it.
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === '42501') await writeAudit(db(), { action: 'security.rls_denied', meta: { message: String((e as Error).message).slice(0, 200) } }).catch(() => {});
    await captureError(e, { service: 'web', tags: { where: 'server_action' } });
    return { ok: false, error: 'Something went wrong. Please try again.' };
  }
}

export async function requestIp(): Promise<string> {
  return clientIp(await headers());
}
