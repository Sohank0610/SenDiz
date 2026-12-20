/**
 * Billing domain (spec Phase 4). Entitlements (org plan, packs, extra workspaces) change ONLY
 * in applyBillingEvent(), which runs for verified provider webhooks. Each event is recorded in
 * webhook_events in the same transaction, so a replay is a no-op and a failure rolls back.
 *
 * Money is integer minor units (paise / cents). The amount a customer was asked to pay is fixed
 * on our server (checkout_intents); a webhook whose amount differs grants nothing.
 */
import {
  computeTax,
  financialYear,
  formatDocNumber,
  PACKS,
  PACK_VALIDITY_MONTHS,
  PLAN_RANK,
  PLANS,
  workspaceLimit,
  yearlyMinor,
  type Currency,
  type DocKind,
  type PackId,
  type PlanId,
  type TaxBreakdown,
} from '@sendiz/billing';
import type { NormalizedEvent } from '@sendiz/billing/providers';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { DB, Tx } from './client';
import { DomainError } from './errors';
import { ensureBalance, periodStart } from './metering';
import { sendOrgAlert, type Mailer } from './notify';
import { checkoutIntents, creditBalances, creditNotes, creditPacks, docCounters, invoices, organizations, posts, postTargets, subscriptions, webhookEvents, workspaces } from './schema';

// ------------------------------------------------------------------------- seller and prices
export interface Seller {
  gstin: string | null;
  stateCode: string;
  legalName: string;
  address: string;
  lutArn: string | null;
}

export function sellerFromEnv(env: Record<string, string | undefined> = process.env): Seller {
  return {
    gstin: env.SELLER_GSTIN?.trim() || null,
    stateCode: env.SELLER_STATE_CODE?.trim() || '27',
    legalName: env.SELLER_LEGAL_NAME?.trim() || 'SenDiz',
    address: env.SELLER_ADDRESS?.trim() || '',
    lutArn: env.LUT_ARN?.trim() || null,
  };
}

type Org = typeof organizations.$inferSelect;

/** Price before tax for a plan or pack, from our catalogue only. */
export function basePrice(item: { plan: PlanId; interval: 'month' | 'year' } | { pack: PackId }, currency: Currency): number {
  if ('pack' in item) return PACKS[item.pack].priceMinor[currency];
  return item.interval === 'year' ? yearlyMinor(item.plan, currency) : PLANS[item.plan].monthlyMinor[currency];
}

/** What an Indian customer pays (GST added when the seller is registered). USD: Paddle adds tax. */
export function chargeFor(org: Pick<Org, 'currency' | 'billingStateCode' | 'country'>, taxableMinor: number, seller: Seller): TaxBreakdown | null {
  if (org.currency !== 'INR') return null;
  return computeTax({
    taxableMinor,
    sellerGstin: seller.gstin,
    sellerStateCode: seller.stateCode,
    buyerStateCode: org.billingStateCode?.trim() || seller.stateCode,
    isExport: org.country.toUpperCase() !== 'IN',
    lutArn: seller.lutArn,
  });
}

// ------------------------------------------------------------------------- gapless numbering
/**
 * Next number in a per-FY series. The counter row is updated in the caller's transaction, so a
 * rolled-back invoice never consumes a number (gapless), and concurrent issuers serialise on the
 * row lock.
 */
export async function nextDocNumber(tx: Tx, kind: DocKind, at: Date): Promise<string> {
  const fy = financialYear(at);
  const [row] = await tx
    .insert(docCounters)
    .values({ kind, fy, last: 1 })
    .onConflictDoUpdate({ target: [docCounters.kind, docCounters.fy], set: { last: sql`${docCounters.last} + 1` } })
    .returning({ last: docCounters.last });
  return formatDocNumber(kind, fy, row!.last);
}

