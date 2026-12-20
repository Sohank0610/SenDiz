/**
 * Post lifecycle domain logic shared by the web app (server actions) and the worker.
 * Callers MUST authorize first (requireRole). These functions use the server connection and
 * re-verify every channel/media id belongs to the post's workspace, so a forged id from the
 * client can never attach another tenant's channel.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { DB, Tx } from './client';
import { DomainError } from './errors';
import { countScheduledPost } from './metering';
import { approvalItems, channels, mediaAssets, posts, postTargets, postVersions, workspaces } from './schema';

export { DomainError };

export interface TargetInput {
  channelId: string;
  text: string;
  thread?: string[] | null;
  mediaIds?: string[];
  firstComment?: string | null;
}

export interface PostInput {
  orgId: string;
  workspaceId: string;
  authorId: string;
  baseText: string;
  targets: TargetInput[];
  tags?: string[];
  utm?: { campaign: string; content?: string } | null;
  evergreenEveryDays?: number | null;
}

const LOCKED = ['publishing', 'published'] as const;

async function assertOwnership(tx: Tx | DB, workspaceId: string, targets: TargetInput[]) {
  const channelIds = [...new Set(targets.map((t) => t.channelId))];
  if (channelIds.length) {
    const rows = await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.workspaceId, workspaceId), inArray(channels.id, channelIds)));
    if (rows.length !== channelIds.length) throw new DomainError('One of the selected channels is not in this workspace.');
  }
  const mediaIds = [...new Set(targets.flatMap((t) => t.mediaIds ?? []))];
  if (mediaIds.length) {
    const rows = await tx.select({ id: mediaAssets.id }).from(mediaAssets).where(and(eq(mediaAssets.workspaceId, workspaceId), inArray(mediaAssets.id, mediaIds)));
    if (rows.length !== mediaIds.length) throw new DomainError('One of the attached files is not in this workspace.');
  }
}

/** Upsert the per-channel versions of a post (one target per channel). */
async function syncTargets(tx: Tx | DB, postId: string, orgId: string, targets: TargetInput[], scheduledAt: Date | null) {
  const keep = targets.map((t) => t.channelId);
  const existing = await tx.select({ id: postTargets.id, channelId: postTargets.channelId, status: postTargets.status }).from(postTargets).where(eq(postTargets.postId, postId));
  // Remove channels that were deselected (never touch ones already published).
  await tx.delete(postTargets).where(and(eq(postTargets.postId, postId), keep.length ? notInArray(postTargets.channelId, keep) : sql`true`, notInArray(postTargets.status, [...LOCKED])));
  for (const t of targets) {
    const row = existing.find((e) => e.channelId === t.channelId);
    const values = { text: t.text, thread: t.thread?.length ? t.thread : null, mediaIds: t.mediaIds ?? [], firstComment: t.firstComment || null };
    if (row) {
      if ((LOCKED as readonly string[]).includes(row.status)) continue;
      await tx.update(postTargets).set(values).where(eq(postTargets.id, row.id));
    } else {
      await tx.insert(postTargets).values({ postId, orgId, channelId: t.channelId, ...values, status: 'draft', scheduledAt, idempotencyKey: `pt_${randomUUID()}` });
    }
  }
}

export async function createPost(db: DB, input: PostInput): Promise<string> {
  return db.transaction(async (tx) => {
    await assertOwnership(tx, input.workspaceId, input.targets);
    const [p] = await tx
      .insert(posts)
      .values({
        orgId: input.orgId,
        workspaceId: input.workspaceId,
        authorId: input.authorId,
        baseText: input.baseText,
        tags: input.tags ?? [],
        utm: input.utm ?? null,
        evergreenEveryDays: input.evergreenEveryDays ?? null,
      })
      .returning({ id: posts.id });
    await syncTargets(tx, p!.id, input.orgId, input.targets, null);
    return p!.id;
  });
}

