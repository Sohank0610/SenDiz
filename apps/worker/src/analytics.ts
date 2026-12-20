import type { PlatformId } from '@sendiz/adapters';
import { getSecret, metricsContext, recordMetrics, runMonthlyReports, targetsDueForMetrics } from '@sendiz/db';
import type { WorkerDeps } from './deps';

/** Pull metrics for published posts (every 6 h for 30 days). One bad channel never blocks others. */
export async function pullMetrics(deps: WorkerDeps): Promise<{ pulled: number; failed: number }> {
  const now = deps.now();
  const due = await targetsDueForMetrics(deps.db, now, 200);
  let pulled = 0;
  let failed = 0;
  for (const t of due) {
    try {
      const ctx = await metricsContext(deps.db, t.id);
      if (!ctx || !ctx.externalPostId || ctx.status === 'broken' || !deps.enabledPlatforms.includes(ctx.platform as PlatformId)) {
        await recordMetrics(deps.db, t, null, now);
        continue;
      }
      const platform = ctx.platform as PlatformId;
      const credentials = ctx.tokenSecretId ? ((await getSecret<Record<string, unknown>>(deps.db, ctx.tokenSecretId)) ?? {}) : {};
      const m = await deps.adapters(platform).fetchMetrics(credentials, ctx.meta as Record<string, unknown>, ctx.externalPostId, {
        fetch: deps.fetchFor(platform),
        app: await deps.appCredentials(platform, ctx.orgId, ctx.meta as Record<string, unknown>),
        now: deps.now,
      });
      await recordMetrics(deps.db, t, m, now);
      pulled++;
    } catch (e) {
      // Mark checked anyway so a failing platform is retried in 6 h, not hammered every run.
      await recordMetrics(deps.db, t, null, now).catch(() => undefined);
      failed++;
      deps.log('metrics.failed', { targetId: t.id, error: (e as Error).message });
    }
  }
  return { pulled, failed };
}

export function monthlyReports(deps: WorkerDeps) {
  return runMonthlyReports(deps.db, deps.now(), { put: (key, bytes, type) => deps.store.put(key, bytes, type) });
}
