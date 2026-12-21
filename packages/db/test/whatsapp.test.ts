import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApprovalRequest } from '../src/approvals';
import { createPost, schedulePost } from '../src/posts';
import { approvalRequests, channels, comments, creditBalances, memberships, organizations, posts, postTargets, reviewers, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';
import {
  handleInbound,
  metaWhatsApp,
  parseWebhook,
  previewText,
  sendWhatsAppApproval,
  signWebhook,
  templateParam,
  verifyWebhookChallenge,
  verifyWebhookSignature,
  type WaTemplateSend,
  type WhatsAppClient,
} from '../src/whatsapp';

let t: TestDb;
let owner: string, orgId: string, wsId: string, channelId: string, reviewerId: string;
const PHONE = '+919811122233';
const NOW = new Date();

class FakeWa implements WhatsAppClient {
  templates: WaTemplateSend[] = [];
  texts: { to: string; body: string }[] = [];
  n = 0;
  async sendTemplate(m: WaTemplateSend) { this.templates.push(m); return `wamid.out.${++this.n}`; }
  async sendText(to: string, body: string) { this.texts.push({ to, body }); return `wamid.txt.${++this.n}`; }
}
const wa = new FakeWa();
const deps = { wa, imageUrl: async () => 'https://media.example.test/a.jpg', appUrl: 'https://sendiz.vercel.app' };
let inId = 0;
const button = (payload: string, from = PHONE) => ({ kind: 'button' as const, id: `wamid.in.${++inId}`, from, at: new Date(), payload });
const text = (body: string, from = PHONE) => ({ kind: 'text' as const, id: `wamid.in.${++inId}`, from, at: new Date(), body });

async function sendNew(text = 'Diwali offer: 20% off all chai this week') {
  const id = await createPost(t.db, { orgId, workspaceId: wsId, authorId: owner, baseText: text, targets: [{ channelId, text }] });
  await schedulePost(t.db, id, new Date(Date.now() + 48 * 3_600_000), owner);
  const r = await createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId, channel: 'whatsapp', sentBy: owner });
  await sendWhatsAppApproval(t.db, r.requestId, r.token, deps);
  return { postId: id, ...r };
}

