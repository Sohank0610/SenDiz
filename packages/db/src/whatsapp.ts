/**
 * WhatsApp Business Cloud API, direct with Meta (spec Phase 5 step 2).
 *
 * Outbound: approval requests use an approved *utility* template with a preview (first 300
 * characters + first image) and two quick-reply buttons whose payloads carry the approval token:
 *   sdz:a:<token>  → Approve          sdz:c:<token>  → Request changes
 * Inbound (webhook): button taps decide the approval at once (target < 10 s end to end); a text
 * reply within 24 hours of our message becomes a comment (and the change request, after a
 * "Request changes" tap); STOP opts the number out immediately, START opts back in.
 *
 * Docs: developers.facebook.com/docs/whatsapp/cloud-api (messages, webhooks, templates).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { addComment, decideApproval, hashApprovalToken } from './approvals';
import type { DB } from './client';
import { DomainError } from './errors';
import { chargeWa } from './metering';
import { recordConsent } from './privacy';
import { approvalItems, approvalRequests, posts, postTargets, reviewers, userContacts, waMessages, workspaces } from './schema';

export const WA_PREVIEW_CHARS = 300;
export const WA_REPLY_WINDOW_MS = 24 * 3_600_000;
const STOP_WORDS = /^\s*(stop|stop all|unsubscribe|cancel|end|quit|रोकें|बंद)\s*[.!]*\s*$/i;
const START_WORDS = /^\s*(start|unstop|subscribe)\s*[.!]*\s*$/i;

// ------------------------------------------------------------------ client

export interface WaTemplateSend {
  to: string; // E.164
  template: string;
  language: string;
  headerImageUrl?: string | null;
  bodyParams: string[];
  quickReplyPayloads: string[];
}

export interface WhatsAppClient {
  sendTemplate(m: WaTemplateSend): Promise<string>;
  /** Free-form text: only inside the 24-hour customer-service window. */
  sendText(to: string, body: string): Promise<string>;
}

export class WhatsAppError extends Error {
  constructor(message: string, public readonly code?: number) {
    super(message);
  }
}

/** Template parameters may not contain newlines, tabs or 4+ consecutive spaces (Meta rule). */
export function templateParam(s: string, max = 1024): string {
  const flat = s.replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat || '-';
}

export function previewText(s: string): string {
  const flat = templateParam(s, 10_000);
  return flat.length > WA_PREVIEW_CHARS ? `${flat.slice(0, WA_PREVIEW_CHARS - 1)}…` : flat;
}

const digits = (e164: string) => e164.replace(/[^\d]/g, '');

export function metaWhatsApp(env = process.env, fetchImpl: typeof fetch = fetch): WhatsAppClient | null {
  const token = env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) return null;
  const version = env.WHATSAPP_GRAPH_VERSION ?? 'v21.0';
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(phoneId)}/messages`;
  async function post(body: unknown): Promise<string> {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string; code?: number } };
    if (!res.ok || !json.messages?.[0]?.id) throw new WhatsAppError(json.error?.message ?? `WhatsApp API error ${res.status}`, json.error?.code);
    return json.messages[0].id;
  }
  return {
    sendTemplate: (m) =>
      post({
        messaging_product: 'whatsapp',
        to: digits(m.to),
        type: 'template',
        template: {
          name: m.template,
          language: { code: m.language },
          components: [
            ...(m.headerImageUrl ? [{ type: 'header', parameters: [{ type: 'image', image: { link: m.headerImageUrl } }] }] : []),
            { type: 'body', parameters: m.bodyParams.map((text) => ({ type: 'text', text: templateParam(text) })) },
            ...m.quickReplyPayloads.map((payload, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] })),
          ],
        },
      }),
    sendText: (to, body) => post({ messaging_product: 'whatsapp', to: digits(to), type: 'text', text: { preview_url: false, body: body.slice(0, 4096) } }),
  };
}

// ------------------------------------------------------------------ webhook

/** GET verification handshake: returns the challenge to echo, or null to refuse (403). */
export function verifyWebhookChallenge(params: URLSearchParams, verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN): string | null {
  if (!verifyToken) return null;
  const mode = params.get('hub.mode');
  const token = params.get('hub.verify_token') ?? '';
  const challenge = params.get('hub.challenge');
  if (mode !== 'subscribe' || !challenge) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}

/** POST signature: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body). */
export function verifyWebhookSignature(raw: string, header: string | null, appSecret = process.env.WHATSAPP_APP_SECRET): boolean {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(raw).digest('hex');
  const got = header.slice(7);
  return got.length === expected.length && timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));
}

export function signWebhook(raw: string, appSecret: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}`;
}

