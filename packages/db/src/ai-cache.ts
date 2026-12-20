/** 24-hour AI result cache (spec B6). Keys come from aiCacheKey() in @sendiz/ai. */
import { and, eq, gt, lt } from 'drizzle-orm';
import type { DB } from './client';
import { aiCache } from './schema';

export const AI_CACHE_TTL_MS = 24 * 60 * 60_000;

export async function aiCacheGet<T>(db: DB, key: string, workspaceId: string, now = new Date()): Promise<T | null> {
  const [row] = await db
    .select({ result: aiCache.result })
    .from(aiCache)
    .where(and(eq(aiCache.key, key), eq(aiCache.workspaceId, workspaceId), gt(aiCache.createdAt, new Date(now.getTime() - AI_CACHE_TTL_MS))));
  return (row?.result as T) ?? null;
}

export async function aiCacheSet(db: DB, entry: { key: string; orgId: string; workspaceId: string; task: string; result: unknown }, now = new Date()): Promise<void> {
  await db
    .insert(aiCache)
    .values({ ...entry, result: entry.result as object, createdAt: now })
    .onConflictDoUpdate({ target: aiCache.key, set: { result: entry.result as object, createdAt: now } });
}

/** Housekeeping: drop expired entries (called by the worker). */
export async function aiCachePrune(db: DB, now = new Date()): Promise<void> {
  await db.delete(aiCache).where(lt(aiCache.createdAt, new Date(now.getTime() - AI_CACHE_TTL_MS)));
}
