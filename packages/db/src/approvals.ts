/**
 * Client approvals (spec Phase 5 step 1).
 *
 * - A request covers one post (single link) or many (bulk approve). Tokens are 128-bit random,
 *   stored only as SHA-256 hashes, expire after 14 days, may carry a password, and are single use:
 *   the first submitted decision consumes the link.
 * - The reviewer approves the exact version they were shown. Editing content voids the approval
 *   (posts.ts → voidApproval) and a stale link can no longer approve.
 * - Approving schedules the post at its chosen time (or as soon as possible if that time passed).
 * - Auto-approve after the workspace's 6–72 hours; one reminder after 24 hours.
 *
 * Callers authorise first (requireRole). Reviewer actions are authorised by the token alone.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { DB, Tx } from './client';
import { decryptSecret, encryptSecret } from './crypto';
import { DomainError } from './errors';
import { orgPlan } from './metering';
import { scheduleTx, snapshot } from './posts';
import { PLANS } from '@sendiz/billing';
import {
  approvalItems,
  approvalRequests,
  comments,
  posts,
  postTargets,
  postVersions,
  reviewers,
  workspaces,
} from './schema';

export const APPROVAL_TTL_DAYS = 14;
export const REMINDER_AFTER_HOURS = 24;
export const AUTO_APPROVE_MIN_HOURS = 6;
export const AUTO_APPROVE_MAX_HOURS = 72;
export const MAX_PASSWORD_FAILURES = 10;
export const MAX_BULK_POSTS = 50;

export class ApprovalLinkError extends DomainError {
  constructor(
    public readonly reason: 'invalid' | 'expired' | 'used' | 'password_required' | 'password_wrong' | 'locked',
    message: string,
  ) {
    super(message);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** 128-bit random token, URL-safe. */
export function newApprovalToken(): { token: string; hash: string } {
  const token = randomBytes(16).toString('base64url');
  return { token, hash: sha256(token) };
}

