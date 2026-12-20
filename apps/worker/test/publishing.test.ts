import { AdapterError } from '@sendiz/adapters';
import { reschedulePost } from '@sendiz/db';
import { channels, notifications, posts, postTargets } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { afterEach, describe, expect, it } from 'vitest';
import { processTarget } from '../src/publisher';
import { alertExpiring, dispatchDue, refreshTokens, sweep } from '../src/scheduler';
import { harness, type Harness } from './harness';

let h: Harness;
afterEach(async () => h?.t.close());

const targetOf = async (postId: string) => (await h.t.db.select().from(postTargets).where(eq(postTargets.postId, postId)))[0]!;
const MIN = 60_000;

/** Drive the worker loops like production: dispatcher every 15 s, jobs run when due. */
async function runFor(ms: number) {
  for (let elapsed = 0; elapsed <= ms; elapsed += 15_000) {
    await dispatchDue(h.deps);
    const due = h.enqueued.filter((j) => j.startAfter <= h.clock.now);
    const later = h.enqueued.filter((j) => j.startAfter > h.clock.now);
    h.enqueued.splice(0, h.enqueued.length, ...later); // mutate: the worker's enqueue holds this array
    for (const j of due) await processTarget(h.deps, j.targetId);
    h.clock.advance(15_000);
  }
}

describe('publishing reliability (Phase 2 exit checks)', () => {
  it('killing the worker mid-publish and restarting never double-posts', async () => {
    h = await harness();
    const postId = await h.newPost('Diwali offer: 20% off', h.clock.now);
    const { id: targetId } = await targetOf(postId);
    // The platform accepts the post, then the process dies before we record it.
    h.adapter.afterAccept = () => {
      throw new Error('SIGKILL');
    };
    await expect(processTarget(h.deps, targetId)).rejects.toThrow('SIGKILL');
    h.adapter.afterAccept = undefined;
    expect(h.adapter.posts).toHaveLength(1);
    expect((await targetOf(postId)).status).toBe('publishing');

    // Restarted worker: a duplicate job for the same target is ignored (atomic claim)...
    expect(await processTarget(h.deps, targetId)).toBe('skipped');
    // ...and after 10 minutes the sweeper reconciles with the platform instead of reposting.
    h.clock.advance(11 * MIN);
    await sweep(h.deps);
    const t = await targetOf(postId);
    expect(t.status).toBe('published');
    expect(t.externalPostId).toBe('mock-1');
    expect(h.adapter.posts).toHaveLength(1);
  });

  it('when the platform cannot be checked, an interrupted publish is never retried blindly', async () => {
    h = await harness();
    h.adapter.canReconcile = false;
    const postId = await h.newPost('No duplicates please', h.clock.now);
    const { id } = await targetOf(postId);
    h.adapter.afterAccept = () => { throw new Error('SIGKILL'); };
    await expect(processTarget(h.deps, id)).rejects.toThrow();
    h.adapter.afterAccept = undefined;
    h.clock.advance(11 * MIN);
    await sweep(h.deps);
    await runFor(30 * MIN);
    expect(h.adapter.posts).toHaveLength(1);
    expect((await targetOf(postId))).toMatchObject({ status: 'failed', lastErrorCode: 'UNCERTAIN_PUBLISH' });
    expect(h.mails[0]!.subject).toMatch(/couldn't confirm/);
  });

  it('concurrent duplicate jobs publish exactly once', async () => {
    h = await harness();
    const postId = await h.newPost('Once only', h.clock.now);
    const { id } = await targetOf(postId);
    const results = await Promise.all([processTarget(h.deps, id), processTarget(h.deps, id), processTarget(h.deps, id)]);
    expect(results.filter((r) => r === 'published')).toHaveLength(1);
    expect(h.adapter.posts).toHaveLength(1);
  });

  it('a simulated 503 publishes on attempt 3 with 1 and 2 minute backoff', async () => {
    h = await harness();
    const e503 = () => new AdapterError('transient', 'HTTP_503', 'X is temporarily unavailable (503)', undefined, 503);
    h.adapter.script = [e503(), e503()];
    const postId = await h.newPost('Retry me', h.clock.now);
    const start = h.clock.now.getTime();
    await runFor(4 * MIN);
    const t = await targetOf(postId);
    expect(t.status).toBe('published');
    expect(t.attempts).toBe(3);
    expect(h.adapter.posts).toHaveLength(1);
    // attempt 1 at ~0, attempt 2 at +1 min, attempt 3 at +3 min (1 + 2)
    expect(t.publishedAt!.getTime() - start).toBeGreaterThanOrEqual(3 * MIN);
    expect(t.publishedAt!.getTime() - start).toBeLessThan(3 * MIN + 30_000);
    const [p] = await h.t.db.select().from(posts).where(eq(posts.id, postId));
    expect(p!.status).toBe('published');
  });

  it('permanent errors stop immediately and alert by email + in-app within 60 s', async () => {
    h = await harness();
    h.adapter.script = [new AdapterError('permanent', 'DUPLICATE', 'X rejected the post: duplicate content')];
    const postId = await h.newPost('Dup', h.clock.now);
    await runFor(45_000);
    const t = await targetOf(postId);
    expect(t).toMatchObject({ status: 'failed', attempts: 1, lastErrorCode: 'DUPLICATE' });
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0]!.text).toContain(`https://sendiz.app/app/w/cafe/compose/${postId}?retry=${t.id}`);
    const inApp = await h.t.db.select().from(notifications);
    expect(inApp).toHaveLength(1);
    expect(inApp[0]!.kind).toBe('publish_failed');
  });

  it('gives up after the full backoff ladder (1, 2, 5, 10, 15 min)', async () => {
    h = await harness();
    h.adapter.script = Array.from({ length: 10 }, () => new AdapterError('transient', 'HTTP_502', 'bad gateway'));
    const postId = await h.newPost('Never works', h.clock.now);
    await runFor(40 * MIN);
    expect(await targetOf(postId)).toMatchObject({ status: 'failed', attempts: 6 });
    expect(h.adapter.posts).toHaveLength(0);
  });

  it('the sweeper re-enqueues an overdue post whose job was lost', async () => {
    h = await harness();
    const postId = await h.newPost('Lost job', h.clock.now);
    await dispatchDue(h.deps);
    expect(h.enqueued).toHaveLength(1);
    h.enqueued.length = 0; // the queue lost the job (e.g. worker down)
    h.clock.advance(5 * MIN);
    const r = await sweep(h.deps);
    expect(r.requeued).toBe(1);
    expect(h.enqueued[0]!.targetId).toBe((await targetOf(postId)).id);
    await processTarget(h.deps, h.enqueued[0]!.targetId);
    expect((await targetOf(postId)).status).toBe('published');
  });

  it('a dragged post reschedules and publishes within 60 s of its new time; the old slot is ignored', async () => {
    h = await harness();
    const original = new Date(h.clock.now.getTime() + 30 * MIN);
    const postId = await h.newPost('Move me', original);
    const newTime = new Date(h.clock.now.getTime() + 5 * MIN);
    await reschedulePost(h.t.db, postId, newTime, h.userId);
    await runFor(7 * MIN);
    const t = await targetOf(postId);
    expect(t.status).toBe('published');
    expect(t.publishedAt!.getTime() - newTime.getTime()).toBeLessThan(60_000);
    await runFor(30 * MIN); // reaching the original slot must not publish again
    expect(h.adapter.posts).toHaveLength(1);
  });
});

