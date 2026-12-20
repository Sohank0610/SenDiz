import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from './client';
import { memberships, workspaceMembers, workspaces } from './schema';

export type OrgRole = 'owner' | 'admin' | 'member';
export type WorkspaceRole = 'manager' | 'editor' | 'viewer';

const ORG_RANK: Record<OrgRole, number> = { member: 1, admin: 2, owner: 3 };
const WS_RANK: Record<WorkspaceRole, number> = { viewer: 1, editor: 2, manager: 3 };

/** 404 for "not yours / doesn't exist" (never leak existence), 403 for "yours, but not allowed". */
export class AuthzError extends Error {
  constructor(
    public readonly status: 401 | 403 | 404,
    message: string,
  ) {
    super(message);
    this.name = 'AuthzError';
  }
}

const uuid = z.string().uuid();

export interface OrgAccess {
  userId: string;
  orgId: string;
  orgRole: OrgRole;
}
export interface WorkspaceAccess extends OrgAccess {
  workspaceId: string;
  workspaceRole: WorkspaceRole;
}

type OrgCheck = { userId: string | null | undefined; orgId: string; minOrgRole?: OrgRole };
type WsCheck = {
  userId: string | null | undefined;
  workspaceId: string;
  minWorkspaceRole?: WorkspaceRole;
};

/**
 * The single server-side authorization gate. Call it at the top of every server action and
 * route handler, with IDs taken from the URL (never from a client-sent role/plan).
 * RLS enforces the same rules again inside the database.
 */
export async function requireRole(db: DB, check: OrgCheck): Promise<OrgAccess>;
export async function requireRole(db: DB, check: WsCheck): Promise<WorkspaceAccess>;
export async function requireRole(
  db: DB,
  check: OrgCheck | WsCheck,
): Promise<OrgAccess | WorkspaceAccess> {
  const { userId } = check;
  if (!userId) throw new AuthzError(401, 'Sign in required');
  if (!uuid.safeParse(userId).success) throw new AuthzError(401, 'Sign in required');

  if ('workspaceId' in check) {
    if (!uuid.safeParse(check.workspaceId).success) throw new AuthzError(404, 'Not found');
    const rows = await db
      .select({
        orgId: workspaces.orgId,
        orgRole: memberships.orgRole,
        wsRole: workspaceMembers.role,
      })
      .from(workspaces)
      .innerJoin(
        memberships,
        and(eq(memberships.orgId, workspaces.orgId), eq(memberships.userId, userId)),
      )
      .leftJoin(
        workspaceMembers,
        and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.userId, userId)),
      )
      .where(eq(workspaces.id, check.workspaceId))
      .limit(1);
    const row = rows[0];
    if (!row) throw new AuthzError(404, 'Not found');
    const workspaceRole: WorkspaceRole | null =
      row.orgRole === 'owner' || row.orgRole === 'admin' ? 'manager' : (row.wsRole ?? null);
    if (!workspaceRole) throw new AuthzError(404, 'Not found');
    const min = check.minWorkspaceRole ?? 'viewer';
    if (WS_RANK[workspaceRole] < WS_RANK[min]) {
      throw new AuthzError(403, 'You do not have permission to do that in this workspace');
    }
    return {
      userId,
      orgId: row.orgId,
      orgRole: row.orgRole,
      workspaceId: check.workspaceId,
      workspaceRole,
    };
  }

  if (!uuid.safeParse(check.orgId).success) throw new AuthzError(404, 'Not found');
  const rows = await db
    .select({ orgRole: memberships.orgRole })
    .from(memberships)
    .where(and(eq(memberships.orgId, check.orgId), eq(memberships.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AuthzError(404, 'Not found');
  const min = check.minOrgRole ?? 'member';
  if (ORG_RANK[row.orgRole] < ORG_RANK[min]) {
    throw new AuthzError(403, 'You do not have permission to do that in this organization');
  }
  return { userId, orgId: check.orgId, orgRole: row.orgRole };
}

export function orgRoleAtLeast(role: OrgRole, min: OrgRole): boolean {
  return ORG_RANK[role] >= ORG_RANK[min];
}
