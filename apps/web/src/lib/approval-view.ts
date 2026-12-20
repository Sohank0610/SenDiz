import 'server-only';
import { PLANS } from '@sendiz/billing';
import { diffWords, type ApprovalView, type DiffPart } from '@sendiz/db';
import { approvalItems, channels, comments, mediaAssets, organizations, postVersions, reviewers, workspaces } from '@sendiz/db/schema';
import { and, asc, desc, eq, inArray, lt } from '@sendiz/db/orm';
import { db } from './db';
import { objectStore } from './platform-env';

export interface PublicApprovalItem {
  postId: string;
  decision: string;
  stale: boolean;
  scheduledAt: string | null;
  baseText: string;
  changes: DiffPart[] | null;
  targets: { platform: string; channel: string; text: string; images: string[] }[];
  comments: { who: string; body: string; at: string }[];
}

export interface PublicApproval {
  workspaceName: string;
  brandColor: string | null;
  logoUrl: string | null;
  whiteLabel: boolean;
  reviewerName: string | null;
  note: string | null;
  expiresAt: string;
  items: PublicApprovalItem[];
}

/**
 * Everything the reviewer sees, scoped strictly to the request's workspace (channel and media
 * ids are re-checked against it). Only called after the token (and password, if any) passed.
 */
export async function buildPublicApproval(view: ApprovalView): Promise<PublicApproval> {
  const d = db();
  const [ws] = await d.select().from(workspaces).where(eq(workspaces.id, view.workspaceId));
  const [org] = await d.select({ plan: organizations.plan, trial: organizations.trialEndsAt }).from(organizations).where(eq(organizations.id, view.orgId));
  const channelIds = [...new Set(view.items.flatMap((i) => i.targets.map((t) => t.channelId)))];
  const chs = channelIds.length ? await d.select({ id: channels.id, platform: channels.platform, name: channels.displayName }).from(channels).where(and(inArray(channels.id, channelIds), eq(channels.workspaceId, view.workspaceId))) : [];
  const mediaIds = [...new Set(view.items.flatMap((i) => i.targets.flatMap((t) => t.mediaIds)))];
  const media = mediaIds.length ? await d.select({ id: mediaAssets.id, key: mediaAssets.r2Key, mime: mediaAssets.mime }).from(mediaAssets).where(and(inArray(mediaAssets.id, mediaIds), eq(mediaAssets.workspaceId, view.workspaceId), eq(mediaAssets.scanStatus, 'clean'))) : [];
  const urls = new Map<string, string>();
  await Promise.all(media.filter((m) => m.mime.startsWith('image/')).map(async (m) => urls.set(m.id, await objectStore().presignGet(m.key, 900).catch(() => ''))));

  const items: PublicApprovalItem[] = [];
  for (const i of view.items) {
    // "What changed": compare with the version this client was last asked about, if any.
    const [prev] = await d
      .select({ version: approvalItems.version })
      .from(approvalItems)
      .where(and(eq(approvalItems.postId, i.postId), lt(approvalItems.version, i.version)))
      .orderBy(desc(approvalItems.version))
      .limit(1);
    let changes: DiffPart[] | null = null;
    if (prev) {
      const [snap] = await d.select({ s: postVersions.snapshot }).from(postVersions).where(and(eq(postVersions.postId, i.postId), eq(postVersions.version, prev.version)));
      const before = (snap?.s as { post?: { baseText?: string } } | undefined)?.post?.baseText;
      if (typeof before === 'string' && before !== i.baseText) changes = diffWords(before, i.baseText);
    }
    const cs = await d
      .select({ body: comments.body, at: comments.createdAt, reviewer: reviewers.name, source: comments.source, userId: comments.authorUserId })
      .from(comments)
      .leftJoin(reviewers, eq(reviewers.id, comments.authorReviewerId))
      .where(eq(comments.postId, i.postId))
      .orderBy(asc(comments.createdAt));
    items.push({
      postId: i.postId,
      decision: i.decision,
      stale: i.stale,
      scheduledAt: i.scheduledAt?.toISOString() ?? null,
      baseText: i.baseText,
      changes,
      targets: i.targets.map((t) => {
        const c = chs.find((x) => x.id === t.channelId);
        return { platform: c?.platform ?? 'channel', channel: c?.name ?? 'Channel', text: t.text, images: t.mediaIds.map((m) => urls.get(m)).filter((u): u is string => !!u) };
      }),
      comments: cs.map((c) => ({ who: c.reviewer ?? (c.userId ? ws?.name ?? 'Team' : 'Team'), body: c.body, at: c.at.toISOString() })),
    });
  }
  const plan = org?.plan ?? 'free';
  return {
    workspaceName: ws?.name ?? 'Your agency',
    brandColor: ws?.brandColor ?? null,
    logoUrl: ws?.logoPath ? await objectStore().presignGet(ws.logoPath, 900).catch(() => null) : null,
    whiteLabel: PLANS[plan as keyof typeof PLANS]?.whiteLabel ?? false,
    reviewerName: view.reviewerName,
    note: view.note,
    expiresAt: view.expiresAt.toISOString(),
    items,
  };
}