/** Autosave / save. Editing a scheduled post keeps its schedule; published targets are frozen. */
export async function updatePost(db: DB, postId: string, input: Omit<PostInput, 'orgId' | 'authorId'>): Promise<void> {
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(posts).where(eq(posts.id, postId)).for('update');
    if (!p || p.workspaceId !== input.workspaceId) throw new DomainError('Post not found.');
    if (p.status === 'published' || p.status === 'publishing') throw new DomainError('This post has already been published and can no longer be edited.');
    await assertOwnership(tx, p.workspaceId, input.targets);
    const before = await contentFingerprint(tx, postId);
    await tx
      .update(posts)
      .set({ baseText: input.baseText, tags: input.tags ?? [], utm: input.utm ?? null, evergreenEveryDays: input.evergreenEveryDays ?? null, updatedAt: new Date() })
      .where(eq(posts.id, postId));
    await syncTargets(tx, postId, p.orgId, input.targets, p.scheduledAt);
    if (p.status === 'scheduled') {
      // New channels added to a scheduled post become scheduled too; re-run pre-flight later.
      await tx.update(postTargets).set({ status: 'scheduled', scheduledAt: p.scheduledAt, preflightAt: null, queuedAt: null }).where(and(eq(postTargets.postId, postId), eq(postTargets.status, 'draft')));
    }
    const underApproval = p.approvedVersion !== null || p.status === 'client_review' || p.status === 'approved' || p.status === 'in_review';
    if (underApproval && (await contentFingerprint(tx, postId)) !== before) {
      // The approved (or pending) content changed: record a version and void the approval.
      await snapshot(tx, postId, null);
      await voidApproval(tx, postId);
    }
  });
}

/** Stable fingerprint of what a reviewer approves: base text plus every channel version. */
async function contentFingerprint(tx: Tx | DB, postId: string): Promise<string> {
  const [p] = await tx.select({ baseText: posts.baseText }).from(posts).where(eq(posts.id, postId));
  const ts = await tx
    .select({ c: postTargets.channelId, t: postTargets.text, m: postTargets.mediaIds, th: postTargets.thread, f: postTargets.firstComment })
    .from(postTargets)
    .where(eq(postTargets.postId, postId));
  ts.sort((a, b) => a.c.localeCompare(b.c));
  return JSON.stringify([p?.baseText ?? '', ts]);
}

/**
 * Void an approval after the content changed. If the post requires approval, its targets go back
 * to draft so the worker cannot publish unapproved content; the chosen time is kept.
 */
export async function voidApproval(tx: Tx, postId: string): Promise<void> {
  const [p] = await tx.select({ ws: posts.workspaceId, status: posts.status }).from(posts).where(eq(posts.id, postId));
  if (!p) return;
  const [w] = await tx.select({ req: workspaces.requireApproval }).from(workspaces).where(eq(workspaces.id, p.ws));
  await tx.update(posts).set({ approvedAt: null, approvedVersion: null, approvalDueAt: null, ...(w?.req ? { status: 'draft' as const } : {}), updatedAt: new Date() }).where(eq(posts.id, postId));
  if (w?.req) {
    await tx.update(postTargets).set({ status: 'draft', queuedAt: null, preflightAt: null }).where(and(eq(postTargets.postId, postId), eq(postTargets.status, 'scheduled')));
  }
  await tx.update(approvalItems).set({ decision: 'expired', respondedAt: new Date() }).where(and(eq(approvalItems.postId, postId), eq(approvalItems.decision, 'pending')));
}

/** True when the post's workspace requires approval and the current version isn't approved. */
export async function needsApproval(tx: Tx | DB, postId: string): Promise<boolean> {
  const [r] = await tx
    .select({ req: workspaces.requireApproval, version: posts.version, approvedVersion: posts.approvedVersion })
    .from(posts)
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .where(eq(posts.id, postId));
  return !!r && r.req && r.approvedVersion !== r.version;
}

export async function snapshot(tx: Tx, postId: string, authorId: string | null): Promise<number> {
  const [p] = await tx.select().from(posts).where(eq(posts.id, postId));
  const targets = await tx.select().from(postTargets).where(eq(postTargets.postId, postId));
  const version = (p!.version ?? 1) + 1;
  await tx.update(posts).set({ version }).where(eq(posts.id, postId));
  await tx.insert(postVersions).values({ postId, orgId: p!.orgId, version, snapshot: { post: p, targets }, authorId });
  return version;
}

export type ScheduleResult = 'scheduled' | 'pending_approval';

/**
 * Schedule (or reschedule) every unpublished target. Times are UTC instants.
 * In a workspace that requires approval, an unapproved post only remembers the chosen time and
 * returns 'pending_approval'; it is queued when the client approves.
 */
