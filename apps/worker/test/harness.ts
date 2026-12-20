import { randomBytes } from 'node:crypto';
import { MemoryStore, MockAdapter, type PlatformId } from '@sendiz/adapters';
import { createPost, putSecret, schedulePost, type Mail } from '@sendiz/db';
import { channels, memberships, organizations, workspaces } from '@sendiz/db/schema';
import { createTestDb, type TestDb } from '@sendiz/db/testing';
import type { WorkerDeps } from '../src/deps';

export interface Harness {
  t: TestDb;
  deps: WorkerDeps;
  clock: { now: Date; advance(ms: number): void };
  adapter: MockAdapter;
  mails: Mail[];
  enqueued: { platform: PlatformId; targetId: string; startAfter: Date }[];
  orgId: string;
  workspaceId: string;
  channelId: string;
  userId: string;
  newPost(text: string, at: Date, extra?: { mediaIds?: string[] }): Promise<string>;
}

export async function harness(platform: PlatformId = 'x'): Promise<Harness> {
  process.env.TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
  const t = await createTestDb();
  const userId = await t.createUser('owner@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'Agency', slug: `a-${randomBytes(3).toString('hex')}`, country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'pro' }).returning();
  await t.db.insert(memberships).values({ orgId: org!.id, userId, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId: org!.id, name: 'Cafe', slug: 'cafe' }).returning();
  const secretId = await putSecret(t.db, { accessToken: 'a', refreshToken: 'r' });
  const [ch] = await t.db
    .insert(channels)
    .values({ orgId: org!.id, workspaceId: ws!.id, platform, externalId: 'ext1', displayName: 'Cafe on X', tokenSecretId: secretId, tokenExpiresAt: new Date(Date.now() + 30 * 86_400_000) })
    .returning();
  const clock = { now: new Date('2027-01-15T04:30:00Z'), advance(ms: number) { this.now = new Date(this.now.getTime() + ms); } };
  const adapter = new MockAdapter(platform, true);
  const mails: Mail[] = [];
  const enqueued: Harness['enqueued'] = [];
  const deps: WorkerDeps = {
    db: t.db,
    adapters: () => adapter,
    store: new MemoryStore(),
    mailer: async (m) => void mails.push(m),
    now: () => clock.now,
    appUrl: 'https://sendiz.app',
    appCredentials: async () => ({ clientId: 'c', clientSecret: 's' }),
    fetchFor: () => fetch,
    enqueue: async (p, id, at) => void enqueued.push({ platform: p, targetId: id, startAfter: at }),
    enqueueScan: async () => undefined,
    enabledPlatforms: ['x', 'linkedin', 'bluesky', 'mastodon', 'telegram', 'discord'],
    clam: null,
    log: () => undefined,
  };
  return {
    t, deps, clock, adapter, mails, enqueued,
    orgId: org!.id, workspaceId: ws!.id, channelId: ch!.id, userId,
    async newPost(text, at, extra) {
      const id = await createPost(t.db, { orgId: org!.id, workspaceId: ws!.id, authorId: userId, baseText: text, targets: [{ channelId: ch!.id, text, mediaIds: extra?.mediaIds }] });
      await schedulePost(t.db, id, at, userId, clock.now);
      return id;
    },
  };
}
