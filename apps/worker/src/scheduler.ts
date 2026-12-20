/** Periodic loops: dispatcher, sweeper, 10-minute pre-flight, token refresh, expiring alerts. */
import { AdapterError, preflight, type PlatformId } from '@sendiz/adapters';
import { getSecret, sendAlert, updateSecret } from '@sendiz/db';
import { channels, mediaAssets, posts, postTargets, workspaces } from '@sendiz/db/schema';
import { and, eq, inArray, isNull, lt, lte, sql } from '@sendiz/db/orm';
import type { WorkerDeps } from './deps';
import { reconcileTarget, STALE_PUBLISHING_MS } from './publisher';

const due = sql`coalesce(${postTargets.nextAttemptAt}, ${postTargets.scheduledAt})`;

/** Every 15 s: hand targets due in the next 15 s to their platform queue (once). */
export async function dispatchDue(deps: WorkerDeps): Promise<number> {
  const now = deps.now();
  const horizon = new Date(now.getTime() + 15_000);
  const rows = await deps.db
    .select({ id: postTargets.id, platform: channels.platform, dueAt: due })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(and(eq(postTargets.status, 'scheduled'), isNull(postTargets.queuedAt), sql`${due} <= ${horizon}`))
    .limit(500);
  for (const r of rows) {
    const claimed = await deps.db.update(postTargets).set({ queuedAt: now }).where(and(eq(postTargets.id, r.id), isNull(postTargets.queuedAt))).returning({ id: postTargets.id });
    if (!claimed.length) continue;
    const dueAt = new Date(r.dueAt as unknown as string);
    await deps.enqueue(r.platform as PlatformId, r.id, dueAt > now ? dueAt : now);
  }
  return rows.length;
}

/**
 * Every minute: (a) re-enqueue overdue targets whose job was lost (worker down, queue reset),
 * (b) reconcile targets stuck in `publishing` after a crash.
 */
export async function sweep(deps: WorkerDeps): Promise<{ requeued: number; reconciled: number }> {
  const now = deps.now();
  const overdueBefore = new Date(now.getTime() - 2 * 60_000);
  const overdue = await deps.db
    .select({ id: postTargets.id, platform: channels.platform })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(and(eq(postTargets.status, 'scheduled'), sql`${due} < ${overdueBefore}`, sql`(${postTargets.queuedAt} is null or ${postTargets.queuedAt} < ${overdueBefore})`))
    .limit(500);
  for (const r of overdue) {
    await deps.db.update(postTargets).set({ queuedAt: now }).where(eq(postTargets.id, r.id));
    await deps.enqueue(r.platform as PlatformId, r.id, now);
    deps.log('sweeper.requeued', { targetId: r.id });
  }
  const stale = await deps.db
    .select()
    .from(postTargets)
    .where(and(eq(postTargets.status, 'publishing'), lt(postTargets.publishStartedAt, new Date(now.getTime() - STALE_PUBLISHING_MS))))
    .limit(100);
  for (const t of stale) await reconcileTarget(deps, t).catch((e) => deps.log('reconcile.error', { targetId: t.id, error: (e as Error).message }));
  return { requeued: overdue.length, reconciled: stale.length };
}

/** Every minute: pre-flight targets due within 10 minutes, so problems surface before the slot. */
export async function preflightUpcoming(deps: WorkerDeps): Promise<number> {
  const now = deps.now();
  const rows = await deps.db
    .select({ t: postTargets, c: channels, wsSlug: workspaces.slug, p: posts })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .innerJoin(posts, eq(posts.id, postTargets.postId))
    .innerJoin(workspaces, eq(workspaces.id, posts.workspaceId))
    .where(and(eq(postTargets.status, 'scheduled'), isNull(postTargets.preflightAt), lte(postTargets.scheduledAt, new Date(now.getTime() + 10 * 60_000))))
    .limit(500);
  let failed = 0;
  for (const { t, c, wsSlug, p } of rows) {
    const media = t.mediaIds.length ? await deps.db.select().from(mediaAssets).where(inArray(mediaAssets.id, t.mediaIds)) : [];
    const issues = preflight({
      platform: c.platform as PlatformId,
      channel: { status: c.status, tokenExpiresAt: c.tokenExpiresAt, meta: c.meta as Record<string, unknown>, displayName: c.displayName },
      text: t.text,
      thread: (t.thread as string[] | null) ?? null,
      media: media.map((m) => ({ id: m.id, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height, durationMs: m.durationMs, scanStatus: m.scanStatus === 'rejected' ? 'infected' : m.scanStatus })),
      enabledPlatforms: deps.enabledPlatforms,
      scheduledAt: t.scheduledAt ?? now,
      now,
    });
    await deps.db.update(postTargets).set({ preflightAt: now }).where(eq(postTargets.id, t.id));
    if (!issues.length) continue;
    failed++;
    const message = issues.map((i) => i.message).join(' ');
    await deps.db.update(postTargets).set({ status: 'failed', lastErrorCode: issues[0]!.code, lastErrorMessage: message }).where(eq(postTargets.id, t.id));
    await sendAlert(deps.db, {
      orgId: p.orgId,
      workspaceId: p.workspaceId,
      kind: 'publish_failed',
      title: `Fix needed: post to ${c.displayName} in 10 minutes`,
      body: `"${p.baseText.slice(0, 80)}" won't publish to ${c.displayName}: ${message}`,
      actionUrl: `${deps.appUrl}/app/w/${wsSlug}/compose/${p.id}?retry=${t.id}`,
      actionLabel: 'Fix and retry',
      payload: { postId: p.id, targetId: t.id, code: issues[0]!.code },
      extraUserId: p.authorId,
    }, deps.mailer);
  }
  return failed;
}