describe('token refresh and expiring alerts', () => {
  it('refreshes tokens expiring within 24 h and stores the new credentials', async () => {
    h = await harness();
    await h.t.db.update(channels).set({ tokenExpiresAt: new Date(h.clock.now.getTime() + 3600_000) }).where(eq(channels.id, h.channelId));
    const r = await refreshTokens(h.deps);
    expect(r.refreshed).toBe(1);
    const [c] = await h.t.db.select().from(channels).where(eq(channels.id, h.channelId));
    expect(c!.tokenExpiresAt!.getTime()).toBeGreaterThan(h.clock.now.getTime() + 3600_000);
    expect(c!.status).toBe('connected');
  });

  it('a revoked refresh token marks the channel broken and alerts', async () => {
    h = await harness();
    const { putSecret } = await import('@sendiz/db');
    const sid = await putSecret(h.t.db, { revoked: true });
    await h.t.db.update(channels).set({ tokenSecretId: sid, tokenExpiresAt: new Date(h.clock.now.getTime() + 3600_000) }).where(eq(channels.id, h.channelId));
    expect((await refreshTokens(h.deps)).broken).toBe(1);
    expect(h.mails[0]!.subject).toMatch(/needs to be reconnected/);
  });

  it('warns once, 7 days ahead, for a token that cannot be refreshed', async () => {
    h = await harness('linkedin');
    h.adapter.refreshable = false;
    await h.t.db.update(channels).set({ tokenExpiresAt: new Date(h.clock.now.getTime() + 6 * 86_400_000) }).where(eq(channels.id, h.channelId));
    expect(await alertExpiring(h.deps)).toBe(1);
    expect(await alertExpiring(h.deps)).toBe(0); // not repeated
    const [c] = await h.t.db.select().from(channels).where(eq(channels.id, h.channelId));
    expect(c!.status).toBe('expiring');
    expect(h.mails[0]!.subject).toMatch(/disconnects in 6 days/);
  });
});