export async function issueInvoice(
  tx: Tx,
  i: { org: Org; provider: 'razorpay' | 'paddle'; providerPaymentId: string | null; taxableMinor: number; description: string; seller: Seller; at: Date },
) {
  const tax = chargeFor(i.org, i.taxableMinor, i.seller)!;
  const number = await nextDocNumber(tx, 'invoice', i.at);
  const [inv] = await tx
    .insert(invoices)
    .values({
      orgId: i.org.id,
      provider: i.provider,
      number,
      providerPaymentId: i.providerPaymentId,
      currency: 'INR',
      taxableMinor: tax.taxableMinor,
      cgstMinor: tax.cgstMinor,
      sgstMinor: tax.sgstMinor,
      igstMinor: tax.igstMinor,
      totalMinor: tax.totalMinor,
      placeOfSupplyState: tax.placeOfSupply,
      buyerGstin: i.org.gstin?.trim() || null,
      isExport: tax.mode === 'export_lut',
      title: tax.title,
      description: i.description,
      buyerName: i.org.name,
      buyerAddress: i.org.billingAddress,
      notes: tax.notes,
      issuedAt: i.at,
    })
    .returning();
  return inv!;
}

/** Credit note for a refund (gapless SDZ-CN series). Caller refunds at the provider first. */
export async function issueCreditNote(db: DB, c: { invoiceId: string; amountMinor: number; reason: string; at?: Date }) {
  return db.transaction(async (tx) => {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, c.invoiceId)).for('update');
    if (!inv) throw new DomainError('Invoice not found.');
    const [{ credited }] = (await tx.select({ credited: sql<number>`coalesce(sum(${creditNotes.amountMinor}), 0)::bigint` }).from(creditNotes).where(eq(creditNotes.invoiceId, inv.id))) as [{ credited: number }];
    if (c.amountMinor <= 0 || Number(credited) + c.amountMinor > inv.totalMinor) throw new DomainError('The refund is larger than what is left on the invoice.');
    const number = await nextDocNumber(tx, 'credit_note', c.at ?? new Date());
    const [cn] = await tx.insert(creditNotes).values({ invoiceId: inv.id, orgId: inv.orgId, number, amountMinor: c.amountMinor, reason: c.reason, issuedAt: c.at ?? new Date() }).returning();
    return cn!;
  });
}

// ------------------------------------------------------------------------- workspace limits
/** Keep the oldest workspaces within the limit active; suspend the rest and pause their posts. */
export async function enforceWorkspaceLimit(tx: Tx, orgId: string, plan: PlanId, extraPacks: number, at: Date): Promise<{ suspended: string[]; restored: string[] }> {
  const limit = workspaceLimit(plan, extraPacks);
  const all = await tx.select({ id: workspaces.id, suspendedAt: workspaces.suspendedAt }).from(workspaces).where(eq(workspaces.orgId, orgId)).orderBy(asc(workspaces.createdAt));
  const keep = all.slice(0, limit);
  const drop = all.slice(limit);
  const restored = keep.filter((w) => w.suspendedAt).map((w) => w.id);
  const suspended = drop.filter((w) => !w.suspendedAt).map((w) => w.id);
  if (restored.length) await tx.update(workspaces).set({ suspendedAt: null }).where(inArray(workspaces.id, restored));
  if (suspended.length) {
    await tx.update(workspaces).set({ suspendedAt: at }).where(inArray(workspaces.id, suspended));
    // Pause scheduled posts in read-only workspaces (they return to drafts).
    const paused = await tx.update(posts).set({ status: 'draft', updatedAt: at }).where(and(inArray(posts.workspaceId, suspended), eq(posts.status, 'scheduled'))).returning({ id: posts.id });
    if (paused.length) {
      await tx.update(postTargets).set({ status: 'draft', queuedAt: null, preflightAt: null }).where(and(inArray(postTargets.postId, paused.map((p) => p.id)), eq(postTargets.status, 'scheduled')));
    }
  }
  return { suspended, restored };
}

export async function activeWorkspacePacks(tx: Tx | DB, orgId: string): Promise<number> {
  const rows = await tx.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.orgId, orgId), eq(subscriptions.kind, 'workspaces5'), inArray(subscriptions.status, ['active', 'past_due'])));
  return rows.length;
}

