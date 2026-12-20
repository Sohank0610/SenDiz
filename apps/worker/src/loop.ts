/**
 * Long-lived worker process. Publishing happens ONLY here (spec A2.6), never in request
 * handlers. Phase 1 ships the process shell: heartbeat, DB liveness, health endpoint and graceful
 * shutdown. Phase 2 registers the pg-boss queues (one per platform) on top of this loop.
 */
export interface WorkerDeps {
  /** Liveness probe for the database; throws on failure. */
  checkDb?: () => Promise<void>;
  intervalMs?: number;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
}

export interface WorkerState {
  startedAt: Date;
  lastTickAt: Date | null;
  ticks: number;
  dbOk: boolean | null;
  stopping: boolean;
}

export function createWorker({ checkDb, intervalMs = 30_000, log = () => {} }: WorkerDeps = {}) {
  const state: WorkerState = { startedAt: new Date(), lastTickAt: null, ticks: 0, dbOk: null, stopping: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;

  async function tick() {
    if (checkDb) {
      try {
        await checkDb();
        state.dbOk = true;
      } catch (e) {
        state.dbOk = false;
        log('db check failed', { error: (e as Error).message });
      }
    }
    state.ticks += 1;
    state.lastTickAt = new Date();
  }

  function schedule() {
    if (state.stopping) return;
    timer = setTimeout(() => {
      running = tick().finally(schedule);
    }, intervalMs);
  }

  return {
    state,
    async start() {
      log('worker started');
      running = tick();
      await running;
      schedule();
    },
    async stop() {
      state.stopping = true;
      if (timer) clearTimeout(timer);
      await running;
      log('worker stopped');
    },
    /** Healthy when the loop has ticked recently and the DB (if checked) answered. */
    healthy(now = Date.now()) {
      const fresh = state.lastTickAt !== null && now - state.lastTickAt.getTime() < intervalMs * 3;
      return fresh && state.dbOk !== false && !state.stopping;
    },
  };
}