beforeAll(async () => {
  t = await createTestDb();
  owner = await t.createUser('owner@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'Agency', slug: 'agency', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'pro' }).returning();
  orgId = org!.id;
  await t.db.insert(memberships).values({ orgId, userId: owner, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId, name: 'Chai Co', slug: 'chai', requireApproval: true }).returning();
  wsId = ws!.id;
  const [ch] = await t.db.insert(channels).values({ orgId, workspaceId: wsId, platform: 'linkedin', externalId: 'li-1', displayName: 'Chai Co' }).returning();
  channelId = ch!.id;
  const [rv] = await t.db.insert(reviewers).values({ orgId, workspaceId: wsId, name: 'Priya', whatsappE164: PHONE, whatsappConsentAt: NOW }).returning();
  reviewerId = rv!.id;
});
afterAll(async () => t?.close());

describe('WhatsApp approvals (Phase 5)', () => {
  it('sends the utility template: workspace, 300-char preview, first image, link, Approve / Request changes', async () => {
    const long = 'A'.repeat(500);
    const { token } = await sendNew(long);
    const m = wa.templates.at(-1)!;
    expect(m.to).toBe(PHONE);
    expect(m.headerImageUrl).toBeNull(); // this post has no media
    expect(m.template).toBe('sendiz_approval_request'); // text-only template when there is no image
    expect(m.bodyParams[0]).toBe('Chai Co');
    expect(m.bodyParams[1]).toHaveLength(300);
    expect(m.bodyParams[2]).toBe(`https://sendiz.vercel.app/approve/${token}`);
    expect(m.quickReplyPayloads).toEqual([`sdz:a:${token}`, `sdz:c:${token}`]);
    const [bal] = await t.db.select().from(creditBalances).where(eq(creditBalances.orgId, orgId));
    expect(bal!.waMessagesUsed).toBe(1); // metered
  });

  it('Approve tap → approved and scheduled in under 10 seconds; a replayed webhook is ignored', async () => {
    const { postId, token } = await sendNew();
    const started = performance.now();
    const msg = button(`sdz:a:${token}`);
    const r = await handleInbound(t.db, msg, wa);
    const ms = performance.now() - started;
    expect(r.action).toBe('approved');
    expect(ms).toBeLessThan(10_000);
    const [p] = await t.db.select().from(posts).where(eq(posts.id, postId));
    expect(p!.status).toBe('scheduled');
    const ts = await t.db.select().from(postTargets).where(eq(postTargets.postId, postId));
    expect(ts.every((x) => x.status === 'scheduled')).toBe(true);
    expect(wa.texts.at(-1)!.body).toMatch(/Approved/);
    expect((await handleInbound(t.db, msg, wa)).action).toBe('duplicate');
  });

  it('a button from a different phone number cannot approve', async () => {
    const { token, requestId } = await sendNew();
    expect((await handleInbound(t.db, button(`sdz:a:${token}`, '+15550001111'), wa)).action).toBe('ignored');
    const [req] = await t.db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId));
    expect(req!.status).toBe('pending');
  });

  it('Request changes tap, then a reply → changes_requested with the reply as the comment', async () => {
    const { postId, token } = await sendNew();
    expect((await handleInbound(t.db, button(`sdz:c:${token}`), wa)).action).toBe('asked_for_changes');
    expect((await handleInbound(t.db, text('Please use the orange logo'), wa)).action).toBe('changes_requested');
    const [p] = await t.db.select().from(posts).where(eq(posts.id, postId));
    expect(p!.status).toBe('changes_requested');
    const cs = await t.db.select().from(comments).where(eq(comments.postId, postId));
    expect(cs.map((c) => [c.body, c.source])).toEqual([['Please use the orange logo', 'whatsapp']]);
  });

  it('a plain reply within 24 hours becomes a comment', async () => {
    const { postId } = await sendNew();
    expect((await handleInbound(t.db, text('Looks great, can we post at 6?'), wa)).action).toBe('comment');
    const cs = await t.db.select().from(comments).where(eq(comments.postId, postId));
    expect(cs.at(-1)!.body).toBe('Looks great, can we post at 6?');
  });

  it('STOP opts out immediately and blocks further sends; START opts back in', async () => {
    const started = Date.now();
    expect((await handleInbound(t.db, text('STOP'), wa)).action).toBe('opted_out');
    expect(Date.now() - started).toBeLessThan(60_000);
    const [rv] = await t.db.select().from(reviewers).where(eq(reviewers.id, reviewerId));
    expect(rv!.whatsappOptOutAt).not.toBeNull();
    const id = await createPost(t.db, { orgId, workspaceId: wsId, authorId: owner, baseText: 'x', targets: [{ channelId, text: 'x' }] });
    await expect(createApprovalRequest(t.db, { orgId, workspaceId: wsId, postIds: [id], reviewerId, channel: 'whatsapp', sentBy: owner })).rejects.toThrow(/STOP/);
    expect((await handleInbound(t.db, text('start'), wa)).action).toBe('opted_in');
    const [rv2] = await t.db.select().from(reviewers).where(eq(reviewers.id, reviewerId));
    expect(rv2!.whatsappOptOutAt).toBeNull();
  });

  it('runs out of WhatsApp messages with a quota error (other channels unaffected)', async () => {
    await t.db.update(creditBalances).set({ waMessagesUsed: 100_000 }).where(eq(creditBalances.orgId, orgId));
    await expect(sendNew()).rejects.toMatchObject({ kind: 'wa' });
    await t.db.update(creditBalances).set({ waMessagesUsed: 0 }).where(eq(creditBalances.orgId, orgId));
  });

  it('webhook: challenge, HMAC signature, and payload parsing', () => {
    const q = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt-123', 'hub.challenge': '999' });
    expect(verifyWebhookChallenge(q, 'vt-123')).toBe('999');
    expect(verifyWebhookChallenge(q, 'other')).toBeNull();
    const raw = JSON.stringify({
      entry: [{ changes: [{ field: 'messages', value: {
        messages: [
          { id: 'w1', from: '919811122233', timestamp: '1800000000', type: 'button', button: { payload: 'sdz:a:abc', text: 'Approve' } },
          { id: 'w2', from: '919811122233', timestamp: '1800000001', type: 'text', text: { body: 'hi' } },
        ],
        statuses: [{ id: 'wamid.out.1', status: 'read' }],
      } }] }],
    });
    expect(verifyWebhookSignature(raw, signWebhook(raw, 'app-secret'), 'app-secret')).toBe(true);
    expect(verifyWebhookSignature(raw, signWebhook(`${raw} `, 'app-secret'), 'app-secret')).toBe(false);
    expect(verifyWebhookSignature(raw, null, 'app-secret')).toBe(false);
    const p = parseWebhook(JSON.parse(raw));
    expect(p.messages.map((m) => [m.kind, m.from])).toEqual([['button', '+919811122233'], ['text', '+919811122233']]);
    expect(p.statuses).toEqual([{ id: 'wamid.out.1', status: 'read' }]);
  });

  it('Meta client builds the documented request; template params are flattened', async () => {
    let sent: { url: string; body: Record<string, unknown> } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.X' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = metaWhatsApp({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '123' }, fake)!;
    expect(await c.sendTemplate({ to: '+91 98111 22233', template: 'sendiz_approval_request', language: 'en', headerImageUrl: 'https://x/y.jpg', bodyParams: ['A', 'line1\nline2', 'L'], quickReplyPayloads: ['p1', 'p2'] })).toBe('wamid.X');
    expect(sent!.url).toBe('https://graph.facebook.com/v21.0/123/messages');
    expect(sent!.body).toMatchObject({ messaging_product: 'whatsapp', to: '919811122233', type: 'template' });
    expect(JSON.stringify(sent!.body)).toContain('line1 line2');
    expect(templateParam('a\t\tb      c')).toBe('a b   c');
    expect(previewText('x'.repeat(400))).toHaveLength(300);
    expect(metaWhatsApp({})).toBeNull();
  });
});