export async function schedulePost(db: DB, postId: string, at: Date, actorId: string | null, now = new Date()): Promise<ScheduleResult> {
  return db.transaction((tx) => scheduleTx(tx, postId, at, actorId, now));
}

export async function scheduleTx(tx: Tx, postId: string, at: Date, actorId: string | null, now = new Date()): Promise<ScheduleResult> {
  {
    const [p] = await tx.select().from(posts).where(eq(posts.id, postId)).for('update');
    if (!p) throw new DomainError('Post not found.');
    if (p.status === 'published') throw new DomainError('This post is already published.');
    const targets = await tx.select({ id: postTargets.id }).from(postTargets).where(eq(postTargets.postId, postId));
    if (targets.length === 0) throw new DomainError('Pick at least one channel.');
    if (await needsApproval(tx, postId)) {
      await tx.update(posts).set({ scheduledAt: at, updatedAt: new Date() }).where(eq(posts.id, postId));
      return 'pending_approval';
    }
    await countScheduledPost(tx, postId, now); // Free plan: 30 scheduled posts per month
    await tx.update(posts).set({ status: 'scheduled', scheduledAt: at, updatedAt: new Date() }).where(eq(posts.id, postId));
    await tx
      .update(postTargets)
      .set({ status: 'scheduled', scheduledAt: at, attempts: 0, nextAttemptAt: null, preflightAt: null, queuedAt: null, publishStartedAt: null, lastErrorCode: null, lastErrorMessage: null })
      .where(and(eq(postTargets.postId, postId), notInArray(postTargets.status, [...LOCKED])));
    const version = await snapshot(tx, postId, actorId);
    // A reschedule doesn't change content: carry the approval and pending reviews to the new version.
    if (p.approvedVersion === p.version) await tx.update(posts).set({ approvedVersion: version }).where(eq(posts.id, postId));
    await tx.update(approvalItems).set({ version }).where(and(eq(approvalItems.postId, postId), eq(approvalItems.version, p.version), eq(approvalItems.decision, 'pending')));
    return 'scheduled';
  }
}

/** Drag-and-drop on the calendar: move the post to a new time. */
export const reschedulePost = schedulePost;

export async function unschedulePost(db: DB, postId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(posts).set({ status: 'draft', scheduledAt: null, updatedAt: new Date() }).where(and(eq(posts.id, postId), eq(posts.status, 'scheduled')));
    await tx.update(postTargets).set({ status: 'draft', queuedAt: null, preflightAt: null }).where(and(eq(postTargets.postId, postId), eq(postTargets.status, 'scheduled')));
  });
}

/** "Fix and retry" from an alert: publish this target as soon as possible. */
export async function retryTarget(db: DB, targetId: string, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const [t] = await tx.select().from(postTargets).where(eq(postTargets.id, targetId)).for('update');
    if (!t) throw new DomainError('Not found.');
    if (t.status !== 'failed') throw new DomainError('Only failed posts can be retried.');
    await tx.update(postTargets).set({ status: 'scheduled', attempts: 0, nextAttemptAt: now, preflightAt: null, queuedAt: null, publishStartedAt: null, lastErrorCode: null, lastErrorMessage: null }).where(eq(postTargets.id, targetId));
    await tx.update(posts).set({ status: 'scheduled', updatedAt: now }).where(eq(posts.id, t.postId));
  });
}

/** Recompute a post's status from its targets. */
export async function refreshPostStatus(db: DB | Tx, postId: string): Promise<void> {
  const rows = await db.select({ status: postTargets.status }).from(postTargets).where(eq(postTargets.postId, postId));
  if (rows.length === 0) return;
  const s = rows.map((r) => r.status);
  const all = (v: string) => s.every((x) => x === v);
  let status: (typeof posts.$inferSelect)['status'];
  if (all('published')) status = 'published';
  else if (s.includes('publishing')) status = 'publishing';
  else if (all('failed')) status = 'failed';
  else if (s.includes('failed') && s.includes('published') && !s.includes('scheduled')) status = 'partially_failed';
  else if (s.includes('failed') && !s.includes('scheduled')) status = 'failed';
  else if (s.includes('scheduled')) status = 'scheduled';
  else status = 'draft';
  await db.update(posts).set({ status, updatedAt: new Date() }).where(eq(posts.id, postId));
}
