/**
 * Delivering approval requests (first send and the 24-hour reminder) and telling the team
 * what the client decided. Shared by the web app (send) and the worker (reminders).
 */
import { eq, inArray } from 'drizzle-orm';
import { recoverApprovalToken, type DecideResult } from './approvals';
import type { DB } from './client';
import { DomainError } from './errors';
import { escapeHtml, resendMailer, sendAlert, type Mailer } from './notify';
import { approvalItems, approvalRequests, posts, reviewers, workspaces } from './schema';
import { sendWhatsAppApproval, type WhatsAppClient } from './whatsapp';

export interface DeliveryDeps {
  appUrl: string;
  mailer?: Mailer;
  wa: WhatsAppClient | null;
  imageUrl: (mediaId: string) => Promise<string | null>;
  waCostMicros?: number;
}

export const approvalLink = (appUrl: string, token: string) => `${appUrl.replace(/\/$/, '')}/approve/${token}`;

/** Send on the request's channel. 'link' sends nothing (the sender copies the link). */
export async function deliverApproval(db: DB, requestId: string, token: string, deps: DeliveryDeps, opts: { reminder?: boolean } = {}): Promise<void> {
  const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId));
  if (!req) throw new DomainError('Approval request not found.');
  if (req.channel === 'link') return;
  if (req.channel === 'whatsapp') {
    if (!deps.wa) throw new DomainError('WhatsApp is not set up on this server yet. Send the link by email or copy it instead.');
    await sendWhatsAppApproval(db, requestId, token, { wa: deps.wa, imageUrl: deps.imageUrl, appUrl: deps.appUrl, costMicros: deps.waCostMicros }, opts);
    return;
  }
  const [rv] = req.reviewerId ? await db.select().from(reviewers).where(eq(reviewers.id, req.reviewerId)) : [];
  if (!rv?.email) throw new DomainError('This reviewer has no email address.');
  const [ws] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, req.workspaceId));
  const n = (await db.select({ id: approvalItems.postId }).from(approvalItems).where(eq(approvalItems.requestId, req.id))).length;
  const link = approvalLink(deps.appUrl, token);
  const what = n === 1 ? 'a post' : `${n} posts`;
  const subject = `${opts.reminder ? 'Reminder: ' : ''}${ws?.name ?? 'Your agency'} needs your approval for ${what}`;
  const note = req.note ? `\n\nNote from the team: ${req.note}` : '';
  await (deps.mailer ?? resendMailer)({
    to: rv.email,
    subject,
    text: `Hi ${rv.name},\n\n${ws?.name ?? 'Your agency'} would like your approval for ${what}.${note}\n\nReview and approve (no login needed): ${link}\n\nThe link works once and expires on ${req.expiresAt.toUTCString()}.`,
    html: `<p>Hi ${escapeHtml(rv.name)},</p><p>${escapeHtml(ws?.name ?? 'Your agency')} would like your approval for ${what}.</p>${req.note ? `<p><em>${escapeHtml(req.note)}</em></p>` : ''}<p><a href="${escapeHtml(link)}">Review and approve</a> (no login needed)</p><p style="color:#666">The link works once and expires on ${escapeHtml(req.expiresAt.toUTCString())}.</p>`,
  });
}

/** Worker reminder hook (runApprovalTimers → remind). */
export function approvalReminder(db: DB, deps: DeliveryDeps) {
  return async (req: typeof approvalRequests.$inferSelect) => {
    if (req.channel === 'link') return; // no address to remind; the team sees it as pending
    const token = recoverApprovalToken(req);
    if (!token) throw new Error('approval token cannot be recovered (TOKEN_ENCRYPTION_KEY missing?)');
    await deliverApproval(db, req.id, token, deps, { reminder: true });
  };
}

/** Tell the workspace managers and the post author what the client decided. */
export async function notifyDecision(db: DB, r: DecideResult, appUrl: string, mailer?: Mailer): Promise<void> {
  const [ws] = await db.select({ slug: workspaces.slug, name: workspaces.name }).from(workspaces).where(eq(workspaces.id, r.workspaceId));
  const [req] = await db.select({ reviewerId: approvalRequests.reviewerId }).from(approvalRequests).where(eq(approvalRequests.id, r.requestId));
  const [rv] = req?.reviewerId ? await db.select({ name: reviewers.name }).from(reviewers).where(eq(reviewers.id, req.reviewerId)) : [];
  const who = rv?.name ?? 'Your client';
  const ps = await db.select({ id: posts.id, authorId: posts.authorId }).from(posts).where(inArray(posts.id, r.results.map((x) => x.postId)));
  for (const res of r.results) {
    if (res.outcome === 'stale') continue;
    const approved = res.outcome !== 'changes_requested';
    const url = `${appUrl.replace(/\/$/, '')}/app/w/${ws?.slug}/compose/${res.postId}`;
    await sendAlert(
      db,
      {
        orgId: r.orgId,
        workspaceId: r.workspaceId,
        kind: 'approval_decided',
        title: approved ? `${who} approved a post for ${ws?.name}` : `${who} asked for changes on a post for ${ws?.name}`,
        body: approved ? (res.outcome === 'scheduled' ? 'It is scheduled at the time you picked.' : 'Pick a time to schedule it.') : 'Open the post to read their comment and make the changes.',
        actionUrl: url,
        actionLabel: 'Open the post',
        payload: { postId: res.postId, outcome: res.outcome },
        extraUserId: ps.find((p) => p.id === res.postId)?.authorId ?? null,
      },
      mailer,
    );
  }
}
