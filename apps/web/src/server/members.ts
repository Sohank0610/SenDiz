'use server';
import { randomBytes } from 'node:crypto';
import { withUser, writeAudit } from '@sendiz/db';
import { invites, memberships, organizations, workspaces } from '@sendiz/db/schema';
import { effectivePlan, seatLimit } from '@sendiz/billing';
import { and, count, eq, gt, inArray, isNull, sql } from '@sendiz/db/orm';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, currentUserOrThrow, guard, requestIp, run } from '@/lib/action';
import { db } from '@/lib/db';
import { escapeHtml, sendEmail } from '@/lib/email';
import { limit } from '@/lib/security/rate-limit';
import { revokeAllSessions } from '@/lib/sessions';
import { ORG_COOKIE } from '@/lib/tenancy';
import { INVITE_TTL_DAYS, hashToken } from '@/lib/tokens';

const inviteSchema = z.object({
  orgId: z.string().uuid(),
  email: z.string().trim().toLowerCase().email().max(254),
  orgRole: z.enum(['admin', 'member']),
  workspaceIds: z.array(z.string().uuid()).max(100).default([]),
});

export async function inviteMemberAction(input: z.input<typeof inviteSchema>) {
  return run(async () => {
    const v = inviteSchema.parse(input);
    const access = await guard({ orgId: v.orgId, minOrgRole: 'admin' });
    const rl = await limit('invite:org', v.orgId, 30, '1 h');
    if (!rl.success) throw new ActionError('Too many invites sent. Try again later.');

    const [org] = await db()
      .select({ name: organizations.name, plan: organizations.plan, trialEndsAt: organizations.trialEndsAt })
      .from(organizations)
      .where(eq(organizations.id, v.orgId));
    if (!org) throw new ActionError('Organization not found.');
    const seats = seatLimit(effectivePlan(org.plan, org.trialEndsAt));
    if (seats !== null) {
      const [{ m } = { m: 0 }] = await db().select({ m: count() }).from(memberships).where(eq(memberships.orgId, v.orgId));
      const [{ p } = { p: 0 }] = await db()
        .select({ p: count() })
        .from(invites)
        .where(and(eq(invites.orgId, v.orgId), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())));
      if (m + p >= seats) throw new ActionError('The Free plan has 1 seat. Upgrade to invite teammates (paid plans have unlimited seats).');
    }
    // Workspace ids must belong to this org (they are re-checked in app.accept_invite too).
    const wsIds = v.workspaceIds.length
      ? (
          await db()
            .select({ id: workspaces.id })
            .from(workspaces)
            .where(and(eq(workspaces.orgId, v.orgId), inArray(workspaces.id, v.workspaceIds)))
        ).map((w) => w.id)
      : [];

    const token = randomBytes(32).toString('base64url'); // 256-bit, only the hash is stored
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
    const [row] = await withUser(db(), access.userId, (tx) =>
      tx
        .insert(invites)
        .values({
          orgId: v.orgId,
          email: v.email,
          orgRole: v.orgRole,
          workspaceIds: wsIds,
          tokenHash: hashToken(token),
          invitedBy: access.userId,
          expiresAt,
        })
        .returning({ id: invites.id }),
    );
    const link = `${process.env.APP_URL}/invite/${token}`;
    await sendEmail({
      to: v.email,
      subject: `You're invited to ${org.name} on SenDiz`,
      text: `${access.user.fullName ?? access.user.email} invited you to join ${org.name} on SenDiz.\n\nAccept the invite: ${link}\n\nThis link expires in ${INVITE_TTL_DAYS} days.`,
      html: `<p>${escapeHtml(access.user.fullName ?? access.user.email)} invited you to join <b>${escapeHtml(org.name)}</b> on SenDiz.</p><p><a href="${link}">Accept the invite</a></p><p>This link expires in ${INVITE_TTL_DAYS} days.</p>`,
    });
    await writeAudit(db(), {
      action: 'member.invited',
      orgId: v.orgId,
      actorUserId: access.userId,
      targetType: 'invite',
      targetId: row!.id,
      meta: { role: v.orgRole, workspaces: wsIds.length },
      ip: await requestIp(),
    });
    revalidatePath('/app/settings/members');
    return undefined;
  });
}

