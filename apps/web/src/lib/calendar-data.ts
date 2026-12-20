import 'server-only';
import { withUser } from '@sendiz/db';
import { channels, posts, postTargets } from '@sendiz/db/schema';
import { and, eq, gte, inArray, lt } from '@sendiz/db/orm';
import { format, fromZonedTime, toZonedTime } from 'date-fns-tz';
import { db } from './db';

export interface CalendarPost {
  id: string;
  status: string;
  local: string; // yyyy-MM-ddTHH:mm in the workspace zone
  text: string;
  platforms: string[];
  failed: number;
}

/** Posts in [fromLocal, toLocal) (workspace-zone dates), read under RLS. */
export async function calendarPosts(userId: string, workspaceId: string, tz: string, fromLocal: string, toLocal: string): Promise<CalendarPost[]> {
  const from = fromZonedTime(`${fromLocal}T00:00`, tz);
  const to = fromZonedTime(`${toLocal}T00:00`, tz);
  return withUser(db(), userId, async (tx) => {
    const rows = await tx.select().from(posts).where(and(eq(posts.workspaceId, workspaceId), gte(posts.scheduledAt, from), lt(posts.scheduledAt, to)));
    if (!rows.length) return [];
    const targets = await tx
      .select({ postId: postTargets.postId, status: postTargets.status, platform: channels.platform })
      .from(postTargets)
      .innerJoin(channels, eq(channels.id, postTargets.channelId))
      .where(inArray(postTargets.postId, rows.map((r) => r.id)));
    return rows.map((p) => ({
      id: p.id,
      status: p.status,
      local: format(toZonedTime(p.scheduledAt!, tz), "yyyy-MM-dd'T'HH:mm", { timeZone: tz }),
      text: p.baseText.slice(0, 140),
      platforms: [...new Set(targets.filter((t) => t.postId === p.id).map((t) => t.platform))],
      failed: targets.filter((t) => t.postId === p.id && t.status === 'failed').length,
    }));
  });
}
