import 'server-only';
/**
 * Checkout and plan changes. The client sends only a plan/interval or pack id; every amount is
 * computed here from @sendiz/billing (spec: a tampered client price or plan is ignored) and
 * stored in checkout_intents, which the webhook handler checks before granting anything.
 */
import { PACKS, PLAN_RANK, PLANS, prorateUpgrade, type PackId, type PlanId } from '@sendiz/billing';
import { Paddle, Razorpay, type CheckoutNotes, type Interval } from '@sendiz/billing/providers';
import { renderInvoicePdf } from '@sendiz/billing/pdf';
import { basePrice, chargeFor, mainSubscription, sellerFromEnv, type FollowUp } from '@sendiz/db';
import { checkoutIntents, creditNotes, invoices, organizations, providerPrices, subscriptions } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { ActionError } from './action';
import { db } from './db';
import { objectStore } from './platform-env';

type Org = typeof organizations.$inferSelect;

export function razorpay(): Razorpay {
  const r = Razorpay.fromEnv();
  if (!r) throw new ActionError('Payments in INR are not set up on this server yet (Razorpay keys are missing).');
  return r;
}
export function paddle(): Paddle {
  const p = Paddle.fromEnv();
  if (!p) throw new ActionError('Payments in USD are not set up on this server yet (Paddle keys are missing).');
  return p;
}

/** Amount the customer pays: INR includes GST when the seller is registered; USD is pre-tax (Paddle adds tax). */
function amountFor(org: Org, taxable: number): number {
  return org.currency === 'INR' ? chargeFor(org, taxable, sellerFromEnv())!.totalMinor : taxable;
}

async function razorpayPlanId(plan: PlanId | 'workspaces5', interval: Interval, amountMinor: number): Promise<string> {
  const key = `${plan}:${interval}:${amountMinor}`;
  const [hit] = await db().select().from(providerPrices).where(and(eq(providerPrices.provider, 'razorpay'), eq(providerPrices.key, key)));
  if (hit) return hit.externalId;
  const name = plan === 'workspaces5' ? `SenDiz ${PACKS.workspaces5.name}` : `SenDiz ${PLANS[plan].name} (${interval === 'year' ? 'yearly' : 'monthly'})`;
  const created = await razorpay().createPlan({ interval, amountMinor, name });
  await db().insert(providerPrices).values({ provider: 'razorpay', key, externalId: created.id }).onConflictDoNothing();
  return created.id;
}

export type CheckoutPayload =
  | { provider: 'razorpay'; keyId: string; subscriptionId?: string; orderId?: string; amountMinor: number; description: string }
  | { provider: 'paddle'; transactionId: string; environment: 'sandbox' | 'production' };

async function intent(org: Org, provider: 'razorpay' | 'paddle', externalId: string, v: { kind: string; plan?: PlanId; interval?: Interval; pack?: string; amountMinor: number }, userId: string) {
  await db().insert(checkoutIntents).values({ orgId: org.id, provider, externalId, kind: v.kind, plan: v.plan ?? null, interval: v.interval ?? null, pack: v.pack ?? null, amountMinor: v.amountMinor, currency: org.currency, createdBy: userId });
}

/** New subscription (no active one yet). */
export async function startPlanCheckout(org: Org, userId: string, plan: PlanId, interval: Interval): Promise<CheckoutPayload> {
  if (plan === 'free') throw new ActionError('The Free plan needs no checkout.');
  if (await mainSubscription(db(), org.id)) throw new ActionError('You already have a subscription. Use "Change plan" instead.');
  const taxable = basePrice({ plan, interval }, org.currency);
  const amount = amountFor(org, taxable);
  const notes: CheckoutNotes = { orgId: org.id, kind: 'plan', plan, interval };
  const description = `SenDiz ${PLANS[plan].name} (${interval === 'year' ? 'yearly' : 'monthly'})`;
  if (org.currency === 'INR') {
    const sub = await razorpay().createSubscription({ planId: await razorpayPlanId(plan, interval, amount), interval, notes });
    await intent(org, 'razorpay', sub.id, { kind: 'plan', plan, interval, amountMinor: amount }, userId);
    return { provider: 'razorpay', keyId: razorpay().publicKeyId, subscriptionId: sub.id, amountMinor: amount, description };
  }
  const txn = await paddle().createTransaction({ name: description, amountMinor: amount, interval, notes });
  await intent(org, 'paddle', txn.data.id, { kind: 'plan', plan, interval, amountMinor: amount }, userId);
  return { provider: 'paddle', transactionId: txn.data.id, environment: paddle().environment };
}

