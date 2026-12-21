import { createHmac, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPost } from '../src/posts';
import {
  cancelOrgDeletion,
  exportOrgData,
  exportUserData,
  handleMetaDeletion,
  metaDeletionStatus,
  parseMetaSignedRequest,
  recordConsent,
  currentConsents,
  requestAccountDeletion,
  requestOrgDeletion,
  runPrivacyPurge,
} from '../src/privacy';
import { putSecret } from '../src/secrets';
import { aiCache, auditLogs, channels, consentEvents, invoices, mediaAssets, memberships, organizations, profiles, reports, subscriptions, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
/** Drizzle wraps driver errors; the database's own message is on `cause`. */
const dbError = (q: PromiseLike<unknown>) =>
  Promise.resolve(q).then(
    () => 'no error',
    (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ''}`,
  );
const DAY = 86_400_000;
const now = new Date('2027-03-01T10:00:00Z');

async function makeOrg(owner: string, slug: string) {
  const [org] = await t.db.insert(organizations).values({ name: slug, slug, country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'pro' }).returning();
  await t.db.insert(memberships).values({ orgId: org!.id, userId: owner, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId: org!.id, name: `${slug} ws`, slug: `${slug}-ws` }).returning();
  return { orgId: org!.id, wsId: ws!.id };
}

beforeAll(async () => {
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  t = await createTestDb();
});
afterAll(async () => t?.close());

describe('consent log (DPDP)', () => {
  it('records grants and withdrawals, keeps the latest per purpose, and is append-only', async () => {
    const u = await t.createUser();
    await recordConsent(t.db, { subjectType: 'user', subjectId: u, purpose: 'product_emails', granted: true, source: 'signup' });
    await recordConsent(t.db, { subjectType: 'user', subjectId: u, purpose: 'product_emails', granted: false, source: 'settings' });
    const { latest, history } = await currentConsents(t.db, 'user', u);
    expect(history).toHaveLength(2);
    expect(latest.get('product_emails')!.granted).toBe(false);
    await expect(dbError(t.db.delete(consentEvents).where(eq(consentEvents.subjectId, u)))).resolves.toMatch(/append-only/);
    await expect(dbError(t.db.update(consentEvents).set({ granted: true }).where(eq(consentEvents.subjectId, u)))).resolves.toMatch(/anonymised/);
  });
});

describe('data export', () => {
  it('includes the org content but never tokens, token hashes or storage keys', async () => {
    const owner = await t.createUser('export-owner@example.test');
    const { orgId, wsId } = await makeOrg(owner, 'export-org');
    const secretId = await putSecret(t.db, { accessToken: 'super-secret-token' });
    const [ch] = await t.db.insert(channels).values({ orgId, workspaceId: wsId, platform: 'linkedin', externalId: 'li-1', displayName: 'LI', tokenSecretId: secretId }).returning();
    await createPost(t.db, { orgId, workspaceId: wsId, authorId: owner, baseText: 'Export me', targets: [{ channelId: ch!.id, text: 'Export me' }] });
    await t.db.insert(mediaAssets).values({ orgId, workspaceId: wsId, r2Key: 'media/secret-key.png', mime: 'image/png', bytes: 10 });
    const data = await exportOrgData(t.db, orgId);
    const json = JSON.stringify(data);
    expect(data.posts).toHaveLength(1);
    expect(data.members[0]!.email).toBe('export-owner@example.test');
    expect(json).not.toContain(secretId);
    expect(json).not.toContain('super-secret-token');
    expect(json).not.toContain('media/secret-key.png');
    const me = await exportUserData(t.db, owner);
    expect(me.profile.email).toBe('export-owner@example.test');
    expect(me.organizations.map((o) => o.orgId)).toContain(orgId);
  });
});

describe('30-day organization deletion', () => {
  it('needs the paid plan cancelled, can be cancelled, then purges files, tokens and rows but keeps invoices', async () => {
    const owner = await t.createUser();
    const { orgId, wsId } = await makeOrg(owner, 'delete-org');
    await t.db.insert(subscriptions).values({ orgId, provider: 'razorpay', providerSubscriptionId: 'sub_del', plan: 'pro', interval: 'month', status: 'active' });
    await expect(requestOrgDeletion(t.db, { orgId, userId: owner, now })).rejects.toThrow(/Cancel the paid plan/);
    await t.db.update(subscriptions).set({ cancelAtPeriodEnd: true }).where(eq(subscriptions.providerSubscriptionId, 'sub_del'));

    const secretId = await putSecret(t.db, { accessToken: 'tok' });
    await t.db.insert(channels).values({ orgId, workspaceId: wsId, platform: 'x', externalId: 'x-1', displayName: 'X', tokenSecretId: secretId });
    await t.db.insert(mediaAssets).values({ orgId, workspaceId: wsId, r2Key: 'media/del.png', mime: 'image/png', bytes: 10 });
    await t.db.insert(reports).values({ orgId, workspaceId: wsId, periodStart: '2027-01-01', periodEnd: '2027-01-31', pdfPath: 'reports/del.pdf' });
    await t.db.insert(aiCache).values({ key: 'ai-del', orgId, workspaceId: wsId, task: 'caption', result: {} });
    const [inv] = await t.db.insert(invoices).values({ orgId, provider: 'razorpay', number: 'SDZ/2026-27/0099', currency: 'INR', taxableMinor: 99_900, totalMinor: 99_900 }).returning();

    const { dueAt } = await requestOrgDeletion(t.db, { orgId, userId: owner, now });
    expect(dueAt.getTime() - now.getTime()).toBe(30 * DAY);
    await cancelOrgDeletion(t.db, { orgId, userId: owner });
    await requestOrgDeletion(t.db, { orgId, userId: owner, now });

    const deleted: string[] = [];
    const deps = { deleteObject: async (k: string) => void deleted.push(k) };
    expect((await runPrivacyPurge(t.db, new Date(now.getTime() + 29 * DAY), deps)).orgs).toBe(0);
    expect((await runPrivacyPurge(t.db, new Date(now.getTime() + 30 * DAY), deps)).orgs).toBe(1);

    expect(deleted.sort()).toEqual(['media/del.png', 'reports/del.pdf']);
    expect((await t.pg.query('select 1 from vault.secrets where id = $1', [secretId])).rows).toHaveLength(0);
    expect(await t.db.select().from(organizations).where(eq(organizations.id, orgId))).toHaveLength(0);
    expect(await t.db.select().from(aiCache).where(eq(aiCache.key, 'ai-del'))).toHaveLength(0);
    // Every table that references the org is empty for it, except the retained tax records.
    const fkTables = await t.pg.query<{ table_name: string }>(
      `select distinct tc.table_name from information_schema.table_constraints tc
       join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name
       where tc.constraint_type = 'FOREIGN KEY' and ccu.table_name = 'organizations'`,
    );
    for (const { table_name } of fkTables.rows) {
      const left = await t.pg.query(`select 1 from public.${table_name} where org_id = $1`, [orgId]);
      expect(left.rows, table_name).toHaveLength(0);
    }
    const [kept] = await t.db.select().from(invoices).where(eq(invoices.id, inv!.id));
    expect(kept!.orgId).toBeNull();
    expect(kept!.number).toBe('SDZ/2026-27/0099');
    expect((await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'privacy.org_purged'))).length).toBeGreaterThan(0);
  });

  it('tenants cannot delete an organization directly (it must go through the purge)', async () => {
    const owner = await t.createUser();
    const { orgId } = await makeOrg(owner, 'direct-del');
    const r = await t.pg
      .transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: owner, role: 'authenticated' })]);
        await tx.query('set local role authenticated');
        await tx.query('delete from public.organizations where id = $1', [orgId]);
      })
      .then(() => 'deleted', (e: Error) => e.message);
    expect(r).toMatch(/permission denied/);
  });
});

describe('account deletion', () => {
  it('is blocked while the person is the only owner of a shared org, and otherwise erases them after 30 days', async () => {
    const owner = await t.createUser('leaver@example.test');
    const teammate = await t.createUser();
    const shared = await makeOrg(owner, 'shared-org');
    await t.db.insert(memberships).values({ orgId: shared.orgId, userId: teammate, orgRole: 'member' });
    await expect(requestAccountDeletion(t.db, { userId: owner, now })).rejects.toThrow(/owner/);
    await t.db.update(memberships).set({ orgRole: 'owner' }).where(eq(memberships.userId, teammate));

    const solo = await makeOrg(owner, 'solo-org');
    await recordConsent(t.db, { subjectType: 'user', subjectId: owner, purpose: 'terms', granted: true, source: 'signup' });
    const r = await requestAccountDeletion(t.db, { userId: owner, now });
    expect(r.deletedWithAccount.map((o) => o.orgId)).toEqual([solo.orgId]);

    await runPrivacyPurge(t.db, new Date(now.getTime() + 31 * DAY), { deleteObject: async () => {} });
    expect(await t.db.select().from(profiles).where(eq(profiles.userId, owner))).toHaveLength(0);
    expect((await t.pg.query('select 1 from auth.users where id = $1', [owner])).rows).toHaveLength(0);
    expect(await t.db.select().from(organizations).where(eq(organizations.id, solo.orgId))).toHaveLength(0);
    expect(await t.db.select().from(organizations).where(eq(organizations.id, shared.orgId))).toHaveLength(1);
    const consent = await t.db.select().from(consentEvents).where(sql`${consentEvents.subjectHash} is not null and ${consentEvents.subjectId} is null`);
    expect(consent.length).toBeGreaterThan(0);
  });
});

describe('Meta data-deletion callback', () => {
  const secret = 'meta-app-secret';
  const sign = (payload: object, key = secret) => {
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${createHmac('sha256', key).update(p).digest('base64url')}.${p}`;
  };

  it('verifies the signed_request and rejects tampering', () => {
    expect(parseMetaSignedRequest(sign({ algorithm: 'HMAC-SHA256', user_id: '1234567890' }), secret)).toEqual({ userId: '1234567890' });
    expect(parseMetaSignedRequest(sign({ algorithm: 'HMAC-SHA256', user_id: '1' }, 'wrong'), secret)).toBeNull();
    expect(parseMetaSignedRequest('garbage', secret)).toBeNull();
  });

  it('deletes the channels that person connected, with their tokens, and reports status by code', async () => {
    const owner = await t.createUser();
    const { orgId, wsId } = await makeOrg(owner, 'meta-org');
    const s1 = await putSecret(t.db, { accessToken: 'page' });
    await t.db.insert(channels).values([
      { orgId, workspaceId: wsId, platform: 'facebook', externalId: 'page-1', displayName: 'Page', tokenSecretId: s1, meta: { pageId: 'page-1', metaUserId: '555' } },
      { orgId, workspaceId: wsId, platform: 'facebook', externalId: 'page-2', displayName: 'Other', meta: { pageId: 'page-2', metaUserId: '777' } },
    ]);
    const r = await handleMetaDeletion(t.db, { app: 'meta', metaUserId: '555', now });
    expect(r.channelsRemoved).toBe(1);
    const left = await t.db.select({ ext: channels.externalId }).from(channels).where(eq(channels.orgId, orgId));
    expect(left.map((c) => c.ext)).toEqual(['page-2']);
    expect((await t.pg.query('select 1 from vault.secrets where id = $1', [s1])).rows).toHaveLength(0);
    expect((await metaDeletionStatus(t.db, r.confirmationCode))!.status).toBe('completed');
    expect(await metaDeletionStatus(t.db, 'unknown-code-123')).toBeNull();
  });
});