// ------------------------------------------------------------------------- webhook state machine

export type FollowUp =
  | { type: 'invoice_pdf'; invoiceId: string }
  | { type: 'razorpay_change_plan_at_cycle_end'; subscriptionId: string; orgId: string; plan: PlanId; interval: 'month' | 'year' };

export interface ApplyResult {
  status: 'processed' | 'duplicate' | 'ignored' | 'rejected';
  reason?: string;
  followUps: FollowUp[];
}

export interface BillingDeps {
  seller: Seller;
  mailer?: Mailer;
  appUrl: string;
  now?: () => Date;
}

const PLAN_IDS = ['starter', 'pro', 'agency'] as const;
const isPaidPlan = (p: unknown): p is PlanId => typeof p === 'string' && (PLAN_IDS as readonly string[]).includes(p);

async function setOrgPlan(tx: Tx, orgId: string, plan: PlanId, at: Date) {
  await tx.update(organizations).set({ plan }).where(eq(organizations.id, orgId));
  const packs = await activeWorkspacePacks(tx, orgId);
  return enforceWorkspaceLimit(tx, orgId, plan, packs, at);
}

/** Drop to Free: extra workspaces become read-only and their scheduled posts pause. */
async function downgradeToFree(tx: Tx, orgId: string, at: Date) {
  await tx.update(organizations).set({ plan: 'free', trialEndsAt: null }).where(eq(organizations.id, orgId));
  return enforceWorkspaceLimit(tx, orgId, 'free', 0, at);
}

/**
 * Apply one verified webhook. Returns follow-ups (PDFs, provider calls) for the caller to run
 * after commit, plus alerts are sent after commit too.
 */
