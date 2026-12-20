import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bestTimes, recordMetrics, targetsDueForMetrics, workspaceDashboard } from '../src/analytics';
import { generateMonthlyReport, previousMonth, zonedMidnight } from '../src/reports';
import { channels, memberships, organizations, posts, postTargets, reports, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
let owner: string, orgId: string, wsId: string, chId: string;
const NOW = new Date('2026-12-01T06:00:00Z'); // 1 Dec, 11:30 IST

/** A published target at `at` with one metrics snapshot. */
async function published(at: Date, eng: number, impressions = 1000) {
  const [p] = await t.db.insert(posts).values({ orgId, workspaceId: wsId, authorId: owner, baseText: `post ${eng}`, status: 'published', scheduledAt: at }).returning();
  const [tg] = await t.db.insert(postTargets).values({ postId: p!.id, orgId, channelId: chId, text: `post ${eng}`, status: 'published', scheduledAt: at, publishedAt: at, idempotencyKey: `k-${p!.id}` }).returning();
  await recordMetrics(t.db, { id: tg!.id, orgId }, { impressions, likes: eng, comments: 0, shares: 0 }, new Date(at.getTime() + 3_600_000));
  return tg!.id;
}

beforeAll(async () => {
  t = await createTestDb();
  owner = await t.createUser('owner@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'Pixel Agency', slug: 'pixel', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'agency' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId: owner, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId, name: 'Chai Co', slug: 'chai', timezone: 'Asia/Kolkata', primaryLanguage: 'ta' }).returning();
  wsId = ws!.id;
  const [ch] = await t.db.insert(channels).values({ orgId, workspaceId: wsId, platform: 'linkedin', externalId: 'li', displayName: 'Chai Co' }).returning();
  chId = ch!.id;
});
afterAll(async () => t?.close());

describe('analytics (Phase 5 step 5)', () => {
  it('best time to post needs at least 20 posts, then ranks local weekday + hour', async () => {
    // 19 posts: not enough yet.
    for (let i = 0; i < 19; i++) await published(new Date(Date.UTC(2026, 10, 2 + i, 4, 30)), 10); // 10:00 IST
    expect(await bestTimes(t.db, wsId, 'Asia/Kolkata')).toBeNull();
    // Tuesdays 19:00 IST (13:30 UTC) do much better.
    await published(new Date('2026-11-03T13:30:00Z'), 200);
    await published(new Date('2026-11-10T13:30:00Z'), 180);
    const best = (await bestTimes(t.db, wsId, 'Asia/Kolkata'))!;
    expect(best[0]).toMatchObject({ weekday: 2, hour: 19, posts: 2, avgEngagements: 190 });
  });

  it('dashboard uses the latest snapshot per post and groups by platform', async () => {
    const id = await published(new Date('2026-11-20T05:00:00Z'), 5, 100);
    await recordMetrics(t.db, { id, orgId }, { impressions: 400, likes: 50 }, new Date('2026-11-21T05:00:00Z')); // newer snapshot wins
    const d = await workspaceDashboard(t.db, wsId, new Date('2026-11-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));
    expect(d.published).toBe(22);
    expect(d.byPlatform[0]!.platform).toBe('linkedin');
    expect(d.topPosts[0]!.engagements).toBe(200);
    expect(d.engagements).toBe(19 * 10 + 200 + 180 + 50);
  });

  it('metrics are pulled every 6 hours for 30 days', async () => {
    const now = new Date('2026-11-25T12:00:00Z');
    const due = await targetsDueForMetrics(t.db, now);
    // Everything was checked at publish + 1 h, long before `now`, and is within 30 days → due.
    expect(due.length).toBeGreaterThan(0);
    for (const d of due) await recordMetrics(t.db, { id: d.id, orgId: d.orgId }, null, now);
    expect(await targetsDueForMetrics(t.db, new Date(now.getTime() + 5 * 3_600_000))).toHaveLength(0);
    expect((await targetsDueForMetrics(t.db, new Date(now.getTime() + 6 * 3_600_000))).length).toBeGreaterThan(0);
    // Older than 30 days → no longer pulled.
    expect(await targetsDueForMetrics(t.db, new Date('2027-01-15T00:00:00Z'))).toHaveLength(0);
  });

  it('monthly report on the 1st: once per month, white-label for Agency, Tamil labels', async () => {
    const stored: { key: string; bytes: Uint8Array }[] = [];
    const deps = { put: async (key: string, bytes: Uint8Array) => void stored.push({ key, bytes }) };
    expect(await generateMonthlyReport(t.db, wsId, NOW, deps)).toBe('created');
    expect(await generateMonthlyReport(t.db, wsId, NOW, deps)).toBe('exists');
    const [r] = await t.db.select().from(reports).where(eq(reports.workspaceId, wsId));
    expect(r).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-30', whiteLabel: true, language: 'ta' });
    expect(stored[0]!.key).toBe(`reports/${orgId}/${wsId}/2026-11-01.pdf`);
    expect(Buffer.from(stored[0]!.bytes).toString('latin1')).not.toMatch(/sendiz/i);
  });
});

describe('time zones and DST (Phase 5 exit check)', () => {
  it('local midnight is correct on both sides of a DST change', () => {
    // US clocks spring forward on 2027-03-14 at 02:00 (EST -5 → EDT -4).
    expect(zonedMidnight('2027-03-14', 'America/New_York').toISOString()).toBe('2027-03-14T05:00:00.000Z');
    expect(zonedMidnight('2027-03-15', 'America/New_York').toISOString()).toBe('2027-03-15T04:00:00.000Z');
    // London falls back on 2026-10-25 (BST +1 → GMT +0).
    expect(zonedMidnight('2026-10-25', 'Europe/London').toISOString()).toBe('2026-10-24T23:00:00.000Z');
    expect(zonedMidnight('2026-10-26', 'Europe/London').toISOString()).toBe('2026-10-26T00:00:00.000Z');
    // India has no DST.
    expect(zonedMidnight('2026-11-01', 'Asia/Kolkata').toISOString()).toBe('2026-10-31T18:30:00.000Z');
  });

  it('previous month boundaries follow the workspace zone', () => {
    const m = previousMonth(new Date('2027-04-01T03:00:00Z'), 'America/New_York'); // 31 Mar 23:00 local → March is current
    expect(m.startDate).toBe('2027-02-01');
    const m2 = previousMonth(new Date('2027-04-01T05:00:00Z'), 'America/New_York'); // 1 Apr 01:00 local
    expect([m2.startDate, m2.endDate]).toEqual(['2027-03-01', '2027-03-31']);
    expect(m2.from.toISOString()).toBe('2027-03-01T05:00:00.000Z'); // EST
    expect(m2.to.toISOString()).toBe('2027-04-01T04:00:00.000Z'); // EDT
  });
});
