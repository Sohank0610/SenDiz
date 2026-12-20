'use server';
import { randomBytes } from 'node:crypto';
import { AuthzError, requireRole, withUser, writeAudit } from '@sendiz/db';
import { organizations, profiles } from '@sendiz/db/schema';
import { validateGstin } from '@sendiz/billing';
import { eq, sql } from '@sendiz/db/orm';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, currentUserOrThrow, guard, requestIp, run } from '@/lib/action';
import { db } from '@/lib/db';
import { ORG_COOKIE, slugify } from '@/lib/tenancy';

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 60 * 60 * 24 * 365,
};

const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(80),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
});

/** Onboarding step 1. Currency (INR/USD) and billing provider are derived from country in SQL. */
export async function createOrgAction(input: z.input<typeof createOrgSchema>) {
  return run(async () => {
    const user = await currentUserOrThrow();
    const { name, country } = createOrgSchema.parse(input);
    const slug = `${slugify(name)}-${randomBytes(3).toString('hex')}`;
    const orgId = await withUser(db(), user.id, async (tx) => {
      const r = await tx.execute<{ id: string }>(
        sql`select app.create_organization(${name}, ${slug}, ${country}) as id`,
      );
      const rows = (Array.isArray(r) ? r : (r as unknown as { rows: { id: string }[] }).rows) as { id: string }[];
      return rows[0]!.id;
    });
    await writeAudit(db(), { action: 'org.created', orgId, actorUserId: user.id, meta: { country }, ip: await requestIp() });
    (await cookies()).set(ORG_COOKIE, orgId, COOKIE_OPTS);
    return { orgId };
  });
}

const userTypeSchema = z.object({ userType: z.enum(['agency', 'freelancer', 'smb', 'creator']) });

/** Onboarding step 2. */
export async function setUserTypeAction(input: z.input<typeof userTypeSchema>) {
  return run(async () => {
    const user = await currentUserOrThrow();
    const { userType } = userTypeSchema.parse(input);
    await withUser(db(), user.id, (tx) =>
      tx.update(profiles).set({ userType }).where(eq(profiles.userId, user.id)),
    );
    return undefined;
  });
}

/** Org switcher: the cookie is only set after membership is verified. */
export async function switchOrgAction(orgId: string) {
  return run(async () => {
    const user = await currentUserOrThrow();
    await requireRole(db(), { userId: user.id, orgId });
    (await cookies()).set(ORG_COOKIE, orgId, COOKIE_OPTS);
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

const updateOrgSchema = z.object({
  orgId: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  billingStateCode: z.union([z.string().regex(/^\d{2}$/), z.literal('')]).optional(),
  gstin: z.string().trim().toUpperCase().max(15).optional(),
  billingAddress: z.string().trim().max(500).optional(),
});

export async function updateOrgAction(input: z.input<typeof updateOrgSchema>) {
  return run(async () => {
    const v = updateOrgSchema.parse(input);
    const access = await guard({ orgId: v.orgId, minOrgRole: 'admin' });
    const stateCode = v.billingStateCode || null;
    let gstin: string | null = null;
    if (v.gstin) {
      const check = validateGstin(v.gstin, stateCode);
      if (!check.ok) throw new ActionError(check.error);
      gstin = v.gstin;
    }
    await withUser(db(), access.userId, (tx) =>
      tx
        .update(organizations)
        .set({ name: v.name, billingStateCode: stateCode, gstin, billingAddress: v.billingAddress || null })
        .where(eq(organizations.id, v.orgId)),
    );
    await writeAudit(db(), { action: 'org.updated', orgId: v.orgId, actorUserId: access.userId, ip: await requestIp() });
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

export async function deleteOrgAction(input: { orgId: string; confirmName: string }) {
  return run(async () => {
    const orgId = z.string().uuid().parse(input.orgId);
    const access = await guard({ orgId, minOrgRole: 'owner' });
    const deleted = await withUser(db(), access.userId, async (tx) => {
      const [org] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId));
      if (!org || org.name !== input.confirmName) throw new ActionError('Type the organization name exactly to confirm.');
      return tx.delete(organizations).where(eq(organizations.id, orgId)).returning({ id: organizations.id });
    });
    if (deleted.length === 0) throw new AuthzError(403, 'Only the owner can delete the organization.');
    await writeAudit(db(), { action: 'org.updated', orgId, actorUserId: access.userId, meta: { deleted: true }, ip: await requestIp() });
    (await cookies()).delete(ORG_COOKIE);
    return undefined;
  });
}

const profileSchema = z.object({ fullName: z.string().trim().min(1).max(80) });

export async function updateProfileAction(input: z.input<typeof profileSchema>) {
  return run(async () => {
    const user = await currentUserOrThrow();
    const { fullName } = profileSchema.parse(input);
    await withUser(db(), user.id, (tx) => tx.update(profiles).set({ fullName }).where(eq(profiles.userId, user.id)));
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

/** Onboarding step 4 finished or skipped. */
/** Onboarding step 5 done (first AI post written or skipped). */
/** Step 5 done. With a post id, onboarding continues to step 6 (schedule + client preview). */
export async function finishAiStepAction(postId?: string) {
  return run(async () => {
    await currentUserOrThrow();
    const jar = await cookies();
    jar.set('sdz_onb_ai', 'done', COOKIE_OPTS);
    if (postId && /^[0-9a-f-]{36}$/i.test(postId)) jar.set('sdz_onb_post', postId, COOKIE_OPTS);
    else jar.set('sdz_onb_preview', 'done', COOKIE_OPTS);
    return undefined;
  });
}

export async function finishPreviewStepAction() {
  return run(async () => {
    await currentUserOrThrow();
    const jar = await cookies();
    jar.set('sdz_onb_preview', 'done', COOKIE_OPTS);
    jar.delete('sdz_onb_post');
    return undefined;
  });
}

export async function finishChannelStepAction() {
  return run(async () => {
    await currentUserOrThrow();
    (await cookies()).set('sdz_onb_channels', 'done', COOKIE_OPTS);
    return undefined;
  });
}
