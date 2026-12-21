/**
 * Publishing core. Runs ONLY in the worker (spec A2.6).
 *
 * At-most-once guarantee:
 *  1. A target is claimed with an atomic `scheduled -> publishing` UPDATE, so two jobs (or two
 *     workers) can never both publish it.
 *  2. If the process dies after the platform accepted the post but before we recorded it, the
 *     target is left in `publishing`. The sweeper later reconciles it via the adapter's
 *     findRecent(); if the platform cannot be queried, the target is failed as "uncertain" and the
 *     user is asked to check, instead of risking a duplicate.
 */
import { AdapterError, applyUtm, preflight, type MediaItem, type PlatformId } from '@sendiz/adapters';
import { chargeX, getSecret, needsApproval, orgDeletionPending, refreshPostStatus, sendAlert, updateSecret, xCreditCostMicros, xCreditsLeft, xCreditsMessage, xCreditsNeeded, type DB } from '@sendiz/db';
import { channels, mediaAssets, posts, postTargets, usageEvents, workspaces } from '@sendiz/db/schema';
import { and, eq, inArray, sql } from '@sendiz/db/orm';
import type { WorkerDeps } from './deps';

/** Retry delays after attempt 1, 2, 3, 4, 5 (spec: 1, 2, 5, 10, 15 minutes). */
export const BACKOFF_MINUTES = [1, 2, 5, 10, 15];
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;
export const STALE_PUBLISHING_MS = 10 * 60_000;

export type Outcome = 'skipped' | 'published' | 'retry' | 'failed';

type Target = typeof postTargets.$inferSelect;

async function loadContext(db: DB, t: Target) {
  const [row] = await db
    .select({ post: posts, channel: channels, wsSlug: workspaces.slug })
    .from(posts)
    .innerJoin(channels, eq(channels.id, t.channelId))
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .where(eq(posts.id, t.postId));
  if (!row) throw new Error(`Target ${t.id} has no post/channel`);
  const media = t.mediaIds.length ? await db.select().from(mediaAssets).where(inArray(mediaAssets.id, t.mediaIds)) : [];
  // Keep the user's chosen order.
  media.sort((a, b) => t.mediaIds.indexOf(a.id) - t.mediaIds.indexOf(b.id));
  return { ...row, media };
}

function fixLink(deps: WorkerDeps, wsSlug: string, postId: string, targetId: string) {
  return `${deps.appUrl}/app/w/${wsSlug}/compose/${postId}?retry=${targetId}`;
}

async function fail(deps: WorkerDeps, t: Target, ctx: Awaited<ReturnType<typeof loadContext>>, code: string, message: string, kind: 'publish_failed' | 'publish_uncertain' | 'channel_broken' = 'publish_failed') {
  await deps.db.update(postTargets).set({ status: 'failed', lastErrorCode: code, lastErrorMessage: message.slice(0, 1000), publishStartedAt: null, nextAttemptAt: null }).where(eq(postTargets.id, t.id));
  await refreshPostStatus(deps.db, t.postId);
  const channelName = ctx.channel.displayName;
  await sendAlert(
    deps.db,
    {
      orgId: ctx.post.orgId,
      workspaceId: ctx.post.workspaceId,
      kind,
      title: kind === 'publish_uncertain' ? `Check ${channelName}: we couldn't confirm a post` : `Post to ${channelName} failed`,
      body:
        kind === 'publish_uncertain'
          ? `Publishing to ${channelName} was interrupted and the platform can't be checked automatically. Look at the channel: if the post is missing, use "Fix and retry". We did not retry, to avoid posting twice.`
          : `"${ctx.post.baseText.slice(0, 80)}" could not be published to ${channelName}. Reason: ${message}`,
      actionUrl: fixLink(deps, ctx.wsSlug, t.postId, t.id),
      actionLabel: 'Fix and retry',
      payload: { postId: t.postId, targetId: t.id, code },
      extraUserId: ctx.post.authorId,
    },
    deps.mailer,
  );
  deps.log('publish.failed', { targetId: t.id, code });
  return 'failed' as const;
}