export async function applyBillingEvent(db: DB, ev: NormalizedEvent, raw: unknown, deps: BillingDeps): Promise<ApplyResult> {
  const now = deps.now?.() ?? new Date();
  const alerts: Array<Parameters<typeof sendOrgAlert>[1]> = [];
  const result = await db.transaction(async (tx): Promise<ApplyResult> => {
    const inserted = await tx.insert(webhookEvents).values({ provider: ev.provider, eventId: ev.eventId, payload: raw as object }).onConflictDoNothing().returning({ id: webhookEvents.id });
    if (!inserted.length) return { status: 'duplicate', followUps: [] };
    const done = async (r: ApplyResult) => {
      await tx.update(webhookEvents).set({ processedAt: now, error: r.status === 'rejected' ? (r.reason ?? 'rejected') : null }).where(eq(webhookEvents.id, inserted[0]!.id));
      return r;
    };
    if (ev.type === 'ignored') return done({ status: 'ignored', followUps: [] });

    // Locate the org: from our stored subscription, else from the checkout we created.
    const [sub] = ev.subscriptionId ? await tx.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, ev.subscriptionId)).for('update') : [];
    const [intent] = ev.checkoutRef ? await tx.select().from(checkoutIntents).where(and(eq(checkoutIntents.externalId, ev.checkoutRef), eq(checkoutIntents.provider, ev.provider))) : [];
    const orgId = sub?.orgId ?? intent?.orgId ?? null;
    if (!orgId) return done({ status: 'rejected', reason: 'Unknown subscription or checkout', followUps: [] });
    // The org id in the provider's notes must agree with our record (tamper check).
    if (ev.notes.orgId && ev.notes.orgId !== orgId) return done({ status: 'rejected', reason: 'Org mismatch', followUps: [] });
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId)).for('update');
    if (!org) return done({ status: 'rejected', reason: 'Org gone', followUps: [] });

    // Card / billing country must agree with the org's currency choice; flag, don't block.
    const countryMismatch = (org.country === 'IN' && ev.international === true) || (ev.country && (ev.country === 'IN') !== (org.country === 'IN'));
    if (countryMismatch) {
      alerts.push({ orgId, kind: 'billing_mismatch', title: 'Billing country check', body: `A ${ev.provider} payment came from a card or address in ${ev.country ?? 'another country'}, but the organization is set to ${org.country}. Prices and invoices follow the organization's country; contact support if this is wrong.`, actionUrl: `${deps.appUrl}/app/billing`, actionLabel: 'Review billing' });
    }

    const followUps: FollowUp[] = [];
    const t = ev.type === 'payment.captured' && ev.subscriptionId && (intent?.kind === 'plan' || intent?.kind === 'workspaces5' || sub) ? 'subscription.charged' : ev.type;

    switch (t) {
      case 'subscription.activated': {
        const kind = intent?.kind === 'workspaces5' ? 'workspaces5' : 'plan';
        const plan = kind === 'plan' ? intent?.plan : 'starter';
        if (!intent || !isPaidPlan(plan) || !intent.interval) return done({ status: 'rejected', reason: 'No matching checkout for this subscription', followUps });
        await tx
          .insert(subscriptions)
          .values({ orgId, provider: ev.provider, providerSubscriptionId: ev.subscriptionId!, plan: kind === 'plan' ? plan : org.plan === 'free' ? 'starter' : org.plan, interval: intent.interval, status: 'active', kind, providerCustomerId: ev.customerId, currentPeriodStart: ev.periodStart, currentPeriodEnd: ev.periodEnd })
          .onConflictDoUpdate({ target: subscriptions.providerSubscriptionId, set: { status: 'active', currentPeriodStart: ev.periodStart, currentPeriodEnd: ev.periodEnd, updatedAt: now } });
        // Entitlement waits for the first successful charge (subscription.charged).
        return done({ status: 'processed', followUps });
      }

      case 'subscription.charged': {
        // Make sure a row exists (Paddle can deliver the first transaction before subscription.created).
        let row = sub;
        if (!row) {
          if (!intent || !intent.interval) return done({ status: 'rejected', reason: 'No matching checkout', followUps });
          const kind = intent.kind === 'workspaces5' ? 'workspaces5' : 'plan';
          if (kind === 'plan' && !isPaidPlan(intent.plan)) return done({ status: 'rejected', reason: 'Bad plan', followUps });
          [row] = await tx
            .insert(subscriptions)
            .values({ orgId, provider: ev.provider, providerSubscriptionId: ev.subscriptionId!, plan: (kind === 'plan' ? intent.plan : 'starter')!, interval: intent.interval, status: 'active', kind, providerCustomerId: ev.customerId })
            .returning();
        }
        const planNow: PlanId = row!.kind === 'plan' ? (row!.scheduledPlan ?? row!.plan) : row!.plan;
        const taxable = row!.kind === 'workspaces5' ? basePrice({ pack: 'workspaces5' }, org.currency) : basePrice({ plan: planNow, interval: row!.interval }, org.currency);
        // Amount check against our own price list (tampered prices grant nothing).
        const expected = org.currency === 'INR' ? chargeFor(org, taxable, deps.seller)!.totalMinor : taxable;
        const paid = org.currency === 'INR' ? ev.amountMinor : (ev.subtotalMinor ?? ev.amountMinor);
        if (paid !== expected) {
          alerts.push({ orgId, kind: 'billing_mismatch', title: 'Payment amount did not match', body: `A ${ev.provider} charge of ${paid ?? 'unknown'} did not match the expected ${expected}. Nothing was changed; our team has been notified.`, actionUrl: `${deps.appUrl}/app/billing`, actionLabel: 'Review billing' });
          return done({ status: 'rejected', reason: `Amount ${paid} != expected ${expected}`, followUps });
        }
        await tx
          .update(subscriptions)
          .set({ status: 'active', plan: planNow, scheduledPlan: null, pastDueSince: null, dunningStage: 0, currentPeriodStart: ev.periodStart ?? row!.currentPeriodStart, currentPeriodEnd: ev.periodEnd ?? row!.currentPeriodEnd, updatedAt: now })
          .where(eq(subscriptions.id, row!.id));
        if (intent && !intent.completedAt) await tx.update(checkoutIntents).set({ completedAt: now }).where(eq(checkoutIntents.id, intent.id));
        if (row!.kind === 'plan') await setOrgPlan(tx, orgId, planNow, now);
        else await enforceWorkspaceLimit(tx, orgId, org.plan, await activeWorkspacePacks(tx, orgId), now);
        if (ev.provider === 'razorpay') {
          const desc = row!.kind === 'plan' ? `SenDiz ${PLANS[planNow].name} plan (${row!.interval === 'year' ? 'yearly' : 'monthly'}), SAC 998314` : `${PACKS.workspaces5.name} (monthly), SAC 998314`;
          const inv = await issueInvoice(tx, { org: { ...org, plan: planNow }, provider: 'razorpay', providerPaymentId: ev.paymentId, taxableMinor: taxable, description: desc, seller: deps.seller, at: now });
          followUps.push({ type: 'invoice_pdf', invoiceId: inv.id });
        } else {
          await recordExportRevenue(tx, { org, ev, taxable, description: `SenDiz ${row!.kind === 'plan' ? PLANS[planNow].name : PACKS.workspaces5.name} (Paddle)`, at: now });
        }
        return done({ status: 'processed', followUps });
      }

      case 'subscription.updated': {
        if (!sub) return done({ status: 'ignored', followUps });
        const target = ev.notes.plan;
        if (sub.kind === 'plan' && isPaidPlan(target) && target !== sub.plan) {
          if (PLAN_RANK[target] > PLAN_RANK[sub.plan]) {
            // Upgrade (Paddle prorates immediately): the update itself is the confirmation.
            await tx.update(subscriptions).set({ plan: target, scheduledPlan: null, updatedAt: now }).where(eq(subscriptions.id, sub.id));
            await setOrgPlan(tx, orgId, target, now);
          } else {
            await tx.update(subscriptions).set({ scheduledPlan: target, updatedAt: now }).where(eq(subscriptions.id, sub.id));
          }
        }
        if (ev.periodEnd) await tx.update(subscriptions).set({ currentPeriodStart: ev.periodStart, currentPeriodEnd: ev.periodEnd, updatedAt: now }).where(eq(subscriptions.id, sub.id));
        return done({ status: 'processed', followUps });
      }

      case 'subscription.past_due':
      case 'payment.failed': {
        if (!sub) return done({ status: 'ignored', followUps });
        const first = sub.dunningStage === 0;
        await tx.update(subscriptions).set({ status: 'past_due', pastDueSince: sub.pastDueSince ?? now, dunningStage: Math.max(sub.dunningStage, 1), updatedAt: now }).where(eq(subscriptions.id, sub.id));
        if (first) alerts.push(dunningAlert(orgId, 0, ev.failureReason, deps.appUrl));
        return done({ status: 'processed', followUps });
      }

      case 'subscription.halted':
      case 'subscription.cancelled': {
        if (!sub) return done({ status: 'ignored', followUps });
        await tx.update(subscriptions).set({ status: t === 'subscription.halted' ? 'halted' : 'cancelled', updatedAt: now }).where(eq(subscriptions.id, sub.id));
        if (sub.kind === 'workspaces5') {
          await enforceWorkspaceLimit(tx, orgId, org.plan, await activeWorkspacePacks(tx, orgId), now);
          return done({ status: 'processed', followUps });
        }
        const r = await downgradeToFree(tx, orgId, now);
        alerts.push({
          orgId,
          kind: 'billing_halted',
          title: t === 'subscription.halted' ? 'Your plan was paused: payment failed' : 'Your plan has ended',
          body: `Your organization is now on the Free plan.${r.suspended.length ? ` ${r.suspended.length} extra workspace${r.suspended.length > 1 ? 's are' : ' is'} read-only and ${r.suspended.length > 1 ? 'their' : 'its'} scheduled posts were paused (kept as drafts).` : ''} Resubscribe any time to restore everything.`,
          actionUrl: `${deps.appUrl}/app/billing`,
          actionLabel: 'Choose a plan',
        });
        return done({ status: 'processed', followUps });
      }

      case 'payment.captured': {
        // One-off payments we created: credit packs and Razorpay upgrade prorations.
        if (!intent) return done({ status: 'rejected', reason: 'No matching checkout', followUps });
        if (intent.completedAt) return done({ status: 'processed', reason: 'already granted', followUps });
        const paid = org.currency === 'INR' ? ev.amountMinor : (ev.subtotalMinor ?? ev.amountMinor);
        if (paid !== intent.amountMinor) {
          alerts.push({ orgId, kind: 'billing_mismatch', title: 'Payment amount did not match', body: `A payment of ${paid ?? 'unknown'} did not match the checkout amount ${intent.amountMinor}. Nothing was changed.`, actionUrl: `${deps.appUrl}/app/billing`, actionLabel: 'Review billing' });
          return done({ status: 'rejected', reason: `Amount ${paid} != intent ${intent.amountMinor}`, followUps });
        }
        await tx.update(checkoutIntents).set({ completedAt: now }).where(eq(checkoutIntents.id, intent.id));
        if (intent.kind === 'pack' && intent.pack && intent.pack in PACKS && intent.pack !== 'workspaces5') {
          const pack = PACKS[intent.pack as PackId];
          const kind = intent.pack === 'ai1000' ? 'ai_credit' : intent.pack === 'x500' ? 'x_credit' : 'wa_message';
          const expiresAt = new Date(now);
          expiresAt.setUTCMonth(expiresAt.getUTCMonth() + PACK_VALIDITY_MONTHS);
          await tx.insert(creditPacks).values({ orgId, pack: pack.id, kind, quantity: pack.quantity, provider: ev.provider, providerPaymentId: ev.paymentId ?? intent.externalId, expiresAt });
          await ensureBalance(tx, orgId, now);
          const col = kind === 'ai_credit' ? creditBalances.aiCreditsPurchased : kind === 'x_credit' ? creditBalances.xCreditsPurchased : creditBalances.waMessagesPurchased;
          const key = kind === 'ai_credit' ? 'aiCreditsPurchased' : kind === 'x_credit' ? 'xCreditsPurchased' : 'waMessagesPurchased';
          await tx.update(creditBalances).set({ [key]: sql`${col} + ${pack.quantity}` }).where(and(eq(creditBalances.orgId, orgId), eq(creditBalances.periodStart, periodStart(now))));
          if (ev.provider === 'razorpay') {
            const inv = await issueInvoice(tx, { org, provider: 'razorpay', providerPaymentId: ev.paymentId, taxableMinor: basePrice({ pack: pack.id }, 'INR'), description: `${pack.name}, SAC 998314`, seller: deps.seller, at: now });
            followUps.push({ type: 'invoice_pdf', invoiceId: inv.id });
          } else {
            await recordExportRevenue(tx, { org, ev, taxable: intent.amountMinor, description: `${pack.name} (Paddle)`, at: now });
          }
          return done({ status: 'processed', followUps });
        }
        if (intent.kind === 'upgrade' && isPaidPlan(intent.plan) && intent.interval) {
          const [main] = await tx.select().from(subscriptions).where(and(eq(subscriptions.orgId, orgId), eq(subscriptions.kind, 'plan'), inArray(subscriptions.status, ['active', 'past_due'])));
          if (!main) return done({ status: 'rejected', reason: 'No active subscription to upgrade', followUps });
          await tx.update(subscriptions).set({ plan: intent.plan, scheduledPlan: null, updatedAt: now }).where(eq(subscriptions.id, main.id));
          await setOrgPlan(tx, orgId, intent.plan, now);
          const taxable = org.currency === 'INR' && deps.seller.gstin ? Math.round((intent.amountMinor * 10_000) / 11_800) : intent.amountMinor;
          const inv = await issueInvoice(tx, { org, provider: 'razorpay', providerPaymentId: ev.paymentId, taxableMinor: taxable, description: `Upgrade to SenDiz ${PLANS[intent.plan].name} (prorated), SAC 998314`, seller: deps.seller, at: now });
          followUps.push({ type: 'invoice_pdf', invoiceId: inv.id });
          followUps.push({ type: 'razorpay_change_plan_at_cycle_end', subscriptionId: main.providerSubscriptionId, orgId, plan: intent.plan, interval: intent.interval });
          return done({ status: 'processed', followUps });
        }
        return done({ status: 'rejected', reason: 'Unknown checkout kind', followUps });
      }

      default:
        return done({ status: 'ignored', followUps });
    }
  });
  for (const a of alerts) await sendOrgAlert(db, a, deps.mailer).catch((e) => console.error('billing alert failed', (e as Error).message));
  return result;
}