export async function startPackCheckout(org: Org, userId: string, pack: PackId): Promise<CheckoutPayload> {
  const def = PACKS[pack];
  const taxable = basePrice({ pack }, org.currency);
  const amount = amountFor(org, taxable);
  if (def.recurring) {
    // Extra workspaces: a monthly subscription of its own.
    const notes: CheckoutNotes = { orgId: org.id, kind: 'workspaces5', interval: 'month' };
    if (org.currency === 'INR') {
      const sub = await razorpay().createSubscription({ planId: await razorpayPlanId('workspaces5', 'month', amount), interval: 'month', notes });
      await intent(org, 'razorpay', sub.id, { kind: 'workspaces5', interval: 'month', pack, amountMinor: amount }, userId);
      return { provider: 'razorpay', keyId: razorpay().publicKeyId, subscriptionId: sub.id, amountMinor: amount, description: def.name };
    }
    const txn = await paddle().createTransaction({ name: `SenDiz ${def.name}`, amountMinor: amount, interval: 'month', notes });
    await intent(org, 'paddle', txn.data.id, { kind: 'workspaces5', interval: 'month', pack, amountMinor: amount }, userId);
    return { provider: 'paddle', transactionId: txn.data.id, environment: paddle().environment };
  }
  const notes: CheckoutNotes = { orgId: org.id, kind: 'pack', pack };
  if (org.currency === 'INR') {
    const order = await razorpay().createOrder({ amountMinor: amount, receipt: `pack-${pack}-${Date.now()}`, notes });
    await intent(org, 'razorpay', order.id, { kind: 'pack', pack, amountMinor: amount }, userId);
    return { provider: 'razorpay', keyId: razorpay().publicKeyId, orderId: order.id, amountMinor: amount, description: def.name };
  }
  const txn = await paddle().createTransaction({ name: `SenDiz ${def.name}`, amountMinor: amount, interval: null, notes });
  await intent(org, 'paddle', txn.data.id, { kind: 'pack', pack, amountMinor: amount }, userId);
  return { provider: 'paddle', transactionId: txn.data.id, environment: paddle().environment };
}

/**
 * Change plan on an existing subscription. Upgrades take effect now (prorated); downgrades at the
 * period end. Entitlements still change only when the provider's webhook confirms.
 */
