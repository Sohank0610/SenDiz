'use server';
import { cancelAccountDeletion, cancelOrgDeletion, recordConsent, requestAccountDeletion, requestOrgDeletion, writeAudit } from '@sendiz/db';
import { organizations } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, currentUserOrThrow, guard, requestIp, run } from '@/lib/action';
import { db } from '@/lib/db';

const orgInput = z.object({ orgId: z.string().uuid() });

/** Owner asks to delete the organization: 30 days to change their mind, then everything is purged. */
export async function requestOrgDeletionAction(input: { orgId: string; confirmName: string }) {
  return run(async () => {
    const { orgId } = orgInput.parse(input);
    const access = await guard({ orgId, minOrgRole: 'owner' });
    const [org] = await db().select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId));
    if (!org || org.name !== input.confirmName) throw new ActionError('Type the organization name exactly to confirm.');
    const { dueAt } = await requestOrgDeletion(db(), { orgId, userId: access.userId, ip: await requestIp() });
    revalidatePath('/app', 'layout');
    return { dueAt: dueAt.toISOString() };
  });
}

export async function cancelOrgDeletionAction(input: { orgId: string }) {
  return run(async () => {
    const { orgId } = orgInput.parse(input);
    const access = await guard({ orgId, minOrgRole: 'owner' });
    await cancelOrgDeletion(db(), { orgId, userId: access.userId, ip: await requestIp() });
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

export async function requestAccountDeletionAction(input: { confirm: string }) {
  return run(async () => {
    const user = await currentUserOrThrow();
    if (input.confirm !== 'DELETE') throw new ActionError('Type DELETE to confirm.');
    const r = await requestAccountDeletion(db(), { userId: user.id, ip: await requestIp() });
    revalidatePath('/app/settings/privacy');
    return { dueAt: r.dueAt.toISOString(), orgs: r.deletedWithAccount.map((o) => o.name) };
  });
}

export async function cancelAccountDeletionAction() {
  return run(async () => {
    const user = await currentUserOrThrow();
    await cancelAccountDeletion(db(), { userId: user.id, ip: await requestIp() });
    revalidatePath('/app/settings/privacy');
    return undefined;
  });
}

/** Product and onboarding emails can be switched off at any time (consent withdrawal is logged). */
export async function setProductEmailsAction(input: { granted: boolean }) {
  return run(async () => {
    const user = await currentUserOrThrow();
    const granted = z.boolean().parse(input.granted);
    const ip = await requestIp();
    await recordConsent(db(), { subjectType: 'user', subjectId: user.id, purpose: 'product_emails', granted, source: 'settings', ip });
    await writeAudit(db(), { action: 'privacy.consent_changed', actorUserId: user.id, meta: { purpose: 'product_emails', granted }, ip });
    revalidatePath('/app/settings/privacy');
    return undefined;
  });
}
