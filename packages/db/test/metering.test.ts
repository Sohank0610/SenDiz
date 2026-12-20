import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiCacheGet, aiCacheSet } from '../src/ai-cache';
import { withUser } from '../src/client';
import { assertAiAllowance, chargeAi, ensureBalance, QuotaError, recordAiCostOnly, usageSummary } from '../src/metering';
import { aiCache, brandVoices, creditBalances, festivalEvents, memberships, organizations, posts, usageEvents, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

async function fails(p: Promise<unknown>, re: RegExp) {
  const err = await p.then(() => null, (e: unknown) => e as { message?: string; cause?: { message?: string } });
  expect(err, 'expected the operation to fail').toBeTruthy();
  expect(`${err!.message ?? ''} | ${err!.cause?.message ?? ''}`).toMatch(re);
}

let t: TestDb;
let owner: string, orgId: string, wsId: string, postId: string;
const NOW = new Date('2027-03-10T09:00:00Z');

beforeAll(async () => {
  t = await createTestDb();
  owner = await t.createUser('owner@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'starter' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId: owner, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId, name: 'Cafe', slug: 'cafe' }).returning();
  wsId = ws!.id;
  const [p] = await t.db.insert(posts).values({ orgId, workspaceId: wsId, authorId: owner, baseText: 'hi' }).returning();
  postId = p!.id;
});
afterAll(async () => t?.close());

describe('AI credit metering (Phase 3)', () => {
  it('included credits follow the plan and market; the server plan is the only source', async () => {
    const s = await usageSummary(t.db, orgId, NOW);
    expect(s.plan).toBe('starter');
    expect(s.ai).toMatchObject({ used: 0, total: 250, state: 'ok' }); // Starter IN
    expect(s.x.total).toBe(30);
  });

  it('deducts only on success and records tokens and cost per call', async () => {
    await chargeAi(t.db, { orgId, workspaceId: wsId, credits: 10, costMicros: 8_400, task: 'repurpose', model: 'claude-sonnet-5-5', inputTokens: 2_100, outputTokens: 420 }, NOW);
    await recordAiCostOnly(t.db, { orgId, workspaceId: wsId, costMicros: 300, task: 'captions', model: 'claude-haiku-5-5', inputTokens: 900, outputTokens: 100 });
    expect((await usageSummary(t.db, orgId, NOW)).ai.used).toBe(10); // the failed call cost nothing
    const ev = await t.db.select().from(usageEvents).where(eq(usageEvents.orgId, orgId));
    expect(ev.map((e) => [e.task, e.quantity, e.costMicrosUsd, e.inputTokens, e.outputTokens])).toEqual([
      ['repurpose', 10, 8_400, 2_100, 420],
      ['captions', 0, 300, 900, 100],
    ]);
  });

  it('warns at 80% and blocks AI at 100% with a quota error', async () => {
    await t.db.update(creditBalances).set({ aiCreditsUsed: 205 }).where(eq(creditBalances.orgId, orgId));
    expect((await usageSummary(t.db, orgId, NOW)).ai.state).toBe('warn');
    await assertAiAllowance(t.db, orgId, 10, NOW);
    await t.db.update(creditBalances).set({ aiCreditsUsed: 245 }).where(eq(creditBalances.orgId, orgId));
    await expect(assertAiAllowance(t.db, orgId, 10, NOW)).rejects.toMatchObject({ kind: 'ai' });
    await assertAiAllowance(t.db, orgId, 1, NOW); // a 1-credit caption still fits
    await t.db.update(creditBalances).set({ aiCreditsUsed: 250 }).where(eq(creditBalances.orgId, orgId));
    expect((await usageSummary(t.db, orgId, NOW)).ai.state).toBe('exhausted');
  });

  it('purchased credits extend the allowance', async () => {
    await t.db.update(creditBalances).set({ aiCreditsPurchased: 1000 }).where(eq(creditBalances.orgId, orgId));
    await assertAiAllowance(t.db, orgId, 10, NOW);
  });

  it('stops AI for the day once the daily spend ceiling is reached', async () => {
    // Allowance 1,250 credits -> ceiling 3 x (1,250 x $0.002 / 30) = $0.25 = 250,000 micros.
    await t.db.insert(usageEvents).values({ orgId, workspaceId: wsId, kind: 'ai_credit', quantity: 0, costMicrosUsd: 250_000, createdAt: NOW });
    const err = await assertAiAllowance(t.db, orgId, 1, NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect((err as QuotaError).kind).toBe('spend');
    await assertAiAllowance(t.db, orgId, 1, new Date('2027-03-11T00:00:01Z')); // next UTC day
  });

  it('caches results for 24 hours per workspace', async () => {
    await aiCacheSet(t.db, { key: 'k1', orgId, workspaceId: wsId, task: 'captions', result: { variants: [] } }, NOW);
    expect(await aiCacheGet(t.db, 'k1', wsId, new Date(NOW.getTime() + 23 * 3_600_000))).toEqual({ variants: [] });
    expect(await aiCacheGet(t.db, 'k1', wsId, new Date(NOW.getTime() + 25 * 3_600_000))).toBeNull();
    expect(await aiCacheGet(t.db, 'k1', crypto.randomUUID(), NOW)).toBeNull();
  });
});

describe('Phase 3 tables are server-only for writes (RLS and column grants)', () => {
  it('signed-in users cannot read the AI cache or change balances, usage, quota counters or brand voice', async () => {
    await ensureBalance(t.db, orgId, NOW);
    await withUser(t.db, owner, async (tx) => {
      expect(await tx.select().from(aiCache)).toEqual([]);
    }).catch((e: unknown) => expect(String((e as { cause?: unknown }).cause ?? e)).toMatch(/permission denied/));
    await fails(withUser(t.db, owner, (tx) => tx.update(creditBalances).set({ aiCreditsUsed: 0 }).where(eq(creditBalances.orgId, orgId))), /permission denied|row-level security/);
    await fails(withUser(t.db, owner, (tx) => tx.insert(usageEvents).values({ orgId, kind: 'ai_credit', quantity: -1000 })), /permission denied|row-level security/);
    await fails(withUser(t.db, owner, (tx) => tx.execute(sql`update public.posts set quota_period = null where id = ${postId}`)), /permission denied/);
    await fails(withUser(t.db, owner, (tx) => tx.execute(sql`update public.organizations set plan = 'agency' where id = ${orgId}`)), /permission denied|row-level security/);
    await fails(withUser(t.db, owner, (tx) => tx.insert(brandVoices).values({ orgId, workspaceId: wsId, version: 99 })), /permission denied/);
  });

  it('members can read their own org balance; the 2027 festival calendar is seeded and readable', async () => {
    const rows = await withUser(t.db, owner, (tx) => tx.select().from(creditBalances));
    expect(rows.every((r) => r.orgId === orgId)).toBe(true);
    const fest = await withUser(t.db, owner, (tx) => tx.select().from(festivalEvents));
    expect(fest.length).toBe(30);
    expect(fest.find((f) => f.name === 'Diwali')?.date).toBe('2027-10-29');
  });
});