export async function changePlan(org: Org, userId: string, plan: PlanId): Promise<{ checkout?: CheckoutPayload; message: string }> {
  const sub = await mainSubscription(db(), org.id);
  if (!sub) throw new ActionError('There is no active subscription to change. Choose a plan first.');
  if (plan === 'free') return cancel(org).then(() => ({ message: 'Your plan will end at the close of the current period; then the organization moves to Free.' }));
  if (plan === sub.plan && !sub.scheduledPlan) throw new ActionError(`You're already on ${PLANS[plan].name}.`);
  const upgrade = PLAN_RANK[plan] > PLAN_RANK[sub.plan];
  const taxable = basePrice({ plan, interval: sub.interval }, org.currency);
  const notes: CheckoutNotes = { orgId: org.id, kind: 'plan', plan, interval: sub.interval };
  const name = `SenDiz ${PLANS[plan].name} (${sub.interval === 'year' ? 'yearly' : 'monthly'})`;
  if (org.currency === 'USD') {
    await paddle().changePlan(sub.providerSubscriptionId, { name, amountMinor: taxable, interval: sub.interval, notes, prorate: upgrade });
    return { message: upgrade ? `Upgrading to ${PLANS[plan].name}. Paddle charges the prorated difference now.` : `You'll move to ${PLANS[plan].name} at the end of this billing period.` };
  }
  const newAmount = amountFor(org, taxable);
  if (!upgrade) {
    await razorpay().changePlan(sub.providerSubscriptionId, await razorpayPlanId(plan, sub.interval, newAmount), 'cycle_end');
    await db().update(subscriptions).set({ scheduledPlan: plan, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
    return { message: `You'll move to ${PLANS[plan].name} at the end of this billing period.` };
  }
  // Razorpay upgrade: charge the prorated difference now; the webhook switches the plan.
  const currentAmount = amountFor(org, basePrice({ plan: sub.plan, interval: sub.interval }, org.currency));
  const due = prorateUpgrade({ currentMinor: currentAmount, newMinor: newAmount, periodStart: sub.currentPeriodStart ?? new Date(), periodEnd: sub.currentPeriodEnd ?? new Date(), now: new Date() });
  if (due < 100) {
    await razorpay().changePlan(sub.providerSubscriptionId, await razorpayPlanId(plan, sub.interval, newAmount), 'now');
    return { message: `Switching to ${PLANS[plan].name}. It takes effect as soon as Razorpay confirms.` };
  }
  const order = await razorpay().createOrder({ amountMinor: due, receipt: `upgrade-${plan}-${Date.now()}`, notes: { ...notes, kind: 'upgrade' } });
  await intent(org, 'razorpay', order.id, { kind: 'upgrade', plan, interval: sub.interval, amountMinor: due }, userId);
  return { checkout: { provider: 'razorpay', keyId: razorpay().publicKeyId, orderId: order.id, amountMinor: due, description: `Upgrade to ${PLANS[plan].name} (prorated)` }, message: `Pay the prorated difference to upgrade to ${PLANS[plan].name} now.` };
}

export async function cancel(org: Org): Promise<void> {
  const sub = await mainSubscription(db(), org.id);
  if (!sub) throw new ActionError('There is no active subscription to cancel.');
  if (org.currency === 'INR') await razorpay().cancel(sub.providerSubscriptionId, true);
  else await paddle().cancel(sub.providerSubscriptionId, true);
  await db().update(subscriptions).set({ cancelAtPeriodEnd: true, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
}

// ------------------------------------------------------------------------- after-commit work
export async function runFollowUps(followUps: FollowUp[]): Promise<void> {
  for (const f of followUps) {
    try {
      if (f.type === 'invoice_pdf') await storeInvoicePdf(f.invoiceId);
      if (f.type === 'razorpay_change_plan_at_cycle_end') {
        const [org] = await db().select().from(organizations).where(eq(organizations.id, f.orgId));
        if (!org) continue;
        const amount = amountFor(org, basePrice({ plan: f.plan, interval: f.interval }, org.currency));
        await razorpay().changePlan(f.subscriptionId, await razorpayPlanId(f.plan, f.interval, amount), 'cycle_end');
      }
    } catch (e) {
      // Logged for ops; the entitlement is already correct. The PDF is rebuilt on download if missing.
      console.error('billing follow-up failed', f.type, (e as Error).message);
    }
  }
}

export async function storeInvoicePdf(invoiceId: string): Promise<string> {
  const [inv] = await db().select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!inv) throw new Error('invoice not found');
  const seller = sellerFromEnv();
  const bytes = await renderInvoicePdf({
    kind: 'invoice',
    title: inv.title,
    number: inv.number,
    issuedAt: inv.issuedAt,
    seller: { legalName: seller.legalName, address: seller.address, gstin: seller.gstin, stateCode: seller.stateCode },
    buyer: { name: inv.buyerName, address: inv.buyerAddress, gstin: inv.buyerGstin?.trim() || null },
    placeOfSupply: inv.placeOfSupplyState,
    description: inv.description,
    currency: inv.currency,
    taxableMinor: inv.taxableMinor,
    cgstMinor: inv.cgstMinor,
    sgstMinor: inv.sgstMinor,
    igstMinor: inv.igstMinor,
    totalMinor: inv.totalMinor,
    notes: inv.notes,
  });
  const key = `invoices/${inv.orgId}/${inv.id}.pdf`;
  await objectStore().put(key, bytes, 'application/pdf');
  await db().update(invoices).set({ pdfPath: key }).where(eq(invoices.id, inv.id));
  return key;
}

export async function creditNotesFor(orgId: string) {
  return db().select().from(creditNotes).where(eq(creditNotes.orgId, orgId));
}