export type InboundMessage =
  | { kind: 'button'; id: string; from: string; at: Date; payload: string }
  | { kind: 'text'; id: string; from: string; at: Date; body: string }
  | { kind: 'other'; id: string; from: string; at: Date };

export interface StatusUpdate {
  id: string;
  status: string;
}

/** Pull messages and delivery statuses out of a webhook body (ignores anything else). */
export function parseWebhook(body: unknown): { messages: InboundMessage[]; statuses: StatusUpdate[] } {
  const messages: InboundMessage[] = [];
  const statuses: StatusUpdate[] = [];
  const b = body as { entry?: { changes?: { field?: string; value?: { messages?: unknown[]; statuses?: unknown[] } }[] }[] };
  for (const e of b?.entry ?? []) {
    for (const c of e.changes ?? []) {
      if (c.field && c.field !== 'messages') continue;
      for (const raw of c.value?.messages ?? []) {
        const m = raw as { id?: string; from?: string; timestamp?: string; type?: string; text?: { body?: string }; button?: { payload?: string; text?: string }; interactive?: { button_reply?: { id?: string } } };
        if (!m.id || !m.from) continue;
        const at = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
        const from = `+${digits(m.from)}`;
        if (m.type === 'button' && m.button?.payload) messages.push({ kind: 'button', id: m.id, from, at, payload: m.button.payload });
        else if (m.type === 'interactive' && m.interactive?.button_reply?.id) messages.push({ kind: 'button', id: m.id, from, at, payload: m.interactive.button_reply.id });
        else if (m.type === 'text' && typeof m.text?.body === 'string') messages.push({ kind: 'text', id: m.id, from, at, body: m.text.body });
        else messages.push({ kind: 'other', id: m.id, from, at });
      }
      for (const raw of c.value?.statuses ?? []) {
        const s = raw as { id?: string; status?: string };
        if (s.id && s.status) statuses.push({ id: s.id, status: s.status });
      }
    }
  }
  return { messages, statuses };
}

// ------------------------------------------------------------------ outbound: approval requests

export interface WaDeps {
  wa: WhatsAppClient;
  /** Public URL for the first image of a post (short-lived presigned GET), or null. */
  imageUrl: (mediaId: string) => Promise<string | null>;
  appUrl: string;
  template?: string;
  /** Template with an image header, used when the first post has an image. */
  imageTemplate?: string;
  language?: string;
  costMicros?: number;
  now?: () => Date;
}

/** Send (or re-send as a reminder) the approval template for a request. Charges 1 WA message. */
export async function sendWhatsAppApproval(db: DB, requestId: string, token: string, deps: WaDeps, opts: { reminder?: boolean } = {}): Promise<string> {
  const now = deps.now?.() ?? new Date();
  const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId));
  if (!req || !req.reviewerId) throw new DomainError('Approval request not found.');
  const [rv] = await db.select().from(reviewers).where(eq(reviewers.id, req.reviewerId));
  if (!rv?.whatsappE164 || !rv.whatsappConsentAt) throw new DomainError('This reviewer has not agreed to WhatsApp messages.');
  if (rv.whatsappOptOutAt) throw new DomainError('This reviewer replied STOP; WhatsApp messages are off for them.');
  const items = await db.select().from(approvalItems).where(eq(approvalItems.requestId, req.id));
  const ps = await db.select().from(posts).where(inArray(posts.id, items.map((i) => i.postId)));
  const first = ps[0];
  if (!first) throw new DomainError('Approval request has no posts.');
  const [ws] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, req.workspaceId));
  const [firstTarget] = await db.select({ mediaIds: postTargets.mediaIds }).from(postTargets).where(eq(postTargets.postId, first.id)).limit(1);
  const firstMedia = firstTarget?.mediaIds?.[0];
  const headerImageUrl = firstMedia ? await deps.imageUrl(firstMedia) : null;
  const preview = ps.length > 1 ? `${previewText(first.baseText).slice(0, 240)} (+${ps.length - 1} more posts)` : previewText(first.baseText);
  const link = `${deps.appUrl.replace(/\/$/, '')}/approve/${token}`;

  await chargeWa(db, { orgId: req.orgId, workspaceId: req.workspaceId, costMicros: deps.costMicros ?? 0, refId: req.id }, now);
  const id = await deps.wa.sendTemplate({
    to: rv.whatsappE164,
    // Meta rejects a send whose components differ from the approved template, so posts with an
    // image use a second template that has an image header; text-only posts use the plain one.
    template: headerImageUrl
      ? (deps.imageTemplate ?? process.env.WHATSAPP_TEMPLATE_APPROVAL_IMAGE ?? 'sendiz_approval_request_image')
      : (deps.template ?? process.env.WHATSAPP_TEMPLATE_APPROVAL ?? 'sendiz_approval_request'),
    language: deps.language ?? process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? 'en',
    headerImageUrl,
    // Template body: "{{1}} wants your approval for a post: {{2}} Review everything here: {{3}}"
    bodyParams: [opts.reminder ? `Reminder: ${ws?.name ?? 'Your agency'}` : (ws?.name ?? 'Your agency'), preview, link],
    quickReplyPayloads: [`sdz:a:${token}`, `sdz:c:${token}`],
  });
  await db.insert(waMessages).values({ orgId: req.orgId, reviewerId: rv.id, approvalRequestId: req.id, direction: 'out', waMessageId: id, waPhone: rv.whatsappE164, kind: opts.reminder ? 'approval_reminder' : 'approval_request', status: 'sent', createdAt: now });
  return id;
}

