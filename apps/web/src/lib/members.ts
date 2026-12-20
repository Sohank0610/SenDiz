import 'server-only';
import { withUser } from '@sendiz/db';
import { invites, memberships, profiles, workspaceMembers } from '@sendiz/db/schema';
import { and, asc, eq, gt, isNull } from '@sendiz/db/orm';
import { db } from './db';

export async function listOrgMembers(userId: string, orgId: string) {
  return withUser(db(), userId, (tx) =>
    tx
      .select({
        userId: memberships.userId,
        orgRole: memberships.orgRole,
        email: profiles.email,
        fullName: profiles.fullName,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .leftJoin(profiles, eq(profiles.userId, memberships.userId))
      .where(eq(memberships.orgId, orgId))
      .orderBy(asc(memberships.createdAt)),
  );
}

export async function listPendingInvites(userId: string, orgId: string) {
  return withUser(db(), userId, (tx) =>
    tx
      .select({ id: invites.id, email: invites.email, orgRole: invites.orgRole, expiresAt: invites.expiresAt })
      .from(invites)
      .where(and(eq(invites.orgId, orgId), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())))
      .orderBy(asc(invites.createdAt)),
  );
}

export async function listWorkspaceAssignments(userId: string, workspaceId: string) {
  return withUser(db(), userId, (tx) =>
    tx
      .select({ userId: workspaceMembers.userId, role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId)),
  );
}