/** USD sales: Paddle invoices the customer; we record the revenue as export (no GST invoice). */
async function recordExportRevenue(tx: Tx, r: { org: Org; ev: NormalizedEvent; taxable: number; description: string; at: Date }) {
  if (!r.ev.paymentId) return;
  await tx
    .insert(invoices)
    .values({
      orgId: r.org.id,
      provider: 'paddle',
      number: `PADDLE/${r.ev.paymentId}`,
      providerPaymentId: r.ev.paymentId,
      currency: 'USD',
      taxableMinor: r.taxable,
      totalMinor: r.ev.amountMinor ?? r.taxable,
      isExport: true,
      title: 'Paddle receipt',
      description: r.description,
      buyerName: r.org.name,
      notes: ['Sold by Paddle.com as merchant of record; Paddle issued the customer invoice. Recorded by SenDiz as export of services.'],
      issuedAt: r.at,
    })
    .onConflictDoNothing();
}

// ------------------------------------------------------------------------- dunning (day 0, 3, 7)
function dunningAlert(orgId: string, day: 0 | 3 | 7, reason: string | null, appUrl: string): Parameters<typeof sendOrgAlert>[1] {
  const lead = day === 0 ? 'Your SenDiz payment failed' : day === 3 ? 'Reminder: your SenDiz payment is still due' : 'Final reminder: update your payment method';
  return {
    orgId,
    kind: 'billing_past_due',
    title: lead,
    body: `${reason ? `The bank said: ${reason}. ` : ''}${day === 7 ? 'If the next retry fails, your organization moves to the Free plan: extra workspaces become read-only and their scheduled posts pause.' : 'We will retry automatically. Update your payment method to avoid interruption.'} Publishing continues normally until then.`,
    actionUrl: `${appUrl}/app/billing`,
    actionLabel: 'Update payment',
    payload: { day },
  };
}

