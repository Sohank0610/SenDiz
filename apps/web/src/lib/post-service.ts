import 'server-only';
import { preflight, type PlatformId, type PreflightIssue } from '@sendiz/adapters';
import { channels, mediaAssets, posts, postTargets, timeSlots, workspaces } from '@sendiz/db/schema';
import { and, eq, gte, inArray } from '@sendiz/db/orm';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import type { DB } from '@sendiz/db';
import { enabledPlatformsLive } from './platform-env';

export interface TargetIssues {
  channelId: string;
  channelName: string;
  issues: PreflightIssue[];
}

/** Pre-flight every target of a post (spec: at schedule time and 10 minutes before publishing). */
export async function preflightPost(db: DB, postId: string, at: Date, opts: { ignore?: string[] } = {}): Promise<TargetIssues[]> {
  const rows = await db
    .select({ t: postTargets, c: channels })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(eq(postTargets.postId, postId));
  const ids = [...new Set(rows.flatMap((r) => r.t.mediaIds))];
  const media = ids.length ? await db.select().from(mediaAssets).where(inArray(mediaAssets.id, ids)) : [];
  const live = await enabledPlatformsLive();
  return rows
    .filter((r) => r.t.status !== 'published')
    .map(({ t, c }) => ({
      channelId: c.id,
      channelName: c.displayName,
      issues: preflight({
        platform: c.platform as PlatformId,
        channel: { status: c.status, tokenExpiresAt: c.tokenExpiresAt, meta: c.meta as Record<string, unknown>, displayName: c.displayName },
        text: t.text,
        thread: (t.thread as string[] | null) ?? null,
        media: media.filter((m) => t.mediaIds.includes(m.id)).map((m) => ({ id: m.id, mime: m.mime, bytes: m.bytes, width: m.width, height: m.height, durationMs: m.durationMs, scanStatus: m.scanStatus === 'rejected' ? 'infected' : m.scanStatus })),
        enabledPlatforms: live,
        scheduledAt: at,
        now: new Date(),
      }).filter((i) => !opts.ignore?.includes(i.code)),
    }))
    .filter((x) => x.issues.length > 0);
}

/** "2027-01-15T10:30" in the workspace's zone -> UTC instant. The zone comes from the DB, not the client. */
export function localToUtc(local: string, timeZone: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(local)) throw new Error('Invalid date/time');
  return fromZonedTime(local.replace(' ', 'T'), timeZone);
}

export async function workspaceZone(db: DB, workspaceId: string): Promise<string> {
  const [w] = await db.select({ tz: workspaces.timezone }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return w?.tz ?? 'UTC';
}

/** The next posting slot (weekday + local time) after `from` that has no post scheduled at it. */
export async function nextFreeSlot(db: DB, workspaceId: string, from = new Date()): Promise<Date | null> {
  const tz = await workspaceZone(db, workspaceId);
  const slots = await db.select().from(timeSlots).where(eq(timeSlots.workspaceId, workspaceId));
  if (!slots.length) return null;
  const taken = new Set(
    (await db.select({ at: posts.scheduledAt }).from(posts).where(and(eq(posts.workspaceId, workspaceId), eq(posts.status, 'scheduled'), gte(posts.scheduledAt, from))))
      .map((p) => p.at && Math.floor(p.at.getTime() / 60_000)),
  );
  const zonedNow = toZonedTime(from, tz);
  for (let d = 0; d < 28; d++) {
    const day = new Date(zonedNow.getFullYear(), zonedNow.getMonth(), zonedNow.getDate() + d);
    const ymd = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const candidates = slots
      .filter((s) => s.weekday === day.getDay())
      .map((s) => fromZonedTime(`${ymd}T${s.localTime.slice(0, 5)}`, tz))
      .filter((at) => at.getTime() > from.getTime() + 5 * 60_000)
      .sort((a, b) => a.getTime() - b.getTime());
    const free = candidates.find((at) => !taken.has(Math.floor(at.getTime() / 60_000)));
    if (free) return free;
  }
  return null;
}
