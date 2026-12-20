/**
 * Client portal (spec Phase 5 step 4): read-only calendar, approvals and reports for ONE workspace.
 *
 * Access is a 128-bit token (hashed, optional password, expiry, revocable). Opening it issues a
 * signed session cookie bound to {accessId, workspaceId}; every portal query is filtered by that
 * workspace id on the server, so a client of workspace A can never see workspace B.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import { PLANS } from '@sendiz/billing';
import { hashPassword, verifyPassword } from './approvals';
import type { DB } from './client';
import { DomainError } from './errors';
import { orgPlan } from './metering';
import { approvalItems, approvalRequests, channels, portalAccess, posts, postTargets, reports, workspaces } from './schema';

export const PORTAL_SESSION_HOURS = 12;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createPortalAccess(
  db: DB,
  a: { orgId: string; workspaceId: string; label: string; reviewerId?: string | null; password?: string | null; days?: number; createdBy: string; now?: Date },
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const now = a.now ?? new Date();
  const { plan } = await orgPlan(db, a.orgId, now);
  if (!['link_whatsapp', 'everything'].includes(PLANS[plan].approvals)) throw new DomainError('The client portal is on the Pro and Agency plans.');
  if (a.password && a.password.length < 6) throw new DomainError('Use a password of at least 6 characters.');
  const days = Math.min(365, Math.max(1, a.days ?? 90));
  const token = randomBytes(16).toString('base64url');
  const expiresAt = new Date(now.getTime() + days * 86_400_000);
  const [row] = await db
    .insert(portalAccess)
    .values({ orgId: a.orgId, workspaceId: a.workspaceId, reviewerId: a.reviewerId ?? null, label: a.label.trim().slice(0, 100) || 'Client', tokenHash: sha256(token), passwordHash: a.password ? hashPassword(a.password) : null, expiresAt, createdBy: a.createdBy, createdAt: now })
    .returning({ id: portalAccess.id });
  await db.update(workspaces).set({ portalEnabled: true }).where(eq(workspaces.id, a.workspaceId));
  return { id: row!.id, token, expiresAt };
}

export async function revokePortalAccess(db: DB, workspaceId: string, id: string): Promise<void> {
  await db.update(portalAccess).set({ revokedAt: new Date() }).where(and(eq(portalAccess.id, id), eq(portalAccess.workspaceId, workspaceId)));
}

export class PortalError extends DomainError {
  constructor(public readonly reason: 'invalid' | 'expired' | 'password_required' | 'password_wrong', message: string) {
    super(message);
  }
}

/** Exchange a portal token (+ password) for the access row. */
export async function openPortal(db: DB, slug: string, token: string, password: string | null, now = new Date()) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw new PortalError('invalid', 'This portal link is not valid.');
  const [row] = await db
    .select({ a: portalAccess, slug: workspaces.slug })
    .from(portalAccess)
    .innerJoin(workspaces, eq(workspaces.id, portalAccess.workspaceId))
    .where(eq(portalAccess.tokenHash, sha256(token)));
  if (!row || row.slug !== slug || row.a.revokedAt) throw new PortalError('invalid', 'This portal link is not valid.');
  if (row.a.expiresAt <= now) throw new PortalError('expired', 'This portal link has expired. Ask your agency for a new one.');
  if (row.a.passwordHash) {
    if (!password) throw new PortalError('password_required', 'Enter the password you were given.');
    if (!verifyPassword(password, row.a.passwordHash)) throw new PortalError('password_wrong', 'That password is not right.');
  }
  await db.update(portalAccess).set({ lastUsedAt: now }).where(eq(portalAccess.id, row.a.id));
  return row.a;
}

// ------------------------------------------------------------------ session cookie

export interface PortalSession {
  accessId: string;
  workspaceId: string;
  exp: number;
}

export function signPortalSession(s: PortalSession, secret: string): string {
  const body = Buffer.from(JSON.stringify(s)).toString('base64url');
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function readPortalSession(cookie: string | undefined, secret: string, now = Date.now()): PortalSession | null {
  if (!cookie) return null;
  const [body, mac] = cookie.split('.');
  if (!body || !mac) return null;
  const want = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as PortalSession;
    return s.exp > now ? s : null;
  } catch {
    return null;
  }
}

