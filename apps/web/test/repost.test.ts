import { randomUUID } from 'node:crypto';
import { channels, memberships, organizations, posts, postTargets, workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { createTestDb, type TestDb } from '@sendiz/db/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

let t: TestDb;
let userId: string;
const id = { org: '', ws: '', live: '', gone: '', post: '' };
vi.mock('../src/lib/db', () => ({ db: () => t.db }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock('../src/lib/auth', () => ({ getSessionUser: async () => ({ id: userId, email: 'u@example.test', fullName: 'U' }), getMfaState: vi.fn() }));

beforeAll(async () => {
  t = await createTestDb();
  userId = await t.createUser('u@example.test');
  id.org = (await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'pro' }).returning())[0]!.id;
  await t.db.insert(memberships).values({ orgId: id.org, userId, orgRole: 'owner' });
  id.ws = (await t.db.insert(workspaces).values({ orgId: id.org, name: 'Cafe', slug: 'cafe' }).returning())[0]!.id;
  const chans = await t.db.insert(channels).values([
    { orgId: id.org, workspaceId: id.ws, platform: 'bluesky', externalId: '1', displayName: 'Live' },
    { orgId: id.org, workspaceId: id.ws, platform: 'discord', externalId: '2', displayName: 'Gone', status: 'broken' },
  ]).returning();
  [id.live, id.gone] = [chans[0]!.id, chans[1]!.id];
  id.post = (await t.db.insert(posts).values({ orgId: id.org, workspaceId: id.ws, authorId: userId, baseText: 'Chai is back', status: 'published', evergreenEveryDays: 30 }).returning())[0]!.id;
  await t.db.insert(postTargets).values([id.live, id.gone].map((channelId) => ({ postId: id.post, orgId: id.org, channelId, text: 'Chai is back!', status: 'published' as const, idempotencyKey: randomUUID() })));
});
afterAll(() => t.close());

it('copies a published post into a new draft for the channels still connected', async () => {
  const { repostAction } = await import('../src/server/posts');
  const r = await repostAction({ workspaceId: id.ws, postId: id.post });
  if (!r.ok) throw new Error(r.error);
  const [copy] = await t.db.select().from(posts).where(eq(posts.id, r.data.postId));
  expect(copy).toMatchObject({ baseText: 'Chai is back', status: 'draft', evergreenEveryDays: null, scheduledAt: null });
  const targets = await t.db.select().from(postTargets).where(eq(postTargets.postId, copy!.id));
  expect(targets.map((x) => [x.channelId, x.text, x.status])).toEqual([[id.live, 'Chai is back!', 'draft']]);
  // A draft is not a published post.
  expect(await repostAction({ workspaceId: id.ws, postId: copy!.id })).toMatchObject({ ok: false });
});

it('saves a draft with no channel selected', async () => {
  const { savePostAction } = await import('../src/server/posts');
  expect(await savePostAction({ workspaceId: id.ws, postId: null, baseText: 'Idea', targets: [] })).toMatchObject({ ok: true });
});
