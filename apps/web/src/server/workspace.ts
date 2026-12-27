'use server';
import { randomUUID } from 'node:crypto';
import { activeWorkspacePacks, withUser, writeAudit } from '@sendiz/db';
import { organizations, workspaceMembers, workspaces } from '@sendiz/db/schema';
import { effectivePlan, workspaceLimit } from '@sendiz/billing';
import { LANGUAGES } from '@sendiz/ai';
import { and, count, eq } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, requestIp, run } from '@/lib/action';
import { db } from '@/lib/db';
import { slugify } from '@/lib/tenancy';

const LANG_CODES = LANGUAGES.map((l) => l.code) as [string, ...string[]];

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const tz = z.string().max(64).refine(isValidTimeZone, 'Unknown time zone');

const createSchema = z.object({
  orgId: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  timezone: tz,
  primaryLanguage: z.enum(LANG_CODES),
});

/** Plan limit is read from the DB (plan, trial, packs), never from the client. */
async function assertWorkspaceQuota(orgId: string) {
  const [org] = await db()
    .select({ plan: organizations.plan, trialEndsAt: organizations.trialEndsAt })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  if (!org) throw new ActionError('Organization not found.');
  const plan = effectivePlan(org.plan, org.trialEndsAt);
  const max = workspaceLimit(plan, await activeWorkspacePacks(db(), orgId));
  const [{ n } = { n: 0 }] = await db().select({ n: count() }).from(workspaces).where(eq(workspaces.orgId, orgId));
  if (n >= max) {
    throw new ActionError(`Your plan allows ${max} workspace${max === 1 ? '' : 's'}. Upgrade or add a workspace pack to create more.`);
  }
  return n;
}

/**
 * Create a workspace. During onboarding (the org has no workspace yet) the owner may create the
 * first one before enrolling MFA; afterwards MFA is required like every admin action.
 */
export async function createWorkspaceAction(input: z.input<typeof createSchema>) {
  return run(async () => {
    const v = createSchema.parse(input);
    const [{ n } = { n: 0 }] = await db().select({ n: count() }).from(workspaces).where(eq(workspaces.orgId, v.orgId));
    const access = await guard({ orgId: v.orgId, minOrgRole: 'admin', requireMfa: n > 0 });
    await assertWorkspaceQuota(v.orgId);
    const base = slugify(v.name);
    const ws = await withUser(db(), access.userId, async (tx) => {
      for (let i = 0; i < 20; i++) {
        const slug = i === 0 ? base : `${base}-${i + 1}`;
        const [taken] = await tx
          .select({ id: workspaces.id })
          .from(workspaces)
          .where(and(eq(workspaces.orgId, v.orgId), eq(workspaces.slug, slug)));
        if (taken) continue;
        // No RETURNING: its row must pass the SELECT policy, which looks the workspace up by id and
        // cannot see a row inserted by the same statement, so Postgres refuses the insert.
        const id = randomUUID();
        await tx
          .insert(workspaces)
          .values({ id, orgId: v.orgId, name: v.name, slug, timezone: v.timezone, primaryLanguage: v.primaryLanguage });
        return { id, slug };
      }
      throw new ActionError('Choose a different workspace name.');
    });
    await writeAudit(db(), {
      action: 'workspace.created',
      orgId: v.orgId,
      actorUserId: access.userId,
      targetType: 'workspace',
      targetId: ws.id,
      ip: await requestIp(),
    });
    revalidatePath('/app', 'layout');
    return ws;
  });
}

const updateSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  timezone: tz,
  primaryLanguage: z.enum(LANG_CODES),
  brandColor: z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/), z.literal('')]).optional(),
  requireApproval: z.boolean(),
  autoApproveHours: z.union([z.number().int().min(6).max(72), z.null()]),
});

export async function updateWorkspaceAction(input: z.input<typeof updateSchema>) {
  return run(async () => {
    const v = updateSchema.parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await withUser(db(), access.userId, (tx) =>
      tx
        .update(workspaces)
        .set({
          name: v.name,
          timezone: v.timezone,
          primaryLanguage: v.primaryLanguage,
          brandColor: v.brandColor || null,
          requireApproval: v.requireApproval,
          autoApproveHours: v.autoApproveHours,
        })
        .where(eq(workspaces.id, v.workspaceId)),
    );
    await writeAudit(db(), {
      action: 'workspace.updated',
      orgId: access.orgId,
      actorUserId: access.userId,
      targetType: 'workspace',
      targetId: v.workspaceId,
      ip: await requestIp(),
    });
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

export async function deleteWorkspaceAction(input: { workspaceId: string }) {
  return run(async () => {
    const workspaceId = z.string().uuid().parse(input.workspaceId);
    const ws = await guard({ workspaceId });
    await guard({ orgId: ws.orgId, minOrgRole: 'admin' });
    await withUser(db(), ws.userId, (tx) => tx.delete(workspaces).where(eq(workspaces.id, workspaceId)));
    await writeAudit(db(), {
      action: 'workspace.deleted',
      orgId: ws.orgId,
      actorUserId: ws.userId,
      targetType: 'workspace',
      targetId: workspaceId,
      ip: await requestIp(),
    });
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

const assignSchema = z.object({
  workspaceId: z.string().uuid(),
  userId: z.string().uuid(),
  role: z.enum(['manager', 'editor', 'viewer']).nullable(),
});

/** Assign / change / remove a member's role in one workspace (org admins only). */
export async function assignWorkspaceMemberAction(input: z.input<typeof assignSchema>) {
  return run(async () => {
    const v = assignSchema.parse(input);
    const ws = await guard({ workspaceId: v.workspaceId });
    const admin = await guard({ orgId: ws.orgId, minOrgRole: 'admin' });
    await withUser(db(), admin.userId, async (tx) => {
      if (v.role === null) {
        await tx
          .delete(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, v.workspaceId), eq(workspaceMembers.userId, v.userId)));
      } else {
        await tx
          .insert(workspaceMembers)
          .values({ workspaceId: v.workspaceId, userId: v.userId, role: v.role })
          .onConflictDoUpdate({
            target: [workspaceMembers.workspaceId, workspaceMembers.userId],
            set: { role: v.role },
          });
      }
    });
    await writeAudit(db(), {
      action: v.role === null ? 'member.workspace_unassigned' : 'member.workspace_assigned',
      orgId: ws.orgId,
      actorUserId: admin.userId,
      targetType: 'user',
      targetId: v.userId,
      meta: { workspaceId: v.workspaceId, role: v.role },
      ip: await requestIp(),
    });
    revalidatePath('/app', 'layout');
    return undefined;
  });
}