// ------------------------------------------------------------------ inbound

export interface InboundResult {
  action: 'duplicate' | 'approved' | 'asked_for_changes' | 'changes_requested' | 'comment' | 'opted_out' | 'opted_in' | 'ignored' | 'error';
  detail?: string;
}

/** Handle one inbound message. Idempotent on the WhatsApp message id. */
export async function handleInbound(db: DB, m: InboundMessage, wa: WhatsAppClient | null, now = new Date()): Promise<InboundResult> {
  const inserted = await db
    .insert(waMessages)
    .values({ direction: 'in', waMessageId: m.id, waPhone: m.from, kind: m.kind, createdAt: now })
    .onConflictDoNothing({ target: waMessages.waMessageId })
    .returning({ id: waMessages.id });
  if (!inserted.length) return { action: 'duplicate' };
  const rowId = inserted[0]!.id;
  const reply = async (text: string) => {
    if (!wa) return;
    try {
      const id = await wa.sendText(m.from, text); // inside the 24-hour window: the user just wrote to us
      await db.insert(waMessages).values({ direction: 'out', waMessageId: id, waPhone: m.from, kind: 'service_reply', createdAt: now });
    } catch (e) {
      console.error('whatsapp reply failed', (e as Error).message);
    }
  };

  const rvs = await db.select().from(reviewers).where(eq(reviewers.whatsappE164, m.from));
  if (rvs.length) {
    await db.update(reviewers).set({ whatsappLastInboundAt: now }).where(eq(reviewers.whatsappE164, m.from));
    await db.update(waMessages).set({ reviewerId: rvs[0]!.id, orgId: rvs[0]!.orgId }).where(eq(waMessages.id, rowId));
  }

  if (m.kind === 'text' && STOP_WORDS.test(m.body)) {
    await db.update(reviewers).set({ whatsappOptOutAt: now }).where(eq(reviewers.whatsappE164, m.from));
    await db.update(userContacts).set({ whatsappOptOutAt: now, updatedAt: now }).where(eq(userContacts.whatsappE164, m.from));
    for (const r of rvs) await recordConsent(db, { subjectType: 'reviewer', subjectId: r.id, orgId: r.orgId, purpose: 'whatsapp_approvals', granted: false, source: 'whatsapp_stop' });
    await reply('You will not get more WhatsApp messages from SenDiz. Reply START to turn them back on.');
    return { action: 'opted_out' };
  }
  if (m.kind === 'text' && START_WORDS.test(m.body)) {
    await db.update(reviewers).set({ whatsappOptOutAt: null, whatsappConsentAt: now }).where(eq(reviewers.whatsappE164, m.from));
    await db.update(userContacts).set({ whatsappOptOutAt: null, whatsappConsentAt: now, updatedAt: now }).where(eq(userContacts.whatsappE164, m.from));
    for (const r of rvs) await recordConsent(db, { subjectType: 'reviewer', subjectId: r.id, orgId: r.orgId, purpose: 'whatsapp_approvals', granted: true, source: 'whatsapp_start' });
    await reply('WhatsApp messages from SenDiz are back on.');
    return { action: 'opted_in' };
  }

  if (m.kind === 'button') {
    const match = /^sdz:([ac]):([A-Za-z0-9_-]{16,64})$/.exec(m.payload);
    if (!match) return { action: 'ignored' };
    const [, act, token] = match as unknown as [string, 'a' | 'c', string];
    const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.tokenHash, hashApprovalToken(token)));
    // The button must come from the reviewer the request was sent to.
    const owner = req?.reviewerId ? rvs.find((r) => r.id === req.reviewerId) : undefined;
    if (!req || !owner) return { action: 'ignored', detail: 'unknown request or sender' };
    await db.update(waMessages).set({ approvalRequestId: req.id, kind: act === 'a' ? 'button_approve' : 'button_changes' }).where(eq(waMessages.id, rowId));
    if (act === 'c') {
      await reply('What should change? Reply here with your notes and the team will update the post.');
      return { action: 'asked_for_changes' };
    }
    const items = await db.select({ postId: approvalItems.postId }).from(approvalItems).where(and(eq(approvalItems.requestId, req.id), eq(approvalItems.decision, 'pending')));
    try {
      const r = await decideApproval(db, { token, decisions: items.map((i) => ({ postId: i.postId, decision: 'approved' as const })), via: 'whatsapp', now });
      const stale = r.results.filter((x) => x.outcome === 'stale').length;
      await reply(stale ? 'Thanks! Some posts changed after this message was sent, so the team will send them again.' : 'Approved. Thank you! The team has been notified.');
      return { action: 'approved', detail: r.requestId };
    } catch (e) {
      await reply(e instanceof DomainError ? e.message : 'Something went wrong. Please use the link in the message instead.');
      return { action: 'error', detail: (e as Error).message };
    }
  }

  if (m.kind === 'text' && rvs.length) {
    // A reply within 24 hours of our latest approval message becomes a comment on those posts.
    const since = new Date(now.getTime() - WA_REPLY_WINDOW_MS);
    const [last] = await db
      .select({ requestId: waMessages.approvalRequestId, kind: waMessages.kind, createdAt: waMessages.createdAt })
      .from(waMessages)
      .where(and(eq(waMessages.waPhone, m.from), gte(waMessages.createdAt, since), inArray(waMessages.kind, ['approval_request', 'approval_reminder', 'button_changes'])))
      .orderBy(desc(waMessages.createdAt))
      .limit(1);
    if (!last?.requestId) return { action: 'ignored', detail: 'no recent approval message' };
    const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, last.requestId));
    if (!req) return { action: 'ignored' };
    const items = await db.select({ postId: approvalItems.postId, decision: approvalItems.decision }).from(approvalItems).where(eq(approvalItems.requestId, req.id));
    if (last.kind === 'button_changes' && req.status === 'pending') {
      try {
        await decideApproval(db, { token: { requestId: req.id }, decisions: items.filter((i) => i.decision === 'pending').map((i) => ({ postId: i.postId, decision: 'changes_requested' as const, comment: m.body })), via: 'whatsapp', now });
        await db.update(waMessages).set({ approvalRequestId: req.id }).where(eq(waMessages.id, rowId));
        await reply('Thanks, your notes were sent to the team.');
        return { action: 'changes_requested', detail: req.id };
      } catch (e) {
        console.error('whatsapp change request failed', (e as Error).message);
      }
    }
    for (const i of items) await addComment(db, { orgId: req.orgId, postId: i.postId, body: m.body, authorReviewerId: req.reviewerId, source: 'whatsapp' });
    await db.update(waMessages).set({ approvalRequestId: req.id }).where(eq(waMessages.id, rowId));
    return { action: 'comment', detail: req.id };
  }
  return { action: 'ignored' };
}

/** Record delivery statuses (sent → delivered → read / failed). */
export async function recordStatuses(db: DB, statuses: StatusUpdate[]): Promise<void> {
  for (const s of statuses) await db.update(waMessages).set({ status: s.status }).where(eq(waMessages.waMessageId, s.id));
}