/** Every 5 minutes: refresh tokens expiring within 24 h (spec B5). */
export async function refreshTokens(deps: WorkerDeps): Promise<{ refreshed: number; broken: number }> {
  const now = deps.now();
  const rows = await deps.db
    .select({ c: channels, wsSlug: workspaces.slug })
    .from(channels)
    .innerJoin(workspaces, eq(workspaces.id, channels.workspaceId))
    .where(and(inArray(channels.status, ['connected', 'expiring', 'rate_limited']), lt(channels.tokenExpiresAt, new Date(now.getTime() + 24 * 3600_000))))
    .limit(200);
  let refreshed = 0;
  let broken = 0;
  for (const { c, wsSlug } of rows) {
    const adapter = deps.adapters(c.platform as PlatformId);
    if (!adapter.refreshable || !c.tokenSecretId) continue;
    try {
      const creds = (await getSecret<Record<string, unknown>>(deps.db, c.tokenSecretId)) ?? {};
      const r = await adapter.refresh(creds, { fetch: deps.fetchFor(c.platform as PlatformId), app: await deps.appCredentials(c.platform as PlatformId, c.orgId, c.meta as Record<string, unknown>), now: deps.now });
      await updateSecret(deps.db, c.tokenSecretId, r.credentials);
      await deps.db.update(channels).set({ tokenExpiresAt: r.expiresAt, status: 'connected', refreshFailures: 0, lastError: null, lastCheckedAt: now, expiringAlertSentAt: null }).where(eq(channels.id, c.id));
      refreshed++;
    } catch (e) {
      const auth = e instanceof AdapterError && e.kind === 'auth';
      await deps.db.update(channels).set({ refreshFailures: sql`${channels.refreshFailures} + 1`, lastError: (e as Error).message.slice(0, 500), lastCheckedAt: now, ...(auth ? { status: 'broken' as const } : {}) }).where(eq(channels.id, c.id));
      if (auth) {
        broken++;
        await sendAlert(deps.db, {
          orgId: c.orgId,
          workspaceId: c.workspaceId,
          kind: 'channel_broken',
          title: `${c.displayName} needs to be reconnected`,
          body: `${c.displayName} stopped accepting SenDiz's access. Scheduled posts to it will fail until you reconnect.`,
          actionUrl: `${deps.appUrl}/app/w/${wsSlug}/settings#channels`,
          actionLabel: 'Reconnect',
          payload: { channelId: c.id },
        }, deps.mailer);
      }
    }
  }
  return { refreshed, broken };
}

/** Hourly: warn 7 days before a token that can't be refreshed (or keeps failing) expires. */
export async function alertExpiring(deps: WorkerDeps): Promise<number> {
  const now = deps.now();
  const rows = await deps.db
    .select({ c: channels, wsSlug: workspaces.slug })
    .from(channels)
    .innerJoin(workspaces, eq(workspaces.id, channels.workspaceId))
    .where(and(inArray(channels.status, ['connected', 'expiring']), isNull(channels.expiringAlertSentAt), lt(channels.tokenExpiresAt, new Date(now.getTime() + 7 * 86_400_000))))
    .limit(200);
  let sent = 0;
  for (const { c, wsSlug } of rows) {
    const adapter = deps.adapters(c.platform as PlatformId);
    if (adapter.refreshable && c.refreshFailures === 0) continue;
    const days = Math.max(0, Math.ceil(((c.tokenExpiresAt?.getTime() ?? now.getTime()) - now.getTime()) / 86_400_000));
    await deps.db.update(channels).set({ status: 'expiring', expiringAlertSentAt: now }).where(eq(channels.id, c.id));
    await sendAlert(deps.db, {
      orgId: c.orgId,
      workspaceId: c.workspaceId,
      kind: 'channel_expiring',
      title: `${c.displayName} disconnects in ${days} day${days === 1 ? '' : 's'}`,
      body: `Access to ${c.displayName} expires on ${c.tokenExpiresAt?.toUTCString()}. Reconnect it so scheduled posts keep publishing.`,
      actionUrl: `${deps.appUrl}/app/w/${wsSlug}/settings#channels`,
      actionLabel: 'Reconnect now',
      payload: { channelId: c.id },
    }, deps.mailer);
    sent++;
  }
  return sent;
}

const recentlyQueued = new Map<string, number>();
/** Every 10 s: hand confirmed uploads to the scan queue. */
export async function enqueuePendingScans(deps: WorkerDeps): Promise<number> {
  const now = Date.now();
  for (const [id, at] of recentlyQueued) if (now - at > 5 * 60_000) recentlyQueued.delete(id);
  const rows = await deps.db
    .select({ id: mediaAssets.id })
    .from(mediaAssets)
    .where(and(eq(mediaAssets.scanStatus, 'pending'), sql`${mediaAssets.uploadedAt} is not null`))
    .limit(100);
  let n = 0;
  for (const r of rows) {
    if (recentlyQueued.has(r.id)) continue;
    recentlyQueued.set(r.id, now);
    await deps.enqueueScan(r.id);
    n++;
  }
  return n;
}