/** Re-check the access row on every request (revocation and expiry take effect at once). */
export async function validatePortalSession(db: DB, s: PortalSession, now = new Date()) {
  const [a] = await db.select().from(portalAccess).where(and(eq(portalAccess.id, s.accessId), eq(portalAccess.workspaceId, s.workspaceId), isNull(portalAccess.revokedAt)));
  if (!a || a.expiresAt <= now) return null;
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, a.workspaceId));
  if (!ws || !ws.portalEnabled) return null;
  return { access: a, workspace: ws };
}

// ------------------------------------------------------------------ read-only data (always workspace-filtered)

export async function portalCalendar(db: DB, workspaceId: string, from: Date, to: Date) {
  return db
    .select({ postId: posts.id, status: posts.status, at: postTargets.scheduledAt, publishedAt: postTargets.publishedAt, text: postTargets.text, base: posts.baseText, platform: channels.platform, channel: channels.displayName, url: postTargets.externalUrl })
    .from(postTargets)
    .innerJoin(posts, eq(posts.id, postTargets.postId))
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(and(eq(posts.workspaceId, workspaceId), inArray(postTargets.status, ['scheduled', 'publishing', 'published']), gte(postTargets.scheduledAt, from), lt(postTargets.scheduledAt, to)))
    .orderBy(asc(postTargets.scheduledAt))
    .limit(500);
}

export async function portalApprovals(db: DB, workspaceId: string) {
  return db
    .select({ postId: posts.id, text: posts.baseText, status: posts.status, decision: approvalItems.decision, sentAt: approvalRequests.createdAt, respondedAt: approvalItems.respondedAt })
    .from(approvalItems)
    .innerJoin(approvalRequests, eq(approvalRequests.id, approvalItems.requestId))
    .innerJoin(posts, eq(posts.id, approvalItems.postId))
    .where(eq(approvalRequests.workspaceId, workspaceId))
    .orderBy(desc(approvalRequests.createdAt))
    .limit(100);
}

export async function portalReports(db: DB, workspaceId: string) {
  return db.select().from(reports).where(eq(reports.workspaceId, workspaceId)).orderBy(desc(reports.periodStart)).limit(24);
}

// ------------------------------------------------------------------ custom domains (Agency)

const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normaliseDomain(d: string): string | null {
  const v = d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return DOMAIN.test(v) ? v : null;
}

export async function setCustomDomain(db: DB, orgId: string, workspaceId: string, domain: string | null): Promise<string | null> {
  const { plan } = await orgPlan(db, orgId);
  if (domain && plan !== 'agency') throw new DomainError('Custom portal domains are on the Agency plan.');
  const d = domain ? normaliseDomain(domain) : null;
  if (domain && !d) throw new DomainError('Enter a domain like clients.youragency.com.');
  if (d && (d.endsWith('.vercel.app') || d.endsWith('sendiz.app'))) throw new DomainError('Use a domain you own.');
  try {
    await db.update(workspaces).set({ customDomain: d, customDomainVerifiedAt: null }).where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId)));
  } catch {
    throw new DomainError('That domain is already used by another workspace.');
  }
  return d;
}

/** Verify the CNAME points at our portal host. `resolveCname` is injected (dns.promises in prod). */
export async function verifyCustomDomain(db: DB, workspaceId: string, target: string, resolveCname: (d: string) => Promise<string[]>): Promise<boolean> {
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!ws?.customDomain) return false;
  const records = await resolveCname(ws.customDomain).catch(() => [] as string[]);
  const ok = records.some((r) => r.replace(/\.$/, '').toLowerCase() === target.toLowerCase());
  if (ok) await db.update(workspaces).set({ customDomainVerifiedAt: new Date() }).where(eq(workspaces.id, workspaceId));
  return ok;
}

export async function workspaceByDomain(db: DB, host: string) {
  const [ws] = await db.select({ slug: workspaces.slug, id: workspaces.id, verified: workspaces.customDomainVerifiedAt }).from(workspaces).where(eq(workspaces.customDomain, host.toLowerCase()));
  return ws?.verified ? ws : null;
}
