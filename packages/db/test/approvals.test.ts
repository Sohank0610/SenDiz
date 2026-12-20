import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ApprovalLinkError,
  createApprovalRequest,
  decideApproval,
  runApprovalTimers,
  viewApproval,
} from '../src/approvals';
import { withUser } from '../src/client';
import { diffWords } from '../src/diff';
import { createPost, needsApproval, schedulePost, updatePost } from '../src/posts';
import { approvalRequests, channels, comments, memberships, organizations, posts, postTargets, reviewers, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
let owner: string, orgId: string, wsId: string, channelId: string, reviewerId: string;
const NOW = new Date('2027-03-10T09:00:00Z');
const later = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

async function newPost(text = 'Monsoon menu launches Friday') {
  return createPost(t.db, { orgId, workspaceId: wsId, authorId: owner, baseText: text, targets: [{ channelId, text }] });
}
const targetsOf = (postId: string) => t.db.select().from(postTargets).where(eq(postTargets.postId, postId));
const postOf = async (postId: string) => (await t.db.select().from(posts).where(eq(posts.id, postId)))[0]!;

beforeAll(async () => {
  t = await createTestDb();
  owner = await t.createUser('owner@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'Agency', slug: 'agency', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'agency' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId: owner, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId, name: 'Chai Co', slug: 'chai', requireApproval: true, autoApproveHours: 12 }).returning();
  wsId = ws!.id;
  const [ch] = await t.db.insert(channels).values({ orgId, workspaceId: wsId, platform: 'linkedin', externalId: 'li-1', displayName: 'Chai Co' }).returning();
  channelId = ch!.id;
  const [rv] = await t.db.insert(reviewers).values({ orgId, workspaceId: wsId, name: 'Priya', email: 'priya@client.test', whatsappE164: '+919800000001', whatsappConsentAt: NOW }).returning();
  reviewerId = rv!.id;
});
afterAll(async () => t?.close());

describe('approval flow (Phase 5)', () => {
  it('a post that requires approval cannot be scheduled until approved', async () => {
    const id = await newPost();
    expect(await needsApproval(t.db, id)).toBe(true);
    expect(await schedulePost(t.db, id, later(48), owner, NOW)).toBe('pending_approval');
    expect((await targetsOf(id)).every((x) => x.status === 'draft')).toBe(true); // worker can't see it
    expect((await postOf(id)).scheduledAt?.toISOString()).toBe(later(48).toISOString()); // time kept
  });

  it('approve via link: moves to approved and schedules at the chosen time; the link is single use', async () => {
    const id = await newPost();
    await schedulePost(t.db, id, later(48), owner, NOW);
    const { token } = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId, channel: 'link', sentBy: owner, now: NOW });
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/); // 128 bits, base64url
    const [stored] = await t.db.select().from(approvalRequests).where(eq(approvalRequests.reviewerId, reviewerId));
    expect(stored!.tokenHash).not.toContain(token); // only the hash is stored
    expect((await postOf(id)).status).toBe('client_review');

    const view = await viewApproval(t.db, token, later(1));
    expect(view.items).toHaveLength(1);
    const r = await decideApproval(t.db, { token, decisions: [{ postId: id, decision: 'approved' }], via: 'link', now: later(1) });
    expect(r.results).toEqual([{ postId: id, outcome: 'scheduled' }]);
    const p = await postOf(id);
    expect(p.status).toBe('scheduled');
    expect(p.approvedVersion).toBe(p.version);
    expect((await targetsOf(id)).every((x) => x.status === 'scheduled' && x.scheduledAt?.toISOString() === later(48).toISOString())).toBe(true);

    await expect(decideApproval(t.db, { token, decisions: [{ postId: id, decision: 'approved' }], via: 'link', now: later(2) })).rejects.toMatchObject({ reason: 'used' });
  });

  it('rejects expired links and wrong or missing passwords, and locks after 10 failures', async () => {
    const id = await newPost();
    const a = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId: null, channel: 'link', sentBy: owner, now: NOW });
    await expect(viewApproval(t.db, a.token, new Date(NOW.getTime() + 14 * 86_400_000 + 1))).rejects.toMatchObject({ reason: 'expired' });

    const id2 = await newPost();
    const b = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id2], reviewerId: null, channel: 'link', password: 'chai-2027', sentBy: owner, now: NOW });
    const d = [{ postId: id2, decision: 'approved' as const }];
    await expect(decideApproval(t.db, { token: b.token, decisions: d, via: 'link', now: later(1) })).rejects.toMatchObject({ reason: 'password_required' });
    await expect(decideApproval(t.db, { token: b.token, decisions: d, password: 'nope', via: 'link', now: later(1) })).rejects.toMatchObject({ reason: 'password_wrong' });
    const ok = await decideApproval(t.db, { token: b.token, decisions: d, password: 'chai-2027', via: 'link', now: later(1) });
    expect(ok.results[0]!.outcome).toBe('approved'); // no chosen time yet: approved, not scheduled

    const id3 = await newPost();
    const c = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id3], reviewerId: null, channel: 'link', password: 'secret-1', sentBy: owner, now: NOW });
    for (let i = 0; i < 10; i++) await decideApproval(t.db, { token: c.token, decisions: [{ postId: id3, decision: 'approved' }], password: `x${i}`, via: 'link', now: later(1) }).catch(() => null);
    await expect(decideApproval(t.db, { token: c.token, decisions: [{ postId: id3, decision: 'approved' }], password: 'secret-1', via: 'link', now: later(1) })).rejects.toMatchObject({ reason: 'locked' });
    await expect(viewApproval(t.db, 'not-a-real-token-at-all', NOW)).rejects.toBeInstanceOf(ApprovalLinkError);
  });

  it('request changes needs a comment, records it, and sets changes_requested', async () => {
    const id = await newPost();
    const { token } = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId, channel: 'link', sentBy: owner, now: NOW });
    await expect(decideApproval(t.db, { token, decisions: [{ postId: id, decision: 'changes_requested' }], via: 'link', now: later(1) })).rejects.toThrow(/Say what should change/);
    await decideApproval(t.db, { token, decisions: [{ postId: id, decision: 'changes_requested', comment: 'Use the new logo' }], via: 'link', now: later(1) });
    expect((await postOf(id)).status).toBe('changes_requested');
    const cs = await t.db.select().from(comments).where(eq(comments.postId, id));
    expect(cs.map((c) => [c.body, c.source, c.authorReviewerId])).toEqual([['Use the new logo', 'link', reviewerId]]);
  });

  it('bulk approve: one link for several posts', async () => {
    const ids = [await newPost('One'), await newPost('Two'), await newPost('Three')];
    const { token } = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: ids, reviewerId, channel: 'link', sentBy: owner, now: NOW });
    expect((await viewApproval(t.db, token, NOW)).items).toHaveLength(3);
    const r = await decideApproval(t.db, { token, decisions: ids.map((postId) => ({ postId, decision: 'approved' as const })), via: 'link', now: later(1) });
    expect(r.results.map((x) => x.outcome)).toEqual(['approved', 'approved', 'approved']);
  });

  it('editing after sending makes the link stale; editing after approval voids the approval and unschedules', async () => {
    const id = await newPost();
    const { token } = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId, channel: 'link', sentBy: owner, now: NOW });
    await updatePost(t.db, id, { workspaceId: wsId, baseText: 'Changed text', targets: [{ channelId, text: 'Changed text' }] });
    await expect(decideApproval(t.db, { token, decisions: [{ postId: id, decision: 'approved' }], via: 'link', now: later(1) })).rejects.toThrow(/already been answered/);

    const id2 = await newPost();
    await schedulePost(t.db, id2, later(48), owner, NOW);
    const b = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id2], reviewerId, channel: 'link', sentBy: owner, now: NOW });
    await decideApproval(t.db, { token: b.token, decisions: [{ postId: id2, decision: 'approved' }], via: 'link', now: later(1) });
    // A drag on the calendar keeps the approval (content unchanged)...
    expect(await schedulePost(t.db, id2, later(50), owner, later(2))).toBe('scheduled');
    expect(await needsApproval(t.db, id2)).toBe(false);
    // ...but a content edit voids it and pulls the post out of the queue.
    await updatePost(t.db, id2, { workspaceId: wsId, baseText: 'New caption', targets: [{ channelId, text: 'New caption' }] });
    expect(await needsApproval(t.db, id2)).toBe(true);
    expect((await targetsOf(id2)).every((x) => x.status === 'draft')).toBe(true);
  });

  it('auto-approve fires after the workspace window; one reminder after 24 h; expiry marks links', async () => {
    const id = await newPost();
    await schedulePost(t.db, id, later(72), owner, NOW);
    await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId, channel: 'email', sentBy: owner, now: NOW });
    expect((await postOf(id)).approvalDueAt?.toISOString()).toBe(later(12).toISOString());

    const reminded: string[] = [];
    const deps = { remind: async (r: { id: string }) => void reminded.push(r.id) };
    expect((await runApprovalTimers(t.db, later(11), deps)).autoApproved).toBe(0);
    const r = await runApprovalTimers(t.db, later(12), deps);
    expect(r.autoApproved).toBeGreaterThanOrEqual(1); // includes posts left waiting by earlier tests
    const p = await postOf(id);
    expect(p.status).toBe('scheduled');
    expect(p.approvedVersion).toBe(p.version);

    const r2 = await runApprovalTimers(t.db, later(25), deps);
    expect(r2.reminded).toBeGreaterThan(0);
    const again = await runApprovalTimers(t.db, later(26), deps);
    expect(again.reminded).toBe(0); // never twice
    expect(new Set(reminded).size).toBe(reminded.length);
    const r3 = await runApprovalTimers(t.db, new Date(NOW.getTime() + 15 * 86_400_000), deps);
    expect(r3.expired).toBeGreaterThan(0);
  });

  it('WhatsApp sends require consent and respect STOP', async () => {
    const id = await newPost();
    const [noConsent] = await t.db.insert(reviewers).values({ orgId, workspaceId: wsId, name: 'Ravi', whatsappE164: '+919800000002' }).returning();
    await expect(createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId: noConsent!.id, channel: 'whatsapp', sentBy: owner, now: NOW })).rejects.toThrow(/consent/);
    await t.db.update(reviewers).set({ whatsappConsentAt: NOW, whatsappOptOutAt: NOW }).where(eq(reviewers.id, noConsent!.id));
    await expect(createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId: noConsent!.id, channel: 'whatsapp', sentBy: owner, now: NOW })).rejects.toThrow(/STOP/);
  });

  it('browsers cannot create approval requests or edit reviewer consent (RLS)', async () => {
    const id = await newPost();
    const forged = withUser(t.db, owner, (tx) => tx.insert(approvalRequests).values({ postId: id, orgId, workspaceId: wsId, channel: 'link', tokenHash: 'x', expiresAt: later(9999) }));
    await expect(forged).rejects.toThrow();
    const optIn = withUser(t.db, owner, (tx) => tx.update(reviewers).set({ whatsappOptOutAt: null }).where(eq(reviewers.id, reviewerId)));
    await expect(optIn).rejects.toThrow();
  });

  it('word diff shows what changed', () => {
    expect(diffWords('Chai at 5 pm today', 'Chai at 6 pm today!')).toEqual([
      { kind: 'same', text: 'Chai at ' },
      { kind: 'removed', text: '5' },
      { kind: 'added', text: '6' },
      { kind: 'same', text: ' pm ' },
      { kind: 'removed', text: 'today' },
      { kind: 'added', text: 'today!' },
    ]);
  });
});