/** Worker job: send the day-3 and day-7 reminders for past-due subscriptions. */
export async function runDunning(db: DB, deps: { appUrl: string; mailer?: Mailer; now?: Date }): Promise<number> {
  const now = deps.now ?? new Date();
  const due = await db.select().from(subscriptions).where(and(eq(subscriptions.status, 'past_due'), isNotNull(subscriptions.pastDueSince)));
  let sent = 0;
  for (const s of due) {
    const days = (now.getTime() - s.pastDueSince!.getTime()) / 86_400_000;
    const stage = days >= 7 ? 3 : days >= 3 ? 2 : 1;
    if (stage <= s.dunningStage) continue;
    const [claimed] = await db.update(subscriptions).set({ dunningStage: stage, updatedAt: now }).where(and(eq(subscriptions.id, s.id), eq(subscriptions.dunningStage, s.dunningStage))).returning({ id: subscriptions.id });
    if (!claimed) continue;
    await sendOrgAlert(db, dunningAlert(s.orgId, stage === 3 ? 7 : 3, null, deps.appUrl), deps.mailer);
    sent++;
  }
  return sent;
}

/** The org's main subscription, if any (for the billing page and plan changes). */
export async function mainSubscription(db: DB | Tx, orgId: string) {
  const [s] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.orgId, orgId), eq(subscriptions.kind, 'plan'), inArray(subscriptions.status, ['active', 'past_due'])))
    .orderBy(sql`${subscriptions.createdAt} desc`)
    .limit(1);
  return s ?? null;
}
