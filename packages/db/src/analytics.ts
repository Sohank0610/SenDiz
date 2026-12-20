/**
 * Analytics (spec Phase 5 step 5).
 * - Metrics are pulled every 6 hours for 30 days after publishing (worker job).
 * - Dashboard numbers use each target's LATEST snapshot.
 * - Best time to post is plain SQL over post_metrics (no model call) and needs ≥ 20 posts.
 */
import { and, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import type { DB } from './client';
import { channels, postMetrics, posts, postTargets } from './schema';

export const METRICS_EVERY_MS = 6 * 3_600_000;
export const METRICS_WINDOW_DAYS = 30;
export const BEST_TIME_MIN_POSTS = 20;

export interface MetricsSnapshot {
  impressions?: number | null;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  clicks?: number | null;
}

/** Published targets due a metrics pull (never pulled, or last pull ≥ 6 h ago), within 30 days. */
export async function targetsDueForMetrics(db: DB, now: Date, limit = 200) {
  const since = new Date(now.getTime() - METRICS_WINDOW_DAYS * 86_400_000);
  const stale = new Date(now.getTime() - METRICS_EVERY_MS);
  return db
    .select({ id: postTargets.id, orgId: postTargets.orgId, channelId: postTargets.channelId, externalPostId: postTargets.externalPostId })
    .from(postTargets)
    .where(and(eq(postTargets.status, 'published'), gte(postTargets.publishedAt, since), or(isNull(postTargets.metricsCheckedAt), lte(postTargets.metricsCheckedAt, stale))))
    .orderBy(postTargets.metricsCheckedAt)
    .limit(limit);
}

/** Store a snapshot (or just mark the check when the platform exposes no metrics). */
export async function recordMetrics(db: DB, t: { id: string; orgId: string }, m: MetricsSnapshot | null, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    if (m) {
      await tx.insert(postMetrics).values({ postTargetId: t.id, orgId: t.orgId, capturedAt: now, impressions: m.impressions ?? null, views: m.views ?? null, likes: m.likes ?? null, comments: m.comments ?? null, shares: m.shares ?? null, clicks: m.clicks ?? null });
    }
    await tx.update(postTargets).set({ metricsCheckedAt: now }).where(eq(postTargets.id, t.id));
  });
}

export interface DashboardData {
  published: number;
  failed: number;
  impressions: number;
  engagements: number;
  engagementRate: number | null;
  byPlatform: { platform: string; posts: number; impressions: number; engagements: number }[];
  topPosts: { postId: string; targetId: string; platform: string; text: string; url: string | null; impressions: number; engagements: number; publishedAt: Date | null }[];
  daily: { day: string; posts: number; engagements: number }[];
}

const n = (v: unknown) => Number(v ?? 0);

