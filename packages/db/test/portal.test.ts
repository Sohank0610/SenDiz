import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPost, schedulePost } from '../src/posts';
import {
  createPortalAccess,
  openPortal,
  portalApprovals,
  portalCalendar,
  readPortalSession,
  revokePortalAccess,
  setCustomDomain,
  signPortalSession,
  validatePortalSession,
  verifyCustomDomain,
  workspaceByDomain,
} from '../src/portal';
import { channels, memberships, organizations, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
let owner: string, orgId: string, wsA: string, wsB: string;
const SECRET = 'portal-test-secret-0123456789abcdef';
const now = new Date();
const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000);

async function postIn(ws: string, text: string) {
  const [ch] = await t.db.insert(channels).values({ orgId, workspaceId: ws, platform: 'linkedin', externalId: `li-${text}`, displayName: text }).returning();
  const id = await createPost(t.db, { orgId, workspaceId: ws, authorId: owner, baseText: text, targets: [{ channelId: ch!.id, text }] });
  await schedulePost(t.db, id, inDays(2), owner);
  return id;
}

beforeAll(async () => {
  t = await createTestDb();
  owner = await t.createUser('owner@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'Agency', slug: 'agency', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'agency' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId: owner, orgRole: 'owner' });
  const [a] = await t.db.insert(workspaces).values({ orgId, name: 'Brand A', slug: 'brand-a' }).returning();
  const [b] = await t.db.insert(workspaces).values({ orgId, name: 'Brand B', slug: 'brand-b' }).returning();
  wsA = a!.id;
  wsB = b!.id;
  await postIn(wsA, 'A-secret-launch');
  await postIn(wsB, 'B-secret-launch');
});
afterAll(async () => t?.close());

describe('client portal (Phase 5 step 4)', () => {
  it('a portal client of workspace A sees nothing from workspace B', async () => {
    const { token } = await createPortalAccess(t.db, { orgId, workspaceId: wsA, label: 'Client A', createdBy: owner });
    const access = await openPortal(t.db, 'brand-a', token, null);
    const cookie = signPortalSession({ accessId: access.id, workspaceId: access.workspaceId, exp: Date.now() + 3_600_000 }, SECRET);
    const s = readPortalSession(cookie, SECRET)!;
    const v = (await validatePortalSession(t.db, s))!;
    expect(v.workspace.id).toBe(wsA);
    const cal = await portalCalendar(t.db, v.workspace.id, inDays(-1), inDays(30));
    expect(cal.map((c) => c.base)).toEqual(['A-secret-launch']);
    expect(JSON.stringify(await portalApprovals(t.db, v.workspace.id))).not.toContain('B-secret');
    // The token for A does not open B's portal, and a tampered cookie is rejected.
    await expect(openPortal(t.db, 'brand-b', token, null)).rejects.toMatchObject({ reason: 'invalid' });
    const forged = signPortalSession({ ...s, workspaceId: wsB }, 'wrong-secret');
    expect(readPortalSession(forged, SECRET)).toBeNull();
    // Even a correctly signed session can't pair A's access with B's workspace.
    expect(await validatePortalSession(t.db, { ...s, workspaceId: wsB })).toBeNull();
  });

  it('password, expiry and revocation', async () => {
    const p = await createPortalAccess(t.db, { orgId, workspaceId: wsA, label: 'Pw', password: 'chai-123', createdBy: owner });
    await expect(openPortal(t.db, 'brand-a', p.token, null)).rejects.toMatchObject({ reason: 'password_required' });
    await expect(openPortal(t.db, 'brand-a', p.token, 'nope')).rejects.toMatchObject({ reason: 'password_wrong' });
    const ok = await openPortal(t.db, 'brand-a', p.token, 'chai-123');
    await expect(openPortal(t.db, 'brand-a', p.token, 'chai-123', inDays(91))).rejects.toMatchObject({ reason: 'expired' });
    await revokePortalAccess(t.db, wsA, ok.id);
    expect(await validatePortalSession(t.db, { accessId: ok.id, workspaceId: wsA, exp: Date.now() + 1000 })).toBeNull();
    expect(readPortalSession(signPortalSession({ accessId: ok.id, workspaceId: wsA, exp: Date.now() - 1 }, SECRET), SECRET)).toBeNull();
  });

  it('custom domains: Agency only, CNAME verified before use', async () => {
    expect(await setCustomDomain(t.db, orgId, wsA, 'https://Clients.MyAgency.com/')).toBe('clients.myagency.com');
    expect(await workspaceByDomain(t.db, 'clients.myagency.com')).toBeNull(); // not verified yet
    expect(await verifyCustomDomain(t.db, wsA, 'portal.sendiz.vercel.app', async () => ['elsewhere.example.'])).toBe(false);
    expect(await verifyCustomDomain(t.db, wsA, 'portal.sendiz.vercel.app', async () => ['portal.sendiz.vercel.app.'])).toBe(true);
    expect((await workspaceByDomain(t.db, 'clients.myagency.com'))?.slug).toBe('brand-a');
    await expect(setCustomDomain(t.db, orgId, wsB, 'clients.myagency.com')).rejects.toThrow(/already used/);
    await t.db.update(organizations).set({ plan: 'pro' }).where(eq(organizations.id, orgId));
    await expect(setCustomDomain(t.db, orgId, wsB, 'b.example.com')).rejects.toThrow(/Agency/);
  });
});
