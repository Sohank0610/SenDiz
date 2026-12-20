import { createPost, ensureBalance, periodStart, QuotaError, schedulePost, usageSummary } from '@sendiz/db';
import { channels, creditBalances, notifications, organizations, postTargets, usageEvents } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { afterEach, describe, expect, it } from 'vitest';
import { processTarget } from '../src/publisher';
import { harness, type Harness } from './harness';

let h: Harness;
afterEach(async () => h?.t.close());

async function addChannel(platform: 'linkedin' | 'x', meta: Record<string, unknown> = {}) {
  const [ch] = await h.t.db
    .insert(channels)
    .values({ orgId: h.orgId, workspaceId: h.workspaceId, platform, externalId: `ext-${platform}-${Math.random()}`, displayName: `Cafe on ${platform}`, tokenExpiresAt: new Date(Date.now() + 30 * 86_400_000), meta })
    .returning();
  return ch!.id;
}

async function post(targets: Array<{ channelId: string; text: string; thread?: string[] }>) {
  const id = await createPost(h.t.db, { orgId: h.orgId, workspaceId: h.workspaceId, authorId: h.userId, baseText: targets[0]!.text, targets });
  await schedulePost(h.t.db, id, h.clock.now, h.userId, h.clock.now);
  const rows = await h.t.db.select().from(postTargets).where(eq(postTargets.postId, id));
  for (const r of rows) await processTarget(h.deps, r.id);
  return h.t.db.select().from(postTargets).where(eq(postTargets.postId, id));
}

async function balance() {
  return (await h.t.db.select().from(creditBalances).where(and(eq(creditBalances.orgId, h.orgId), eq(creditBalances.periodStart, periodStart(h.clock.now)))))[0]!;
}

describe('X credits (Phase 3 exit checks)', () => {
  it('an X post with a link uses 14 credits; without a link 1; each thread part counts', async () => {
    h = await harness('x');
    await post([{ channelId: h.channelId, text: 'Menu is live https://cafe.example/menu' }]);
    expect((await balance()).xCreditsUsed).toBe(14);
    await post([{ channelId: h.channelId, text: 'Good morning, Pune!' }]);
    expect((await balance()).xCreditsUsed).toBe(15);
    await post([{ channelId: h.channelId, text: 'Part one', thread: ['Part two https://cafe.example'] }]);
    expect((await balance()).xCreditsUsed).toBe(30);
    const events = await h.t.db.select().from(usageEvents).where(and(eq(usageEvents.orgId, h.orgId), eq(usageEvents.kind, 'x_credit')));
    expect(events.map((e) => e.quantity)).toEqual([14, 1, 15]);
  });

  it('running out of X credits fails only the X version; LinkedIn still publishes', async () => {
    h = await harness('x');
    await ensureBalance(h.t.db, h.orgId, h.clock.now);
    await h.t.db.update(creditBalances).set({ xCreditsUsed: 80, aiCreditsUsed: 750 }).where(eq(creditBalances.orgId, h.orgId)); // Pro IN: 80 X, 750 AI
    const linkedin = await addChannel('linkedin');
    const rows = await post([
      { channelId: h.channelId, text: 'New store https://cafe.example' },
      { channelId: linkedin, text: 'New store https://cafe.example' },
    ]);
    const x = rows.find((r) => r.channelId === h.channelId)!;
    const li = rows.find((r) => r.channelId === linkedin)!;
    expect(x.status).toBe('failed');
    expect(x.lastErrorCode).toBe('X_CREDITS_EXHAUSTED');
    expect(x.lastErrorMessage).toMatch(/needs 14 X credits .* you have 0 left/);
    expect(li.status).toBe('published'); // AI credits are also exhausted: publishing never depends on them
    expect((await balance()).xCreditsUsed).toBe(80);
    const alerts = await h.t.db.select().from(notifications).where(eq(notifications.orgId, h.orgId));
    expect(alerts.some((a) => (a.payload as { code?: string }).code === 'X_CREDITS_EXHAUSTED')).toBe(true);
  });

  it("an org's own X developer key uses no credits", async () => {
    h = await harness('x');
    await h.t.db.update(channels).set({ meta: { ownKey: true } }).where(eq(channels.id, h.channelId));
    await ensureBalance(h.t.db, h.orgId, h.clock.now);
    await h.t.db.update(creditBalances).set({ xCreditsUsed: 80 }).where(eq(creditBalances.orgId, h.orgId));
    const [r] = await post([{ channelId: h.channelId, text: 'Own key https://cafe.example' }]);
    expect(r!.status).toBe('published');
    expect((await balance()).xCreditsUsed).toBe(80);
  });
});

describe('Free plan: 30 scheduled posts a month', () => {
  it('blocks the 31st scheduled post, never counts a reschedule twice, and keeps drafts', async () => {
    h = await harness('linkedin');
    await h.t.db.update(organizations).set({ plan: 'free' }).where(eq(organizations.id, h.orgId));
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push(await h.newPost(`Post ${i}`, new Date(h.clock.now.getTime() + 86_400_000)));
    // Moving an already counted post does not use another slot.
    await schedulePost(h.t.db, ids[0]!, new Date(h.clock.now.getTime() + 2 * 86_400_000), h.userId, h.clock.now);
    const draft = await createPost(h.t.db, { orgId: h.orgId, workspaceId: h.workspaceId, authorId: h.userId, baseText: 'one more', targets: [{ channelId: h.channelId, text: 'one more' }] });
    await expect(schedulePost(h.t.db, draft, h.clock.now, h.userId, h.clock.now)).rejects.toBeInstanceOf(QuotaError);
    const s = await usageSummary(h.t.db, h.orgId, h.clock.now);
    expect(s.posts).toEqual({ used: 30, limit: 30, state: 'exhausted' });
    expect(s.x.state).toBe('exhausted'); // Free has no X credits
    // A new month opens a fresh allowance.
    const nextMonth = new Date('2027-02-01T00:00:00Z');
    await schedulePost(h.t.db, draft, nextMonth, h.userId, nextMonth);
  });

  it('paid plans have no scheduled-post limit', async () => {
    h = await harness('linkedin');
    for (let i = 0; i < 35; i++) await h.newPost(`Post ${i}`, new Date(h.clock.now.getTime() + 86_400_000));
    expect((await usageSummary(h.t.db, h.orgId, h.clock.now)).posts.limit).toBeNull();
  });
});
