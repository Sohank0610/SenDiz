import 'server-only';
import { withUser } from '@sendiz/db';
import { channels, mediaAssets, posts, postTargets } from '@sendiz/db/schema';
import { and, eq, inArray, ne } from '@sendiz/db/orm';
import { toZonedTime, format } from 'date-fns-tz';
import { db } from './db';
import { objectStore } from './platform-env';

export interface ComposerChannel {
  id: string;
  platform: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'connected' | 'expiring' | 'broken' | 'rate_limited';
  maxChars: number | null;
}

export async function composerChannels(userId: string, workspaceId: string): Promise<ComposerChannel[]> {
  const rows = await withUser(db(), userId, (tx) =>
    tx.select().from(channels).where(and(eq(channels.workspaceId, workspaceId), ne(channels.status, 'broken'))),
  );
  return rows.map((c) => ({ id: c.id, platform: c.platform, displayName: c.displayName, avatarUrl: c.avatarUrl, status: c.status, maxChars: ((c.meta as { maxChars?: number }).maxChars) ?? null }));
}

export async function composerPost(userId: string, workspaceId: string, postId: string, timeZone: string) {
  return withUser(db(), userId, async (tx) => {
    const [p] = await tx.select().from(posts).where(and(eq(posts.id, postId), eq(posts.workspaceId, workspaceId)));
    if (!p) return null;
    const targets = await tx.select().from(postTargets).where(eq(postTargets.postId, postId));
    const mediaIds = [...new Set(targets.flatMap((t) => t.mediaIds))];
    const media = mediaIds.length ? await tx.select().from(mediaAssets).where(inArray(mediaAssets.id, mediaIds)) : [];
    return {
      id: p.id,
      status: p.status,
      baseText: p.baseText,
      utmCampaign: (p.utm as { campaign?: string } | null)?.campaign ?? '',
      evergreenEveryDays: p.evergreenEveryDays,
      scheduledLocal: p.scheduledAt ? format(toZonedTime(p.scheduledAt, timeZone), "yyyy-MM-dd'T'HH:mm", { timeZone }) : '',
      targets: targets.map((t) => ({ id: t.id, channelId: t.channelId, text: t.text, thread: (t.thread as string[] | null) ?? null, firstComment: t.firstComment, status: t.status, lastErrorCode: t.lastErrorCode, lastErrorMessage: t.lastErrorMessage, externalUrl: t.externalUrl, mediaIds: t.mediaIds })),
      media: await Promise.all(
        media
          .sort((a, b) => mediaIds.indexOf(a.id) - mediaIds.indexOf(b.id))
          .map(async (m) => ({ id: m.id, name: m.originalName ?? 'file', mime: m.mime, scanStatus: m.scanStatus, rejectReason: m.rejectReason, previewUrl: m.scanStatus === 'clean' ? await objectStore().presignGet(m.r2Key, 900).catch(() => null) : null })),
      ),
    };
  });
}
export type ComposerPost = NonNullable<Awaited<ReturnType<typeof composerPost>>>;
