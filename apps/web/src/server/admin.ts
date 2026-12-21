'use server';
import { PLANS, type PlanId } from '@sendiz/billing';
import { acknowledgeSecurityAlert, applyBillingEvent, DomainError, endViewAs, resendMailer, sellerFromEnv, extendTrial, issueCreditNote, overridePlan, retryTarget, setFlag, startViewAs, writeAudit } from '@sendiz/db';
import { invoices, webhookEvents } from '@sendiz/db/schema';
import { Paddle, Razorpay } from '@sendiz/billing/providers';
import { eq } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, requestIp, run } from '@/lib/action';
import { requireAdmin } from '@/lib/admin';
import { razorpay, runFollowUps } from '@/lib/billing-service';
import { db } from '@/lib/db';

const wrap = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainError) throw new ActionError(e.message);
    throw e;
  }
};
const uuid = z.string().uuid();

export async function overridePlanAction(input: { orgId: string; plan: string; reason: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ orgId: uuid, plan: z.enum(Object.keys(PLANS) as [PlanId, ...PlanId[]]), reason: z.string().trim().min(5).max(300) }).parse(input);
    await wrap(() => overridePlan(db(), v.orgId, v.plan));
    await writeAudit(db(), { action: 'admin.plan_override', orgId: v.orgId, actorUserId: admin.id, meta: { plan: v.plan, reason: v.reason }, ip: await requestIp() });
    revalidatePath('/admin', 'layout');
    return undefined;
  });
}

export async function extendTrialAction(input: { orgId: string; days: number }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ orgId: uuid, days: z.number().int().min(1).max(60) }).parse(input);
    const until = await wrap(() => extendTrial(db(), v.orgId, v.days));
    await writeAudit(db(), { action: 'admin.trial_extended', orgId: v.orgId, actorUserId: admin.id, meta: { days: v.days, until: until.toISOString() }, ip: await requestIp() });
    revalidatePath('/admin', 'layout');
    return { until: until.toISOString() };
  });
}

export async function setFlagAction(input: { key: string; enabled: boolean; orgId?: string | null }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ key: z.string().min(3).max(64), enabled: z.boolean(), orgId: uuid.nullable().optional() }).parse(input);
    await wrap(() => setFlag(db(), v.key, v.enabled, v.orgId ?? null, admin.id));
    await writeAudit(db(), { action: 'admin.flag_changed', orgId: v.orgId ?? null, actorUserId: admin.id, meta: { key: v.key, enabled: v.enabled }, ip: await requestIp() });
    revalidatePath('/admin', 'layout');
    return undefined;
  });
}

export async function retryDeadLetterAction(input: { targetId: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ targetId: uuid }).parse(input);
    await wrap(() => retryTarget(db(), v.targetId));
    await writeAudit(db(), { action: 'admin.dead_letter_retry', actorUserId: admin.id, targetType: 'post_target', targetId: v.targetId, ip: await requestIp() });
    revalidatePath('/admin', 'layout');
    return undefined;
  });
}

/**
 * Refund via credit note. INR (Razorpay): refund the payment, then issue a credit note in the
 * same FY series. USD invoices are Paddle's (merchant of record): refund in Paddle instead.
 */
export async function refundAction(input: { invoiceId: string; amountMinor: number; reason: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ invoiceId: uuid, amountMinor: z.number().int().positive(), reason: z.string().trim().min(5).max(300) }).parse(input);
    const [inv] = await db().select().from(invoices).where(eq(invoices.id, v.invoiceId));
    if (!inv) throw new ActionError('Invoice not found.');
    if (inv.provider !== 'razorpay') throw new ActionError('USD payments are refunded in the Paddle dashboard (Paddle is the merchant of record and issues the credit note).');
    if (v.amountMinor > inv.totalMinor) throw new ActionError('The refund is larger than the invoice.');
    if (!inv.providerPaymentId) throw new ActionError('This invoice has no Razorpay payment to refund.');
    const refund = await razorpay().refund(inv.providerPaymentId, v.amountMinor);
    const note = await wrap(() => issueCreditNote(db(), { invoiceId: inv.id, amountMinor: v.amountMinor, reason: `${v.reason} (Razorpay refund ${refund.id})` }));
    await writeAudit(db(), { action: 'admin.refund', orgId: inv.orgId, actorUserId: admin.id, targetType: 'invoice', targetId: inv.id, meta: { amountMinor: v.amountMinor, refundId: refund.id, reason: v.reason }, ip: await requestIp() });
    revalidatePath('/admin', 'layout');
    return { creditNote: (note as { number?: string })?.number ?? null };
  });
}

export async function startViewAsAction(input: { orgId: string; reason: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ orgId: uuid, reason: z.string().trim().min(5).max(500) }).parse(input);
    const s = await wrap(() => startViewAs(db(), admin.id, v.orgId, v.reason));
    await writeAudit(db(), { action: 'admin.impersonation_started', orgId: v.orgId, actorUserId: admin.id, targetType: 'impersonation_session', targetId: s.id, meta: { reason: v.reason, readOnly: true }, ip: await requestIp() });
    return { url: `/admin/orgs/${v.orgId}/view?t=${s.token}` };
  });
}

export async function endViewAsAction(input: { orgId: string; sessionId: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ orgId: uuid, sessionId: uuid }).parse(input);
    await endViewAs(db(), v.sessionId);
    await writeAudit(db(), { action: 'admin.impersonation_ended', orgId: v.orgId, actorUserId: admin.id, targetType: 'impersonation_session', targetId: v.sessionId, ip: await requestIp() });
    return undefined;
  });
}

/**
 * Replay a stored webhook that was rejected (e.g. an amount mismatch) after the cause is fixed.
 * The stored payload already passed signature verification when it arrived. The old row is
 * removed in the same step so idempotency lets the event through exactly once more.
 */
export async function replayWebhookAction(input: { id: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ id: uuid }).parse(input);
    const [row] = await db().select().from(webhookEvents).where(eq(webhookEvents.id, v.id));
    if (!row) throw new ActionError('Event not found.');
    if (!row.error) throw new ActionError('Only rejected events can be replayed.');
    const raw = JSON.stringify(row.payload);
    const provider = row.provider === 'razorpay' ? Razorpay.fromEnv() : Paddle.fromEnv();
    if (!provider) throw new ActionError(`${row.provider} is not configured on this server.`);
    const ev = provider.parseWebhook(raw, new Headers({ 'x-razorpay-event-id': row.eventId }));
    await db().delete(webhookEvents).where(eq(webhookEvents.id, row.id));
    const r = await applyBillingEvent(db(), ev, row.payload, { seller: sellerFromEnv(), appUrl: process.env.APP_URL ?? '', mailer: resendMailer });
    await runFollowUps(r.followUps);
    await writeAudit(db(), { action: 'admin.webhook_replay', actorUserId: admin.id, targetType: 'webhook_event', targetId: row.eventId, meta: { provider: row.provider, result: r.status }, ip: await requestIp() });
    revalidatePath('/admin', 'layout');
    return { status: r.status };
  });
}

export async function acknowledgeAlertAction(input: { id: string }) {
  return run(async () => {
    const admin = await requireAdmin();
    const v = z.object({ id: uuid }).parse(input);
    if (!(await acknowledgeSecurityAlert(db(), v.id, admin.id))) throw new ActionError('Alert already acknowledged.');
    await writeAudit(db(), { action: 'admin.alert_acknowledged', actorUserId: admin.id, targetType: 'security_alert', targetId: v.id, ip: await requestIp() });
    revalidatePath('/admin/security');
    return undefined;
  });
}