export function hashApprovalToken(token: string): string {
  return sha256(token);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64url');
  const got = scryptSync(password, Buffer.from(saltB64, 'base64url'), expected.length, { N: 16384, r: 8, p: 1 });
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export function clampAutoApproveHours(h: number | null | undefined): number | null {
  if (h == null) return null;
  return Math.min(AUTO_APPROVE_MAX_HOURS, Math.max(AUTO_APPROVE_MIN_HOURS, Math.round(h)));
}

// ------------------------------------------------------------------ internal review

/** Editor: hand a draft to the workspace managers. */
export async function submitForReview(db: DB, postId: string, workspaceId: string): Promise<void> {
  const [p] = await db.select({ status: posts.status, ws: posts.workspaceId }).from(posts).where(eq(posts.id, postId));
  if (!p || p.ws !== workspaceId) throw new DomainError('Post not found.');
  if (!['draft', 'changes_requested'].includes(p.status)) throw new DomainError('Only drafts can be sent for review.');
  await db.update(posts).set({ status: 'in_review', updatedAt: new Date() }).where(eq(posts.id, postId));
}

// ------------------------------------------------------------------ sending

export interface CreateApprovalInput {
  orgId: string;
  workspaceId: string;
  postIds: string[];
  reviewerId: string | null;
  channel: 'link' | 'whatsapp' | 'email';
  password?: string | null;
  note?: string | null;
  sentBy: string;
  now?: Date;
}

/** Create a request; returns the raw token (shown once: put it in the link / WhatsApp button). */
export async function createApprovalRequest(db: DB, input: CreateApprovalInput): Promise<{ requestId: string; token: string; expiresAt: Date }> {
  const now = input.now ?? new Date();
  const ids = [...new Set(input.postIds)];
  if (ids.length === 0) throw new DomainError('Pick at least one post to send.');
  if (ids.length > MAX_BULK_POSTS) throw new DomainError(`Send at most ${MAX_BULK_POSTS} posts in one approval request.`);
  if (input.password != null && input.password !== '' && input.password.length < 6) throw new DomainError('Use a password of at least 6 characters.');
  const { plan } = await orgPlan(db, input.orgId, now);
  const level = PLANS[plan].approvals;
  if (level === 'none' || level === 'internal') {
    throw new DomainError('Client approval links and WhatsApp approvals are on the Pro and Agency plans. Upgrade to send posts to clients.');
  }
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(posts).where(and(inArray(posts.id, ids), eq(posts.workspaceId, input.workspaceId))).for('update');
    if (rows.length !== ids.length) throw new DomainError('One of the posts is not in this workspace.');
    for (const p of rows) {
      if (['publishing', 'published', 'partially_failed'].includes(p.status)) throw new DomainError('A published post cannot be sent for approval.');
      const [hasTarget] = await tx.select({ id: postTargets.id }).from(postTargets).where(eq(postTargets.postId, p.id)).limit(1);
      if (!hasTarget) throw new DomainError('Pick at least one channel before sending a post for approval.');
    }
    let reviewer: typeof reviewers.$inferSelect | undefined;
    if (input.reviewerId) {
      [reviewer] = await tx.select().from(reviewers).where(and(eq(reviewers.id, input.reviewerId), eq(reviewers.workspaceId, input.workspaceId)));
      if (!reviewer) throw new DomainError('That reviewer is not in this workspace.');
      if (input.channel === 'whatsapp') {
        if (!reviewer.whatsappE164) throw new DomainError('This reviewer has no WhatsApp number.');
        if (!reviewer.whatsappConsentAt) throw new DomainError('Record the reviewer’s consent to WhatsApp messages first.');
        if (reviewer.whatsappOptOutAt) throw new DomainError('This reviewer replied STOP. Ask them to opt in again before sending on WhatsApp.');
      }
      if (input.channel === 'email' && !reviewer.email) throw new DomainError('This reviewer has no email address.');
    } else if (input.channel !== 'link') {
      throw new DomainError('Pick a reviewer to send by WhatsApp or email.');
    }
    const [ws] = await tx.select({ hours: workspaces.autoApproveHours }).from(workspaces).where(eq(workspaces.id, input.workspaceId));
    const hours = clampAutoApproveHours(ws?.hours);
    const { token, hash } = newApprovalToken();
    const expiresAt = new Date(now.getTime() + APPROVAL_TTL_DAYS * 86_400_000);
    const [req] = await tx
      .insert(approvalRequests)
      .values({
        postId: ids[0]!,
        orgId: input.orgId,
        workspaceId: input.workspaceId,
        reviewerId: reviewer?.id ?? null,
        channel: input.channel,
        tokenHash: hash,
        tokenEnc: process.env.TOKEN_ENCRYPTION_KEY ? encryptSecret(token) : null,
        passwordHash: input.password ? hashPassword(input.password) : null,
        expiresAt,
        sentBy: input.sentBy,
        note: input.note?.trim() || null,
        createdAt: now,
      })
      .returning({ id: approvalRequests.id });
    for (const p of rows) {
      // Snapshot exactly what the reviewer sees, so the version diff and the approval line up.
      const version = await snapshot(tx, p.id, input.sentBy);
      await tx.insert(approvalItems).values({ requestId: req!.id, postId: p.id, orgId: input.orgId, version });
      await tx
        .update(posts)
        .set({ status: 'client_review', approvalDueAt: hours ? new Date(now.getTime() + hours * 3_600_000) : null, updatedAt: now })
        .where(eq(posts.id, p.id));
      // A scheduled post waiting on a client must not publish meanwhile.
      await tx.update(postTargets).set({ status: 'draft', queuedAt: null, preflightAt: null }).where(and(eq(postTargets.postId, p.id), eq(postTargets.status, 'scheduled')));
    }
    return { requestId: req!.id, token, expiresAt };
  });
}