/** Workspace dashboard over [from, to). Latest snapshot per target. */
export async function workspaceDashboard(db: DB, workspaceId: string, from: Date, to: Date, timeZone = 'UTC'): Promise<DashboardData> {
  const latest = sql`(
    select distinct on (m.post_target_id) m.post_target_id, m.impressions, m.views, m.likes, m.comments, m.shares, m.clicks
    from post_metrics m order by m.post_target_id, m.captured_at desc
  )`;
  const rows = (await db.execute(sql`
    select t.id as target_id, t.post_id, t.status, t.published_at, t.external_url, t.text, p.base_text, c.platform,
           coalesce(l.impressions, l.views, 0) as impressions,
           coalesce(l.likes,0) + coalesce(l.comments,0) + coalesce(l.shares,0) + coalesce(l.clicks,0) as engagements
    from post_targets t
    join posts p on p.id = t.post_id
    join channels c on c.id = t.channel_id
    left join ${latest} l on l.post_target_id = t.id
    where p.workspace_id = ${workspaceId}
      and t.status in ('published', 'failed')
      and coalesce(t.published_at, t.scheduled_at) >= ${from.toISOString()}::timestamptz
      and coalesce(t.published_at, t.scheduled_at) < ${to.toISOString()}::timestamptz
  `)) as unknown as { rows?: Record<string, unknown>[] } | Record<string, unknown>[];
  const list = (Array.isArray(rows) ? rows : (rows.rows ?? [])) as Record<string, unknown>[];
  const pub = list.filter((r) => r.status === 'published');
  const impressions = pub.reduce((a, r) => a + n(r.impressions), 0);
  const engagements = pub.reduce((a, r) => a + n(r.engagements), 0);
  const plat = new Map<string, { platform: string; posts: number; impressions: number; engagements: number }>();
  for (const r of pub) {
    const k = String(r.platform);
    const e = plat.get(k) ?? { platform: k, posts: 0, impressions: 0, engagements: 0 };
    e.posts++;
    e.impressions += n(r.impressions);
    e.engagements += n(r.engagements);
    plat.set(k, e);
  }
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days = new Map<string, { day: string; posts: number; engagements: number }>();
  for (const r of pub) {
    if (!r.published_at) continue;
    const d = dayFmt.format(new Date(String(r.published_at)));
    const e = days.get(d) ?? { day: d, posts: 0, engagements: 0 };
    e.posts++;
    e.engagements += n(r.engagements);
    days.set(d, e);
  }
  return {
    published: pub.length,
    failed: list.length - pub.length,
    impressions,
    engagements,
    engagementRate: impressions > 0 ? engagements / impressions : null,
    byPlatform: [...plat.values()].sort((a, b) => b.engagements - a.engagements),
    topPosts: [...pub]
      .sort((a, b) => n(b.engagements) - n(a.engagements))
      .slice(0, 5)
      .map((r) => ({ postId: String(r.post_id), targetId: String(r.target_id), platform: String(r.platform), text: String(r.text || r.base_text || ''), url: (r.external_url as string | null) ?? null, impressions: n(r.impressions), engagements: n(r.engagements), publishedAt: r.published_at ? new Date(String(r.published_at)) : null })),
    daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}

export interface BestTime {
  weekday: number; // 0 = Sunday, in the workspace time zone
  hour: number; // 0-23, workspace time zone
  posts: number;
  avgEngagements: number;
}

/**
 * Best time to post: average engagements of published posts grouped by local weekday + hour.
 * Returns null until the workspace has at least 20 published posts with metrics.
 */
export async function bestTimes(db: DB, workspaceId: string, timeZone: string, top = 5): Promise<BestTime[] | null> {
  const res = (await db.execute(sql`
    with latest as (
      select distinct on (m.post_target_id) m.post_target_id,
             coalesce(m.likes,0) + coalesce(m.comments,0) + coalesce(m.shares,0) + coalesce(m.clicks,0) as eng
      from post_metrics m
      join post_targets t on t.id = m.post_target_id
      join posts p on p.id = t.post_id
      where p.workspace_id = ${workspaceId} and t.status = 'published' and t.published_at is not null
      order by m.post_target_id, m.captured_at desc
    ), slots as (
      select extract(dow from (t.published_at at time zone ${timeZone}))::int as weekday,
             extract(hour from (t.published_at at time zone ${timeZone}))::int as hour,
             l.eng
      from latest l join post_targets t on t.id = l.post_target_id
    )
    select weekday, hour, count(*)::int as posts, avg(eng)::float as avg_eng, (select count(*) from latest)::int as total
    from slots group by weekday, hour
    order by avg(eng) desc, count(*) desc
  `)) as unknown as { rows?: Record<string, unknown>[] } | Record<string, unknown>[];
  const list = (Array.isArray(res) ? res : (res.rows ?? [])) as Record<string, unknown>[];
  const total = n(list[0]?.total);
  if (total < BEST_TIME_MIN_POSTS) return null;
  return list.slice(0, top).map((r) => ({ weekday: n(r.weekday), hour: n(r.hour), posts: n(r.posts), avgEngagements: Math.round(n(r.avg_eng) * 10) / 10 }));
}

/** For the worker: the channel + secret needed to fetch one target's metrics. */
export async function metricsContext(db: DB, targetId: string) {
  const [r] = await db
    .select({ platform: channels.platform, meta: channels.meta, tokenSecretId: channels.tokenSecretId, externalPostId: postTargets.externalPostId, orgId: postTargets.orgId, status: channels.status })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(eq(postTargets.id, targetId));
  return r ?? null;
}

export async function latestPublished(db: DB, workspaceId: string, limit = 10) {
  return db
    .select({ id: postTargets.id, publishedAt: postTargets.publishedAt })
    .from(postTargets)
    .innerJoin(posts, eq(posts.id, postTargets.postId))
    .where(and(eq(posts.workspaceId, workspaceId), eq(postTargets.status, 'published')))
    .orderBy(desc(postTargets.publishedAt))
    .limit(limit);
}
