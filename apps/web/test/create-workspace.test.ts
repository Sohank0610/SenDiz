import { memberships, organizations } from '@sendiz/db/schema';
import { createTestDb, type TestDb } from '@sendiz/db/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

let t: TestDb;
let userId: string;
let orgId: string;
vi.mock('../src/lib/db', () => ({ db: () => t.db }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock('../src/lib/auth', () => ({
  getSessionUser: async () => ({ id: userId, email: 'u@example.test', fullName: 'U' }),
  getMfaState: async () => ({ currentLevel: 'aal2', nextLevel: 'aal2', verifiedFactors: [] }),
}));

beforeAll(async () => {
  t = await createTestDb();
  userId = await t.createUser('u@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'agency' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId, orgRole: 'owner' });
});
afterAll(() => t.close());

// Runs as the signed-in user, under row-level security (onboarding step 3).
it('an owner creates the first workspace, sees it, and a repeated name gets its own slug', async () => {
  const { createWorkspaceAction } = await import('../src/server/workspace');
  const { listMyWorkspaces } = await import('../src/lib/tenancy');
  const input = { orgId, name: 'Pune Coffee House', timezone: 'Asia/Kolkata', primaryLanguage: 'en' };
  const first = await createWorkspaceAction(input);
  expect(first).toMatchObject({ ok: true, data: { slug: 'pune-coffee-house' } });
  expect(await createWorkspaceAction(input)).toMatchObject({ ok: true, data: { slug: 'pune-coffee-house-2' } });
  const mine = await listMyWorkspaces(userId, orgId);
  expect(mine).toHaveLength(2);
  expect(mine[0]!.id).toBe(first.ok && first.data.id);
});
