import { describe, expect, it, vi } from 'vitest';
import { createWorker } from '../src/loop';

describe('worker loop', () => {
  it('ticks, reports health, and stops cleanly', async () => {
    vi.useFakeTimers();
    const checkDb = vi.fn(async () => {});
    const w = createWorker({ checkDb, intervalMs: 1000 });
    await w.start();
    expect(w.state.ticks).toBe(1);
    expect(w.healthy()).toBe(true);
    await vi.advanceTimersByTimeAsync(3100);
    expect(w.state.ticks).toBe(4);
    await w.stop();
    expect(w.healthy()).toBe(false);
    vi.useRealTimers();
  });

  it('is unhealthy when the database check fails', async () => {
    const w = createWorker({ checkDb: async () => { throw new Error('down'); }, intervalMs: 1000 });
    await w.start();
    expect(w.state.dbOk).toBe(false);
    expect(w.healthy()).toBe(false);
    await w.stop();
  });
});