export async function processTarget(deps: WorkerDeps, targetId: string): Promise<Outcome> {
  const now = deps.now();
  const [t] = await deps.db
    .update(postTargets)
    .set({ status: 'publishing', attempts: sql`${postTargets.attempts} + 1`, publishStartedAt: now, queuedAt: null })
    .where(and(eq(postTargets.id, targetId), eq(postTargets.status, 'scheduled'), sql`coalesce(${postTargets.nextAttemptAt}, ${postTargets.scheduledAt}) <= ${new Date(now.getTime() + 5_000)}`))
    .returning();
  if (!t) return 'skipped'; // already claimed, rescheduled, unscheduled or not yet due
  // Defence in depth: a post in a workspace that requires approval never publishes unapproved,
  // even if a target was scheduled by a bug or a direct database edit.
  if (await needsApproval(deps.db, t.postId)) {
    await deps.db
      .update(postTargets)
      .set({ status: 'draft', attempts: sql`greatest(${postTargets.attempts} - 1, 0)`, publishStartedAt: null, lastErrorCode: 'APPROVAL_REQUIRED', lastErrorMessage: 'This post needs client approval before it can publish.' })
      .where(eq(postTargets.id, t.id));
    deps.log('publish.blocked_unapproved', { targetId: t.id });
    return 'skipped';
  }
  // The owner asked to delete the organization: nothing more goes out while the 30 days run.
  if (await orgDeletionPending(deps.db, t.orgId)) {
    await deps.db
      .update(postTargets)
      .set({ status: 'draft', attempts: sql`greatest(${postTargets.attempts} - 1, 0)`, publishStartedAt: null, lastErrorCode: 'ORG_DELETION_PENDING', lastErrorMessage: 'Publishing is paused because this organization is scheduled for deletion.' })
      .where(eq(postTargets.id, t.id));
    deps.log('publish.blocked_org_deletion', { targetId: t.id });
    return 'skipped';
  }
  await refreshPostStatus(deps.db, t.postId);

  const ctx = await loadContext(deps.db, t);
  const platform = ctx.channel.platform as PlatformId;

  const issues = preflight({
    platform,
    channel: { status: ctx.channel.status, tokenExpiresAt: ctx.channel.tokenExpiresAt, meta: ctx.channel.meta as Record<string, unknown>, displayName: ctx.channel.displayName },
    text: t.text,
    thread: (t.thread as string[] | null) ?? null,
    media: ctx.media.map((m) => ({ id: m.id, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height, durationMs: m.durationMs, scanStatus: m.scanStatus === 'rejected' ? 'infected' : m.scanStatus })),
    enabledPlatforms: deps.enabledPlatforms,
    scheduledAt: now,
    now,
  });
  if (issues.length) return fail(deps, t, ctx, issues[0]!.code, issues.map((i) => i.message).join(' '));

  // X credits: 1 per post, 14 with a link; own developer key uses none. Never affects other channels.
  const channelMeta = ctx.channel.meta as Record<string, unknown>;
  const xCredits = xCreditsNeeded([{ platform, text: t.text, thread: (t.thread as string[] | null) ?? null, ownKey: channelMeta.ownKey === true }]);
  if (xCredits > 0) {
    const left = await xCreditsLeft(deps.db, ctx.post.orgId, now);
    if (left < xCredits) return fail(deps, t, ctx, 'X_CREDITS_EXHAUSTED', xCreditsMessage(xCredits, left));
  }

  const credentials = ctx.channel.tokenSecretId ? ((await getSecret<Record<string, unknown>>(deps.db, ctx.channel.tokenSecretId)) ?? {}) : {};
  const adapter = deps.adapters(platform);
  const app = await deps.appCredentials(platform, ctx.post.orgId, ctx.channel.meta as Record<string, unknown>);
  const utm = ctx.post.utm as { campaign?: string; content?: string } | null;
  const tag = (s: string) => applyUtm(s, utm?.campaign ? { source: platform, campaign: utm.campaign, content: utm.content } : null);
  const media: MediaItem[] = ctx.media.map((m) => ({ id: m.id, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height, durationMs: m.durationMs, load: () => deps.store.get(m.r2Key), publicUrl: () => deps.store.presignGet(m.r2Key, 900) }));

  try {
    const res = await adapter.publish(
      {
        credentials,
        meta: { ...(ctx.channel.meta as Record<string, unknown>), externalId: ctx.channel.externalId },
        text: tag(t.text),
        thread: ((t.thread as string[] | null) ?? []).map(tag),
        media,
        firstComment: t.firstComment ? tag(t.firstComment) : null,
        idempotencyKey: t.idempotencyKey,
      },
      { fetch: deps.fetchFor(platform), app, now: deps.now },
    );
    await deps.db.transaction(async (tx) => {
      await tx.update(postTargets).set({ status: 'published', externalPostId: res.externalId, externalUrl: res.url, publishedAt: deps.now(), publishStartedAt: null, lastErrorCode: null, lastErrorMessage: null, nextAttemptAt: null }).where(eq(postTargets.id, t.id));
      await tx.insert(usageEvents).values({ orgId: ctx.post.orgId, workspaceId: ctx.post.workspaceId, kind: 'post_published', quantity: 1, refId: t.id });
      await chargeX(tx, { orgId: ctx.post.orgId, workspaceId: ctx.post.workspaceId, credits: xCredits, costMicros: xCredits * xCreditCostMicros(), refId: t.id }, deps.now());
    });
    if (res.credentials && ctx.channel.tokenSecretId) await updateSecret(deps.db, ctx.channel.tokenSecretId, res.credentials);
    await refreshPostStatus(deps.db, t.postId);
    await maybeRecycleEvergreen(deps, t.postId);
    deps.log('publish.ok', { targetId: t.id, platform, attempt: t.attempts });
    return 'published';
  } catch (e) {
    if (!(e instanceof AdapterError)) throw e; // unknown failure: leave `publishing` for the reconciler
    if (e.kind === 'transient' || e.kind === 'rate_limited') {
      if (t.attempts >= MAX_ATTEMPTS) return fail(deps, t, ctx, e.code, `${e.message} (gave up after ${t.attempts} attempts)`);
      const delayMs = Math.max(BACKOFF_MINUTES[t.attempts - 1]! * 60_000, (e.retryAfterSec ?? 0) * 1000);
      await deps.db.update(postTargets).set({ status: 'scheduled', nextAttemptAt: new Date(now.getTime() + delayMs), publishStartedAt: null, lastErrorCode: e.code, lastErrorMessage: e.message.slice(0, 1000) }).where(eq(postTargets.id, t.id));
      await refreshPostStatus(deps.db, t.postId);
      deps.log('publish.retry', { targetId: t.id, attempt: t.attempts, inMs: delayMs, code: e.code });
      return 'retry';
    }
    if (e.kind === 'auth') {
      await deps.db.update(channels).set({ status: 'broken', lastError: e.message }).where(eq(channels.id, ctx.channel.id));
      return fail(deps, t, ctx, e.code, e.message, 'channel_broken');
    }
    return fail(deps, t, ctx, e.code, e.message);
  }
}

