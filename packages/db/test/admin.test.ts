import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { costVsRevenue, endViewAs, extendTrial, isFlagOn, overridePlan, revenueMetrics, searchOrgs, setFlag, startViewAs, validViewAs } from '../src/admin';
import { withUser } from '../src/client';
import { invoices, memberships, organizations, platformAdmins, subscriptions, usageEvents } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
let admin: string, inOrg: string, usOrg: string;
const NOW = new Date('2027-02-01T00:00:00Z');

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin@sendiz.test');
  const owner = await t.createUser('owner@chai.test');
  await t.db.insert(platformAdmins).values({ userId: admin });
  const [a] = await t.db.insert(organizations).values({ name: 'Chai Agency', slug: 'chai', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'agency' }).returning();
  const [b] = await t.db.insert(organizations).values({ name: 'Acme', slug: 'acme', country: 'US', currency: 'USD', billingProvider: 'paddle', plan: 'pro' }).returning();
  inOrg = a!.id;
  usOrg = b!.id;
  await t.db.insert(memberships).values({ orgId: inOrg, userId: owner, orgRole: 'owner' });
  await t.db.insert(subscriptions).values([
    { orgId: inOrg, provider: 'razorpay', providerSubscriptionId: 'sub_1', plan: 'agency', interval: 'month', status: 'active', extraWorkspacePacks: 1 },
    { orgId: usOrg, provider: 'paddle', providerSubscriptionId: 'sub_2', plan: 'pro', interval: 'year', status: 'active' },
  ]);
  // Acme: $19 revenue, $9 of AI/X/WhatsApp cost → 47% → flagged. Chai: ₹2,499 revenue, tiny cost.
  await t.db.insert(invoices).values([
    { orgId: usOrg, provider: 'paddle', number: 'PADDLE/1', currency: 'USD', taxableMinor: 1_900, totalMinor: 1_900, issuedAt: new Date('2027-01-20T00:00:00Z') },
    { orgId: inOrg, provider: 'razorpay', number: 'SDZ/2026-27/000001', currency: 'INR', taxableMinor: 249_900, totalMinor: 249_900, issuedAt: new Date('2027-01-20T00:00:00Z') },
  ]);
  await t.db.insert(usageEvents).values([
    { orgId: usOrg, kind: 'ai_credit', quantity: 1, costMicrosUsd: 9_000_000, createdAt: new Date('2027-01-25T00:00:00Z') },
    { orgId: inOrg, kind: 'ai_credit', quantity: 1, costMicrosUsd: 500_000, createdAt: new Date('2027-01-25T00:00:00Z') },
  ]);
});
afterAll(async () => t?.close());

describe('admin panel (Phase 5 step 8)', () => {
  it('MRR/ARR per currency (yearly spread over 12 months, workspace packs included)', async () => {
    const m = await revenueMetrics(t.db, NOW);
    expect(m.mrr.INR).toBe(249_900 + 69_900);
    expect(m.mrr.USD).toBe(Math.round((1_900 * 10) / 12));
    expect(m.arr.INR).toBe(m.mrr.INR * 12);
    expect(m.activeSubscriptions).toBe(2);
  });

  it('flags orgs whose cost is above 30% of revenue', async () => {
    const rows = await costVsRevenue(t.db, NOW, { INR_PER_USD: '84' } as NodeJS.ProcessEnv);
    const acme = rows.find((r) => r.orgId === usOrg)!;
    const chai = rows.find((r) => r.orgId === inOrg)!;
    expect(acme.flagged).toBe(true);
    expect(acme.ratio).toBeCloseTo(9 / 19, 3);
    expect(chai.flagged).toBe(false);
    expect(chai.revenueUsd).toBeCloseTo(2499 / 84, 2);
  });

  it('search by name or owner email; plan override; trial extension', async () => {
    expect((await searchOrgs(t.db, 'chai')).map((o) => o.id)).toEqual([inOrg]);
    expect((await searchOrgs(t.db, 'owner@chai.test')).map((o) => o.id)).toEqual([inOrg]);
    await overridePlan(t.db, usOrg, 'agency');
    const next = await extendTrial(t.db, usOrg, 7, NOW);
    expect(next.toISOString()).toBe('2027-02-08T00:00:00.000Z');
    await expect(extendTrial(t.db, usOrg, 365, NOW)).rejects.toThrow(/1 to 60/);
  });

  it('feature flags: global default, org override wins', async () => {
    expect(await isFlagOn(t.db, 'platform.instagram', inOrg)).toBe(false);
    await setFlag(t.db, 'platform.instagram', true, null, admin);
    expect(await isFlagOn(t.db, 'platform.instagram', inOrg)).toBe(true);
    await setFlag(t.db, 'platform.instagram', false, inOrg, admin);
    expect(await isFlagOn(t.db, 'platform.instagram', inOrg)).toBe(false);
    expect(await isFlagOn(t.db, 'platform.instagram', usOrg)).toBe(true);
  });

  it('view-as needs a reason, is bound to the admin, expires in 30 minutes', async () => {
    await expect(startViewAs(t.db, admin, inOrg, 'hi', NOW)).rejects.toThrow(/reason/);
    const s = await startViewAs(t.db, admin, inOrg, 'Ticket #42: missing post', NOW);
    expect(await validViewAs(t.db, admin, s.token, new Date(NOW.getTime() + 29 * 60_000))).not.toBeNull();
    expect(await validViewAs(t.db, admin, s.token, new Date(NOW.getTime() + 31 * 60_000))).toBeNull();
    expect(await validViewAs(t.db, '00000000-0000-4000-8000-000000000001', s.token, NOW)).toBeNull();
    await endViewAs(t.db, s.id);
    expect(await validViewAs(t.db, admin, s.token, NOW)).toBeNull();
  });

  it('admin tables are invisible to normal users (RLS)', async () => {
    await expect(withUser(t.db, admin, (tx) => tx.select().from(platformAdmins))).rejects.toThrow();
  });
});