export async function revokeInviteAction(input: { orgId: string; inviteId: string }) {
  return run(async () => {
    const orgId = z.string().uuid().parse(input.orgId);
    const inviteId = z.string().uuid().parse(input.inviteId);
    const access = await guard({ orgId, minOrgRole: 'admin' });
    await withUser(db(), access.userId, (tx) =>
      tx.delete(invites).where(and(eq(invites.id, inviteId), eq(invites.orgId, orgId))),
    );
    await writeAudit(db(), { action: 'member.invite_revoked', orgId, actorUserId: access.userId, targetType: 'invite', targetId: inviteId, ip: await requestIp() });
    revalidatePath('/app/settings/members');
    return undefined;
  });
}

export async function acceptInviteAction(token: string) {
  return run(async () => {
    const user = await currentUserOrThrow();
    const t = z.string().min(20).max(100).parse(token);
    let orgId: string;
    try {
      orgId = await withUser(db(), user.id, async (tx) => {
        const r = await tx.execute<{ id: string }>(sql`select app.accept_invite(${hashToken(t)}) as id`);
        const rows = (Array.isArray(r) ? r : (r as unknown as { rows: { id: string }[] }).rows) as { id: string }[];
        return rows[0]!.id;
      });
    } catch (e) {
      const msg = String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message);
      if (msg.includes('different email')) throw new ActionError('This invite was sent to a different email address. Sign in with that email to accept it.');
      throw new ActionError('This invite is invalid or has expired. Ask for a new one.');
    }
    await writeAudit(db(), { action: 'member.joined', orgId, actorUserId: user.id, ip: await requestIp() });
    (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    return { orgId };
  });
}

const roleSchema = z.object({
  orgId: z.string().uuid(),
  userId: z.string().uuid(),
  orgRole: z.enum(['owner', 'admin', 'member']),
});

/** Role change: RLS + the membership trigger enforce owner rules; sessions are revoked after. */
export async function changeMemberRoleAction(input: z.input<typeof roleSchema>) {
  return run(async () => {
    const v = roleSchema.parse(input);
    const access = await guard({ orgId: v.orgId, minOrgRole: 'admin' });
    if (v.orgRole === 'owner' && access.orgRole !== 'owner') throw new ActionError('Only an owner can make someone an owner.');
    if (v.userId === access.userId) throw new ActionError('You cannot change your own role.');
    let updated: { userId: string }[];
    try {
      updated = await withUser(db(), access.userId, (tx) =>
        tx
          .update(memberships)
          .set({ orgRole: v.orgRole })
          .where(and(eq(memberships.orgId, v.orgId), eq(memberships.userId, v.userId)))
          .returning({ userId: memberships.userId }),
      );
    } catch {
      throw new ActionError('Only an owner can change an owner, and every organization needs one owner.');
    }
    if (updated.length === 0) throw new ActionError('Member not found.');
    await revokeAllSessions(v.userId);
    await writeAudit(db(), { action: 'member.role_changed', orgId: v.orgId, actorUserId: access.userId, targetType: 'user', targetId: v.userId, meta: { orgRole: v.orgRole }, ip: await requestIp() });
    revalidatePath('/app/settings/members');
    return undefined;
  });
}

export async function removeMemberAction(input: { orgId: string; userId: string }) {
  return run(async () => {
    const orgId = z.string().uuid().parse(input.orgId);
    const userId = z.string().uuid().parse(input.userId);
    const self = await currentUserOrThrow();
    const access =
      userId === self.id
        ? await guard({ orgId }) // leaving the org
        : await guard({ orgId, minOrgRole: 'admin' });
    let removed: { userId: string }[];
    try {
      removed = await withUser(db(), access.userId, (tx) =>
        tx
          .delete(memberships)
          .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
          .returning({ userId: memberships.userId }),
      );
    } catch {
      throw new ActionError('Only an owner can remove an owner, and every organization needs one owner.');
    }
    if (removed.length === 0) throw new ActionError('Member not found.');
    await revokeAllSessions(userId);
    await writeAudit(db(), { action: 'member.removed', orgId, actorUserId: access.userId, targetType: 'user', targetId: userId, ip: await requestIp() });
    if (userId === self.id) (await cookies()).delete(ORG_COOKIE);
    revalidatePath('/app', 'layout');
    return undefined;
  });
}