/**
 * Crash recovery for targets stuck in `publishing` (spec exit check: no double post after a
 * worker kill).
 */
export async function reconcileTarget(deps: WorkerDeps, t: Target): Promise<'published' | 'requeued' | 'uncertain'> {
  const ctx = await loadContext(deps.db, t);
  const platform = ctx.channel.platform as PlatformId;
  const adapter = deps.adapters(platform);
  if (adapter.findRecent) {
    const credentials = ctx.channel.tokenSecretId ? ((await getSecret<Record<string, unknown>>(deps.db, ctx.channel.tokenSecretId)) ?? {}) : {};
    const since = new Date((t.publishStartedAt ?? deps.now()).getTime() - 60_000);
    const found = await adapter.findRecent(
      { credentials, meta: { ...(ctx.channel.meta as Record<string, unknown>), externalId: ctx.channel.externalId }, text: t.text, since },
      { fetch: deps.fetchFor(platform), app: await deps.appCredentials(platform, ctx.post.orgId, ctx.channel.meta as Record<string, unknown>), now: deps.now },
    );
    if (found) {
      await deps.db.update(postTargets).set({ status: 'published', externalPostId: found.externalId, externalUrl: found.url, publishedAt: deps.now(), publishStartedAt: null }).where(and(eq(postTargets.id, t.id), eq(postTargets.status, 'publishing')));
      await refreshPostStatus(deps.db, t.postId);
      deps.log('reconcile.found', { targetId: t.id });
      return 'published';
    }
    // Confirmed absent: safe to publish again.
    await deps.db.update(postTargets).set({ status: 'scheduled', nextAttemptAt: deps.now(), publishStartedAt: null, queuedAt: null }).where(and(eq(postTargets.id, t.id), eq(postTargets.status, 'publishing')));
    await refreshPostStatus(deps.db, t.postId);
    deps.log('reconcile.requeued', { targetId: t.id });
    return 'requeued';
  }
  await fail(deps, t, ctx, 'UNCERTAIN_PUBLISH', 'Publishing was interrupted and could not be verified.', 'publish_uncertain');
  return 'uncertain';
}

/** Evergreen recycling: once fully published, schedule a copy N days later. */
async function maybeRecycleEvergreen(deps: WorkerDeps, postId: string) {
  const [p] = await deps.db.select().from(posts).where(eq(posts.id, postId));
  if (!p || p.status !== 'published' || !p.evergreenEveryDays) return;
  const targets = await deps.db.select().from(postTargets).where(eq(postTargets.postId, postId));
  const at = new Date(deps.now().getTime() + p.evergreenEveryDays * 86_400_000);
  await deps.db.transaction(async (tx) => {
    const [copy] = await tx
      .insert(posts)
      .values({ orgId: p.orgId, workspaceId: p.workspaceId, authorId: p.authorId, baseText: p.baseText, tags: p.tags, utm: p.utm, evergreenEveryDays: p.evergreenEveryDays, evergreenSourceId: p.evergreenSourceId ?? p.id, status: 'scheduled', scheduledAt: at })
      .returning({ id: posts.id });
    await tx.insert(postTargets).values(
      targets.map((t) => ({ postId: copy!.id, orgId: t.orgId, channelId: t.channelId, text: t.text, mediaIds: t.mediaIds, firstComment: t.firstComment, thread: t.thread, status: 'scheduled' as const, scheduledAt: at, idempotencyKey: `pt_${crypto.randomUUID()}` })),
    );
  });
  deps.log('evergreen.scheduled', { from: postId, at: at.toISOString() });
}
