'use server';
import { PACKS, PLANS, type PackId, type PlanId } from '@sendiz/billing';
import { ProviderError } from '@sendiz/billing/providers';
import { writeAudit } from '@sendiz/db';
import { organizations } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, requestIp, run } from '@/lib/action';
import { cancel, changePlan, startPackCheckout, startPlanCheckout } from '@/lib/billing-service';
import { db } from '@/lib/db';

/** Billing is for owners and admins (MFA enforced by guard). Prices never come from the client. */
async function billingAdmin(orgId: string) {
  const access = await guard({ orgId, minOrgRole: 'admin' });
  const [org] = await db().select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw new ActionError('Organization not found.');
  return { access, org };
}

const providerSafe = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ProviderError) {
      console.error(e.message);
      throw new ActionError('The payment provider could not start checkout right now. Please try again in a minute.');
    }
    throw e;
  }
};

const planIds = Object.keys(PLANS) as [PlanId, ...PlanId[]];
const packIds = Object.keys(PACKS) as [PackId, ...PackId[]];

export async function startCheckoutAction(input: { orgId: string; plan?: string; interval?: string; pack?: string }) {
  return run(async () => {
    const v = z
      .object({ orgId: z.string().uuid(), plan: z.enum(planIds).optional(), interval: z.enum(['month', 'year']).optional(), pack: z.enum(packIds).optional() })
      .refine((x) => Boolean(x.pack) !== Boolean(x.plan), 'Choose a plan or a pack.')
      .parse(input);
    const { access, org } = await billingAdmin(v.orgId);
    const checkout = await providerSafe(() => (v.pack ? startPackCheckout(org, access.userId, v.pack) : startPlanCheckout(org, access.userId, v.plan!, v.interval ?? 'month')));
    await writeAudit(db(), { action: 'billing.checkout_started', orgId: org.id, actorUserId: access.userId, meta: { plan: v.plan, interval: v.interval, pack: v.pack, provider: checkout.provider }, ip: await requestIp() });
    return checkout;
  });
}

export async function changePlanAction(input: { orgId: string; plan: string }) {
  return run(async () => {
    const v = z.object({ orgId: z.string().uuid(), plan: z.enum(planIds) }).parse(input);
    const { access, org } = await billingAdmin(v.orgId);
    const r = await providerSafe(() => changePlan(org, access.userId, v.plan));
    await writeAudit(db(), { action: 'billing.plan_change_requested', orgId: org.id, actorUserId: access.userId, meta: { plan: v.plan }, ip: await requestIp() });
    revalidatePath('/app/billing');
    return r;
  });
}

export async function cancelSubscriptionAction(input: { orgId: string }) {
  return run(async () => {
    const v = z.object({ orgId: z.string().uuid() }).parse(input);
    const { access, org } = await billingAdmin(v.orgId);
    await providerSafe(() => cancel(org));
    await writeAudit(db(), { action: 'billing.cancel_requested', orgId: org.id, actorUserId: access.userId, ip: await requestIp() });
    revalidatePath('/app/billing');
    return undefined;
  });
}
