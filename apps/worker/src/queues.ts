import { WAVE_A, type PlatformId } from '@sendiz/adapters';
import type { PgBoss } from 'pg-boss';
import { PLATFORM_RATES, TokenBucket } from './bucket';
import type { WorkerDeps } from './deps';
import { scanAsset } from './media';
import { processTarget } from './publisher';

export const publishQueue = (p: PlatformId) => `publish.${p}`;
export const SCAN_QUEUE = 'media.scan';

async function startPlatformQueue(boss: PgBoss, deps: WorkerDeps, p: PlatformId) {
  const q = publishQueue(p);
  await boss.createQueue(q).catch(() => undefined);
  const rate = PLATFORM_RATES[p] ?? { capacity: 5, perSec: 1 };
  const bucket = new TokenBucket(rate.capacity, rate.perSec);
  await boss.work<{ targetId: string }>(q, { batchSize: 1, pollingIntervalSeconds: 2 }, async ([job]) => {
    if (!job) return;
    await bucket.take();
    await processTarget(deps, job.data.targetId);
  });
}

/** One pg-boss queue per platform, each paced by its own token bucket (spec Phase 2 step 7). */
export async function startQueues(boss: PgBoss, deps: WorkerDeps, platforms: PlatformId[] = WAVE_A) {
  for (const p of platforms) await startPlatformQueue(boss, deps, p);
  await startScanQueue(boss, deps);
}

/** Starts the queue of each platform once, including platforms switched on while running. */
export function queueStarter(boss: PgBoss, deps: WorkerDeps) {
  const started = new Set<PlatformId>();
  return async (platforms: PlatformId[]) => {
    for (const p of platforms) {
      if (started.has(p)) continue;
      await startPlatformQueue(boss, deps, p);
      started.add(p);
    }
  };
}

export async function startScanQueue(boss: PgBoss, deps: WorkerDeps) {
  await boss.createQueue(SCAN_QUEUE).catch(() => undefined);
  await boss.work<{ assetId: string }>(SCAN_QUEUE, { batchSize: 1, pollingIntervalSeconds: 2 }, async ([job]) => {
    if (job) await scanAsset(deps, job.data.assetId);
  });
}

export function makeEnqueuers(boss: PgBoss) {
  return {
    // retryLimit 0: publish retries are owned by the publisher (custom backoff + reconcile).
    enqueue: async (platform: PlatformId, targetId: string, startAfter: Date) => {
      await boss.send(publishQueue(platform), { targetId }, { startAfter, retryLimit: 0 });
    },
    // Scans retry if ClamAV is briefly unavailable.
    enqueueScan: async (assetId: string) => {
      await boss.send(SCAN_QUEUE, { assetId }, { retryLimit: 10, retryDelay: 30, retryBackoff: true });
    },
  };
}