/** The raw token of a stored request (for reminders), or null if it can't be recovered. */
export function recoverApprovalToken(req: { tokenEnc: string | null }): string | null {
  if (!req.tokenEnc) return null;
  try {
    return decryptSecret(req.tokenEnc);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ reviewer side

export interface ApprovalView {
  requestId: string;
  orgId: string;
  workspaceId: string;
  reviewerId: string | null;
  reviewerName: string | null;
  channel: 'link' | 'whatsapp' | 'email';
  expiresAt: Date;
  note: string | null;
  needsPassword: boolean;
  items: {
    postId: string;
    version: number;
    decision: string;
    baseText: string;
    scheduledAt: Date | null;
    stale: boolean;
    targets: { channelId: string; text: string; mediaIds: string[] }[];
  }[];
}

type RequestRef = string | { requestId: string };

async function loadRequest(tx: Tx | DB, ref: RequestRef, now: Date, forUpdate: boolean) {
  if (typeof ref === 'string' && !/^[A-Za-z0-9_-]{16,64}$/.test(ref)) throw new ApprovalLinkError('invalid', 'This approval link is not valid.');
  const q = tx.select().from(approvalRequests).where(typeof ref === 'string' ? eq(approvalRequests.tokenHash, sha256(ref)) : eq(approvalRequests.id, ref.requestId));
  const [req] = forUpdate ? await q.for('update') : await q;
  if (!req) throw new ApprovalLinkError('invalid', 'This approval link is not valid.');
  if (req.usedAt || req.status === 'approved' || req.status === 'changes_requested') throw new ApprovalLinkError('used', 'This approval link has already been used. Ask for a new one if something changed.');
  if (req.status === 'expired' || req.expiresAt.getTime() <= now.getTime()) throw new ApprovalLinkError('expired', 'This approval link has expired. Ask the sender for a new one.');
  if (req.passwordFailures >= MAX_PASSWORD_FAILURES) throw new ApprovalLinkError('locked', 'Too many wrong passwords. Ask the sender for a new link.');
  return req;
}

/** Read a link for display (does not consume it). Password is checked by the caller's form. */
export async function viewApproval(db: DB, token: string, now = new Date()): Promise<ApprovalView> {
  const req = await loadRequest(db, token, now, false);
  const items = await db.select().from(approvalItems).where(eq(approvalItems.requestId, req.id));
  const ps = items.length ? await db.select().from(posts).where(inArray(posts.id, items.map((i) => i.postId))) : [];
  const ts = items.length ? await db.select().from(postTargets).where(inArray(postTargets.postId, items.map((i) => i.postId))).orderBy(asc(postTargets.channelId)) : [];
  const [rv] = req.reviewerId ? await db.select({ name: reviewers.name }).from(reviewers).where(eq(reviewers.id, req.reviewerId)) : [];
  return {
    requestId: req.id,
    orgId: req.orgId,
    workspaceId: req.workspaceId,
    reviewerId: req.reviewerId,
    reviewerName: rv?.name ?? null,
    channel: req.channel,
    expiresAt: req.expiresAt,
    note: req.note,
    needsPassword: !!req.passwordHash,
    items: items.map((i) => {
      const p = ps.find((x) => x.id === i.postId)!;
      return {
        postId: i.postId,
        version: i.version,
        decision: i.decision,
        baseText: p.baseText,
        scheduledAt: p.scheduledAt,
        stale: p.version !== i.version,
        targets: ts.filter((t) => t.postId === i.postId).map((t) => ({ channelId: t.channelId, text: t.text, mediaIds: t.mediaIds })),
      };
    }),
  };
}

/** Check the optional password; counts failures (link locks after 10). */
export async function checkApprovalPassword(db: DB, token: string, password: string | null | undefined, now = new Date()): Promise<void> {
  const req = await loadRequest(db, token, now, false);
  if (!req.passwordHash) return;
  if (!password) throw new ApprovalLinkError('password_required', 'Enter the password you were given to open this link.');
  if (!verifyPassword(password, req.passwordHash)) {
    await db.update(approvalRequests).set({ passwordFailures: sql`${approvalRequests.passwordFailures} + 1` }).where(eq(approvalRequests.id, req.id));
    throw new ApprovalLinkError('password_wrong', 'That password is not right.');
  }
}

export interface Decision {
  postId: string;
  decision: 'approved' | 'changes_requested';
  comment?: string | null;
}

export interface DecideResult {
  requestId: string;
  orgId: string;
  workspaceId: string;
  results: { postId: string; outcome: 'approved' | 'scheduled' | 'changes_requested' | 'stale' }[];
}

/**
 * Submit the reviewer's decisions. Consumes the link (single use). Posts not listed in
 * `decisions` keep waiting (they can be resent). WhatsApp buttons call this with `via: 'whatsapp'`.
 */
export async function decideApproval(
  db: DB,
  input: {
    /** The link token, or (WhatsApp only, after the sender's number was matched to the reviewer) the request id. */
    token: RequestRef;
    decisions: Decision[];
    password?: string | null;
    via: 'link' | 'whatsapp';
    ipHash?: string | null;
    now?: Date;
  },
): Promise<DecideResult> {
  const now = input.now ?? new Date();
  if (typeof input.token !== 'string' && input.via !== 'whatsapp') throw new ApprovalLinkError('invalid', 'This approval link is not valid.');
  if (input.via === 'link') await checkApprovalPassword(db, input.token as string, input.password, now);
  if (input.decisions.length === 0) throw new DomainError('Choose Approve or Request changes for at least one post.');
  for (const d of input.decisions) {
    if (d.decision === 'changes_requested' && !d.comment?.trim()) throw new DomainError('Say what should change so the team can fix it.');
    if (d.comment && d.comment.length > 4000) throw new DomainError('Keep the comment under 4,000 characters.');
  }
  return db.transaction(async (tx) => {
    const req = await loadRequest(tx, input.token, now, true);
    const items = await tx.select().from(approvalItems).where(eq(approvalItems.requestId, req.id));
    const results: DecideResult['results'] = [];
    for (const d of input.decisions) {
      const item = items.find((i) => i.postId === d.postId);
      if (!item || item.decision !== 'pending') continue;
      const [p] = await tx.select().from(posts).where(eq(posts.id, d.postId)).for('update');
      if (!p || p.version !== item.version) {
        await tx.update(approvalItems).set({ decision: 'expired', respondedAt: now }).where(and(eq(approvalItems.requestId, req.id), eq(approvalItems.postId, d.postId)));
        results.push({ postId: d.postId, outcome: 'stale' });
        continue;
      }
      if (d.comment?.trim()) {
        await tx.insert(comments).values({ orgId: req.orgId, postId: p.id, authorReviewerId: req.reviewerId, body: d.comment.trim(), source: input.via === 'whatsapp' ? 'whatsapp' : 'link', createdAt: now });
      }
      await tx.update(approvalItems).set({ decision: d.decision, respondedAt: now }).where(and(eq(approvalItems.requestId, req.id), eq(approvalItems.postId, d.postId)));
      if (d.decision === 'approved') {
        results.push({ postId: p.id, outcome: await approveTx(tx, p.id, now) });
      } else {
        await tx.update(posts).set({ status: 'changes_requested', approvalDueAt: null, updatedAt: now }).where(eq(posts.id, p.id));
        results.push({ postId: p.id, outcome: 'changes_requested' });
      }
    }
    if (results.length === 0) throw new DomainError('These posts have already been answered.');
    const anyChanges = results.some((r) => r.outcome === 'changes_requested');
    await tx
      .update(approvalRequests)
      .set({ usedAt: now, respondedAt: now, status: anyChanges ? 'changes_requested' : 'approved', ipHash: input.ipHash ?? null })
      .where(eq(approvalRequests.id, req.id));
    return { requestId: req.id, orgId: req.orgId, workspaceId: req.workspaceId, results };
  });
}

/** Mark the current version approved and queue it at its chosen time (ASAP if that has passed). */
async function approveTx(tx: Tx, postId: string, now: Date): Promise<'approved' | 'scheduled'> {
  const [p] = await tx.select().from(posts).where(eq(posts.id, postId));
  await tx.update(posts).set({ status: 'approved', approvedAt: now, approvedVersion: p!.version, approvalDueAt: null, updatedAt: now }).where(eq(posts.id, postId));
  if (!p!.scheduledAt) return 'approved';
  const at = p!.scheduledAt.getTime() > now.getTime() ? p!.scheduledAt : new Date(now.getTime() + 60_000);
  const r = await scheduleTx(tx, postId, at, null, now);
  return r === 'scheduled' ? 'scheduled' : 'approved';
}

// ------------------------------------------------------------------ comments & versions

export async function addComment(
  db: DB,
  c: { orgId: string; postId: string; body: string; authorUserId?: string | null; authorReviewerId?: string | null; source: 'app' | 'link' | 'whatsapp' },
): Promise<void> {
  const body = c.body.trim();
  if (!body) throw new DomainError('Write a comment first.');
  if (body.length > 4000) throw new DomainError('Keep the comment under 4,000 characters.');
  await db.insert(comments).values({ orgId: c.orgId, postId: c.postId, body, authorUserId: c.authorUserId ?? null, authorReviewerId: c.authorReviewerId ?? null, source: c.source });
}

export async function postTimeline(db: DB | Tx, postId: string) {
  const [cs, vs, items] = await Promise.all([
    db.select().from(comments).where(eq(comments.postId, postId)).orderBy(asc(comments.createdAt)),
    db.select({ version: postVersions.version, snapshot: postVersions.snapshot, createdAt: postVersions.createdAt }).from(postVersions).where(eq(postVersions.postId, postId)).orderBy(desc(postVersions.version)),
    db
      .select({ requestId: approvalItems.requestId, version: approvalItems.version, decision: approvalItems.decision, respondedAt: approvalItems.respondedAt, channel: approvalRequests.channel, createdAt: approvalRequests.createdAt, reviewerId: approvalRequests.reviewerId })
      .from(approvalItems)
      .innerJoin(approvalRequests, eq(approvalRequests.id, approvalItems.requestId))
      .where(eq(approvalItems.postId, postId))
      .orderBy(desc(approvalRequests.createdAt)),
  ]);
  return { comments: cs, versions: vs, requests: items };
}

// ------------------------------------------------------------------ timers (worker, every minute)

export interface ApprovalTimerDeps {
  /** Send the 24-hour reminder on the request's channel. Must not throw for one bad request. */
  remind: (req: typeof approvalRequests.$inferSelect) => Promise<void>;
}

export async function runApprovalTimers(db: DB, now: Date, deps: ApprovalTimerDeps): Promise<{ autoApproved: number; reminded: number; expired: number }> {
  let autoApproved = 0;
  const due = await db
    .select({ id: posts.id, version: posts.version })
    .from(posts)
    .where(and(eq(posts.status, 'client_review'), lte(posts.approvalDueAt, now)))
    .limit(200);
  for (const d of due) {
    const done = await db.transaction(async (tx) => {
      const [p] = await tx.select().from(posts).where(eq(posts.id, d.id)).for('update');
      if (!p || p.status !== 'client_review' || !p.approvalDueAt || p.approvalDueAt > now) return false;
      const pending = await tx.select().from(approvalItems).where(and(eq(approvalItems.postId, p.id), eq(approvalItems.decision, 'pending'), eq(approvalItems.version, p.version)));
      if (pending.length === 0) return false; // content changed since sending: nothing to auto-approve
      await tx.update(approvalItems).set({ decision: 'approved', respondedAt: now }).where(and(eq(approvalItems.postId, p.id), eq(approvalItems.decision, 'pending')));
      await tx.insert(comments).values({ orgId: p.orgId, postId: p.id, body: 'Approved automatically: no reply within the workspace’s auto-approve window.', source: 'app', createdAt: now });
      await approveTx(tx, p.id, now);
      for (const it of pending) {
        const left = await tx.select({ n: sql<number>`count(*)::int` }).from(approvalItems).where(and(eq(approvalItems.requestId, it.requestId), eq(approvalItems.decision, 'pending')));
        if ((left[0]?.n ?? 0) === 0) await tx.update(approvalRequests).set({ status: 'approved', respondedAt: now }).where(and(eq(approvalRequests.id, it.requestId), eq(approvalRequests.status, 'pending')));
      }
      return true;
    });
    if (done) autoApproved++;
  }

  const expiredRows = await db
    .update(approvalRequests)
    .set({ status: 'expired' })
    .where(and(eq(approvalRequests.status, 'pending'), lte(approvalRequests.expiresAt, now)))
    .returning({ id: approvalRequests.id });

  let reminded = 0;
  const cutoff = new Date(now.getTime() - REMINDER_AFTER_HOURS * 3_600_000);
  const toRemind = await db
    .select()
    .from(approvalRequests)
    .where(and(eq(approvalRequests.status, 'pending'), isNull(approvalRequests.remindedAt), isNull(approvalRequests.usedAt), lte(approvalRequests.createdAt, cutoff)))
    .limit(200);
  for (const r of toRemind) {
    // Claim first so two workers never remind twice.
    const claimed = await db.update(approvalRequests).set({ remindedAt: now }).where(and(eq(approvalRequests.id, r.id), isNull(approvalRequests.remindedAt))).returning({ id: approvalRequests.id });
    if (!claimed.length) continue;
    try {
      await deps.remind(r);
      reminded++;
    } catch (e) {
      console.error('approval reminder failed', r.id, (e as Error).message);
    }
  }
  return { autoApproved, reminded, expired: expiredRows.length };
}
