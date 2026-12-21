'use server';
import {
  addComment,
  approvalLink,
  clampAutoApproveHours,
  createApprovalRequest,
  deliverApproval,
  DomainError,
  QuotaError,
  submitForReview,
  writeAudit,
  recordConsent,
} from '@sendiz/db';
import { posts, reviewers } from '@sendiz/db/schema';
import { and, eq, isNotNull } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, requestIp, run } from '@/lib/action';
import { appUrl, deliveryDeps } from '@/lib/approval-service';
import { db } from '@/lib/db';

const E164 = /^\+[1-9]\d{7,14}$/;

const wrap = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof QuotaError) throw new ActionError(e.message, e.kind);
    if (e instanceof DomainError) throw new ActionError(e.message);
    throw e;
  }
};

/** Editors hand a draft to the managers. */
export async function submitForReviewAction(input: { workspaceId: string; postId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), postId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    await wrap(() => submitForReview(db(), v.postId, v.workspaceId));
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

const sendSchema = z.object({
  workspaceId: z.string().uuid(),
  postIds: z.array(z.string().uuid()).min(1).max(50),
  reviewerId: z.string().uuid().nullable(),
  channel: z.enum(['link', 'email', 'whatsapp']),
  password: z.string().max(100).optional().nullable(),
  note: z.string().max(500).optional().nullable(),
});

/** Managers send one or many posts to a client. Returns the link (shown once). */
export async function sendForApprovalAction(input: z.input<typeof sendSchema>) {
  return run(async () => {
    const v = sendSchema.parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const r = await wrap(() =>
      createApprovalRequest(db(), { orgId: access.orgId, workspaceId: v.workspaceId, postIds: v.postIds, reviewerId: v.reviewerId, channel: v.channel, password: v.password || null, note: v.note, sentBy: access.userId }),
    );
    let deliveryError: string | null = null;
    try {
      await deliverApproval(db(), r.requestId, r.token, deliveryDeps());
    } catch (e) {
      // The request exists and the link works; tell the manager the message didn't go out.
      deliveryError = e instanceof DomainError || e instanceof QuotaError ? e.message : 'The message could not be sent. Copy the link and share it yourself.';
    }
    await writeAudit(db(), { action: 'approval.sent', orgId: access.orgId, actorUserId: access.userId, targetType: 'approval_request', targetId: r.requestId, meta: { channel: v.channel, posts: v.postIds.length }, ip: await requestIp() });
    revalidatePath('/app/w', 'layout');
    return { link: approvalLink(appUrl(), r.token), expiresAt: r.expiresAt.toISOString(), deliveryError };
  });
}

export async function addCommentAction(input: { workspaceId: string; postId: string; body: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), postId: z.string().uuid(), body: z.string().min(1).max(4000) }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const [p] = await db().select({ id: posts.id }).from(posts).where(and(eq(posts.id, v.postId), eq(posts.workspaceId, v.workspaceId)));
    if (!p) throw new ActionError('Post not found.');
    await wrap(() => addComment(db(), { orgId: access.orgId, postId: v.postId, body: v.body, authorUserId: access.userId, source: 'app' }));
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

const reviewerSchema = z.object({
  workspaceId: z.string().uuid(),
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(200).or(z.literal('')).optional(),
  whatsapp: z.string().trim().max(20).regex(E164, 'Use the international format, like +919812345678.').or(z.literal('')).optional(),
  whatsappConsent: z.boolean().default(false),
});

/** Managers add or edit client reviewers. Consent is recorded with a time; STOP is never cleared here. */
export async function saveReviewerAction(input: z.input<typeof reviewerSchema>) {
  return run(async () => {
    const v = reviewerSchema.parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const phone = v.whatsapp || null;
    const existing = v.id ? (await db().select().from(reviewers).where(and(eq(reviewers.id, v.id), eq(reviewers.workspaceId, v.workspaceId))))[0] : undefined;
    if (v.id && !existing) throw new ActionError('Reviewer not found.');
    // A number that replied STOP anywhere stays opted out until the person replies START.
    const [optedOut] = phone ? await db().select({ at: reviewers.whatsappOptOutAt }).from(reviewers).where(and(eq(reviewers.whatsappE164, phone), isNotNull(reviewers.whatsappOptOutAt))).limit(1) : [];
    const numberChanged = (existing?.whatsappE164 ?? null) !== phone;
    const consentAt = !phone ? null : v.whatsappConsent ? (numberChanged || !existing?.whatsappConsentAt ? new Date() : existing.whatsappConsentAt) : null;
    const values = { name: v.name, email: v.email || null, whatsappE164: phone, whatsappConsentAt: consentAt, whatsappOptOutAt: optedOut?.at ?? (numberChanged ? null : (existing?.whatsappOptOutAt ?? null)) };
    let reviewerId = existing?.id;
    if (existing) await db().update(reviewers).set(values).where(eq(reviewers.id, existing.id));
    else reviewerId = (await db().insert(reviewers).values({ ...values, orgId: access.orgId, workspaceId: v.workspaceId }).returning({ id: reviewers.id }))[0]!.id;
    // Consent log: the manager confirms the reviewer agreed to WhatsApp messages (or withdrew).
    const hadConsent = !!existing?.whatsappConsentAt;
    if ((consentAt?.getTime() ?? null) !== (existing?.whatsappConsentAt?.getTime() ?? null) && (!!consentAt || hadConsent)) {
      await recordConsent(db(), { subjectType: 'reviewer', subjectId: reviewerId!, orgId: access.orgId, purpose: 'whatsapp_approvals', granted: !!consentAt, source: 'manager_attested', ip: await requestIp() });
    }
    revalidatePath('/app/w', 'layout');
    return { optedOut: !!values.whatsappOptOutAt };
  });
}

export async function deleteReviewerAction(input: { workspaceId: string; id: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), id: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await db().delete(reviewers).where(and(eq(reviewers.id, v.id), eq(reviewers.workspaceId, v.workspaceId)));
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

export async function normaliseAutoApprove(hours: number | null) {
  return clampAutoApproveHours(hours);
}
