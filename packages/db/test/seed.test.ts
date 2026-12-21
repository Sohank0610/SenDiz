import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSeedAllowed, DEMO_ORG_SLUG, seedDemo, type SeedResult } from '../src/seed';
import {
  approvalItems,
  approvalRequests,
  channels,
  comments,
  memberships,
  organizations,
  posts,
  postStatusEnum,
  postTargets,
  postVersions,
  reviewers,
  workspaces,
} from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
let first: SeedResult;
const env = { NODE_ENV: 'test' };
const NOW = new Date('2026-12-21T06:00:00Z');

beforeAll(async () => {
  t = await createTestDb();
  first = await seedDemo(t.db, { env, now: NOW });
});
afterAll(async () => t?.close());

async function counts() {
  const orgs = await t.db.select().from(organizations).where(eq(organizations.slug, DEMO_ORG_SLUG));
  const orgId = orgs[0]!.id;
  const ws = await t.db.select().from(workspaces).where(eq(workspaces.orgId, orgId));
  const ps = await t.db.select().from(posts).where(eq(posts.orgId, orgId));
  const rv = await t.db.select().from(reviewers).where(eq(reviewers.orgId, orgId));
  const users = await t.pg.query<{ n: number }>("select count(*)::int as n from auth.users where email like 'demo-%@example.com'");
  return { orgs: orgs.length, orgId, ws, ps, rv, users: users.rows[0]!.n };
}

describe('demo seed', () => {
  it('creates one agency org with an owner and a member, and three workspaces', async () => {
    const c = await counts();
    expect(c.orgs).toBe(1);
    const [org] = await t.db.select().from(organizations).where(eq(organizations.id, c.orgId));
    expect(org).toMatchObject({ plan: 'agency', country: 'IN', currency: 'INR', billingProvider: 'razorpay' });
    const ms = await t.db.select().from(memberships).where(eq(memberships.orgId, c.orgId));
    expect(ms.map((m) => m.orgRole).sort()).toEqual(['member', 'owner']);
    expect(c.ws).toHaveLength(3);
    expect(c.ws.find((w) => w.id === first.workspaceIds.saas)!.timezone).toBe('Europe/London');
    expect(c.ws.find((w) => w.id === first.workspaceIds.cafe)!.timezone).toBe('Asia/Kolkata');
  });

  it('creates 30 posts covering every post status, each with a version and targets', async () => {
    const c = await counts();
    expect(c.ps).toHaveLength(30);
    expect(new Set(c.ps.map((p) => p.status))).toEqual(new Set(postStatusEnum.enumValues));
    const versions = await t.db.select().from(postVersions).where(eq(postVersions.orgId, c.orgId));
    expect(new Set(versions.map((v) => v.postId)).size).toBe(30);
    const targets = await t.db.select().from(postTargets).where(eq(postTargets.orgId, c.orgId));
    expect(new Set(targets.map((x) => x.postId)).size).toBe(30);
    expect(new Set(targets.map((x) => x.status))).toEqual(new Set(['draft', 'scheduled', 'publishing', 'published', 'failed']));
    const chans = await t.db.select().from(channels).where(eq(channels.orgId, c.orgId));
    expect(chans.every((ch) => ch.tokenSecretId === null && (ch.meta as { demo?: boolean }).demo === true)).toBe(true);
  });

  it('writes Devanagari in the café workspace, Hinglish for skincare and ties posts to 2027 festivals', async () => {
    const c = await counts();
    const cafe = c.ps.filter((p) => p.workspaceId === first.workspaceIds.cafe);
    expect(cafe.length).toBeGreaterThan(0);
    expect(cafe.every((p) => /[\u0900-\u097F]/.test(p.baseText))).toBe(true);
    const skin = c.ps.filter((p) => p.workspaceId === first.workspaceIds.skincare);
    expect(skin.some((p) => /\b(hai|karo|nahi)\b/.test(p.baseText))).toBe(true);
    expect(skin.some((p) => /[\u0900-\u097F]/.test(p.baseText))).toBe(false);
    const diwali = cafe.find((p) => p.tags.includes('festival:diwali'))!;
    expect(diwali.scheduledAt!.toISOString()).toBe('2027-10-29T03:30:00.000Z');
    expect(c.ps.filter((p) => p.tags.some((tag) => tag.startsWith('festival:'))).length).toBeGreaterThanOrEqual(5);
  });

  it('adds 2 reviewers, a waiting approval request with items, and comments', async () => {
    const c = await counts();
    expect(c.rv).toHaveLength(2);
    const wa = c.rv.find((r) => r.whatsappE164);
    expect(wa?.whatsappConsentAt).toBeTruthy();
    const pending = await t.db.select().from(approvalRequests).where(and(eq(approvalRequests.orgId, c.orgId), eq(approvalRequests.status, 'pending')));
    expect(pending.length).toBeGreaterThanOrEqual(1);
    const items = await t.db.select().from(approvalItems).where(eq(approvalItems.requestId, pending[0]!.id));
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(items.every((i) => i.decision === 'pending')).toBe(true);
    const cs = await t.db.select().from(comments).where(eq(comments.orgId, c.orgId));
    expect(cs.length).toBeGreaterThanOrEqual(2);
  });

  it('is idempotent: a second run replaces the demo org without duplicating anything', async () => {
    const second = await seedDemo(t.db, { env, now: NOW });
    const c = await counts();
    expect(c.orgs).toBe(1);
    expect(c.orgId).toBe(second.orgId);
    expect(c.ws).toHaveLength(3);
    expect(c.ps).toHaveLength(30);
    expect(c.rv).toHaveLength(2);
    expect(c.users).toBe(2);
    expect(second.ownerId).toBe(first.ownerId);
    const total = await t.pg.query<{ n: number }>('select count(*)::int as n from public.posts');
    expect(total.rows[0]!.n).toBe(30);
  });

  it('refuses to run in production unless explicitly allowed', async () => {
    expect(() => assertSeedAllowed({ NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertSeedAllowed({ NODE_ENV: 'production', SEED_ALLOW_PRODUCTION: '1' })).not.toThrow();
    await expect(seedDemo(t.db, { env: { NODE_ENV: 'production' } })).rejects.toThrow(/production/);
  });
});
