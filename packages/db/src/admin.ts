/**
 * Platform admin (spec Phase 5 step 8). Every function here is called only after requireAdmin()
 * (platform_admins row + MFA). Writes are audited by the caller.
 */
import { createHash, randomBytes } from 'node:crypto';
import { PACKS, PLANS, type PlanId } from '@sendiz/billing';
import { and, desc, eq, gte, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { DB } from './client';
import { DomainError } from './errors';
import {
  channels,
  featureFlags,
  impersonationSessions,
  invoices,
  memberships,
  organizations,
  platformAdmins,
  posts,
  postTargets,
  profiles,
  subscriptions,
  usageEvents,
  workspaces,
} from './schema';

const DAY = 86_400_000;
const rows = <T>(r: unknown) => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];

export async function isPlatformAdmin(db: DB, userId: string): Promise<boolean> {
  const [r] = await db.select({ u: platformAdmins.userId }).from(platformAdmins).where(eq(platformAdmins.userId, userId));
  return !!r;
}

// ------------------------------------------------------------------ search & org actions

export async function searchOrgs(db: DB, q: string) {
  const term = `%${q.trim().replace(/[%_]/g, '\\$&')}%`;
  const byOwner = q.includes('@')
    ? await db.select({ orgId: memberships.orgId }).from(memberships).innerJoin(profiles, eq(profiles.userId, memberships.userId)).where(ilike(profiles.email, term))
    : [];
  return db
    .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, country: organizations.country, trialEndsAt: organizations.trialEndsAt, createdAt: organizations.createdAt })
    .from(organizations)
    .where(or(ilike(organizations.name, term), ilike(organizations.slug, term), byOwner.length ? inArray(organizations.id, byOwner.map((b) => b.orgId)) : sql`false`))
    .orderBy(desc(organizations.createdAt))
    .limit(50);
}

export async function orgDetail(db: DB, orgId: string) {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) return null;
  const [members, wss, subs, invs] = await Promise.all([
    db.select({ userId: memberships.userId, role: memberships.orgRole, email: profiles.email, name: profiles.fullName }).from(memberships).innerJoin(profiles, eq(profiles.userId, memberships.userId)).where(eq(memberships.orgId, orgId)),
    db.select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug, suspendedAt: workspaces.suspendedAt }).from(workspaces).where(eq(workspaces.orgId, orgId)),
    db.select().from(subscriptions).where(eq(subscriptions.orgId, orgId)).orderBy(desc(subscriptions.createdAt)),
    db.select().from(invoices).where(eq(invoices.orgId, orgId)).orderBy(desc(invoices.issuedAt)).limit(24),
  ]);
  return { org, members, workspaces: wss, subscriptions: subs, invoices: invs };
}

export async function overridePlan(db: DB, orgId: string, plan: PlanId): Promise<void> {
  if (!(plan in PLANS)) throw new DomainError('Unknown plan.');
  const r = await db.update(organizations).set({ plan }).where(eq(organizations.id, orgId)).returning({ id: organizations.id });
  if (!r.length) throw new DomainError('Organization not found.');
}

export async function extendTrial(db: DB, orgId: string, days: number, now = new Date()): Promise<Date> {
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new DomainError('Extend by 1 to 60 days.');
  const [org] = await db.select({ t: organizations.trialEndsAt }).from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw new DomainError('Organization not found.');
  const base = org.t && org.t > now ? org.t : now;
  const next = new Date(base.getTime() + days * DAY);
  await db.update(organizations).set({ trialEndsAt: next }).where(eq(organizations.id, orgId));
  return next;
}

// ------------------------------------------------------------------ business metrics

export interface RevenueMetrics {
  mrr: { INR: number; USD: number }; // minor units
  arr: { INR: number; USD: number };
  activeSubscriptions: number;
  churn30d: number | null; // share of subscriptions active 30 days ago that ended since
  trialToPaid90d: number | null;
  activation30d: number | null; // B1: ≥2 channels and a scheduled post within 24 h of sign-up
}

export async function revenueMetrics(db: DB, now = new Date()): Promise<RevenueMetrics> {
  const active = await db
    .select({ plan: subscriptions.plan, interval: subscriptions.interval, packs: subscriptions.extraWorkspacePacks, currency: organizations.currency })
    .from(subscriptions)
    .innerJoin(organizations, eq(organizations.id, subscriptions.orgId))
    .where(and(eq(subscriptions.kind, 'plan'), inArray(subscriptions.status, ['active', 'authenticated', 'past_due'])));
  const mrr = { INR: 0, USD: 0 };
  for (const s of active) {
    const cur = s.currency as 'INR' | 'USD';
    const monthly = PLANS[s.plan as PlanId]?.monthlyMinor[cur] ?? 0;
    // Yearly = 10 × monthly, spread over 12 months.
    mrr[cur] += Math.round(s.interval === 'year' ? (monthly * 10) / 12 : monthly) + (s.packs ?? 0) * PACKS.workspaces5.priceMinor[cur];
  }
  const since = new Date(now.getTime() - 30 * DAY);
  const [churn] = rows<{ base: number; ended: number }>(
    await db.execute(sql`
      select count(*) filter (where created_at < ${since.toISOString()}::timestamptz)::int as base,
             count(*) filter (where created_at < ${since.toISOString()}::timestamptz and status in ('cancelled','halted','completed','expired') and updated_at >= ${since.toISOString()}::timestamptz)::int as ended
      from subscriptions where kind = 'plan'`),
  );
  const [trial] = rows<{ ended: number; paid: number }>(
    await db.execute(sql`
      select count(*)::int as ended,
             count(*) filter (where exists (select 1 from subscriptions s where s.org_id = o.id and s.kind = 'plan' and s.status in ('active','authenticated','past_due','cancelled','halted')))::int as paid
      from organizations o
      where o.trial_ends_at between ${new Date(now.getTime() - 90 * DAY).toISOString()}::timestamptz and ${now.toISOString()}::timestamptz`),
  );
  const [act] = rows<{ total: number; activated: number }>(
    await db.execute(sql`
      select count(*)::int as total,
             count(*) filter (where
               (select count(*) from channels c where c.org_id = o.id and c.created_at <= o.created_at + interval '24 hours') >= 2
               and exists (select 1 from posts p where p.org_id = o.id and p.scheduled_at is not null and p.updated_at <= o.created_at + interval '24 hours'))::int as activated
      from organizations o
      where o.created_at >= ${since.toISOString()}::timestamptz and o.created_at <= ${new Date(now.getTime() - DAY).toISOString()}::timestamptz`),
  );
  const ratio = (a?: number, b?: number) => (b ? (a ?? 0) / b : null);
  return {
    mrr,
    arr: { INR: mrr.INR * 12, USD: mrr.USD * 12 },
    activeSubscriptions: active.length,
    churn30d: ratio(churn?.ended, churn?.base),
    trialToPaid90d: ratio(trial?.paid, trial?.ended),
    activation30d: ratio(act?.activated, act?.total),
  };
}

export const COST_FLAG_RATIO = 0.3;

/**
 * Cost per org vs revenue over the last 30 days (spec B7 cost rule: ≤ 30%). Cost = AI + X +
 * WhatsApp usage (micro-USD) + INFRA_COST_PER_ORG_MICROS. Revenue = taxable value of invoices,
 * INR converted at FX_USD_INR (an admin setting, not a live rate).
 */
export async function costVsRevenue(db: DB, now = new Date(), env = process.env) {
  const since = new Date(now.getTime() - 30 * DAY);
  const inrPerUsd = Number(env.FX_USD_INR ?? 84) || 84;
  const infra = Number(env.INFRA_COST_PER_ORG_MICROS ?? 0) || 0;
  const cost = await db
    .select({ orgId: usageEvents.orgId, micros: sql<number>`coalesce(sum(${usageEvents.costMicrosUsd}),0)::bigint` })
    .from(usageEvents)
    .where(gte(usageEvents.createdAt, since))
    .groupBy(usageEvents.orgId);
  const rev = await db
    .select({ orgId: invoices.orgId, currency: invoices.currency, minor: sql<number>`coalesce(sum(${invoices.taxableMinor}),0)::bigint` })
    .from(invoices)
    .where(gte(invoices.issuedAt, since))
    .groupBy(invoices.orgId, invoices.currency);
  // Invoices of deleted orgs have no org any more; they are not part of the per-org view.
  const ids = [...new Set([...cost.map((c) => c.orgId), ...rev.flatMap((r) => (r.orgId ? [r.orgId] : []))])];
  const names = ids.length ? await db.select({ id: organizations.id, name: organizations.name, plan: organizations.plan }).from(organizations).where(inArray(organizations.id, ids)) : [];
  return ids
    .map((id) => {
      const costUsd = (Number(cost.find((c) => c.orgId === id)?.micros ?? 0) + infra) / 1e6;
      const revenueUsd = rev.filter((r) => r.orgId === id).reduce((a, r) => a + Number(r.minor) / 100 / (r.currency === 'INR' ? inrPerUsd : 1), 0);
      const ratio = revenueUsd > 0 ? costUsd / revenueUsd : costUsd > 0 ? Infinity : 0;
      const o = names.find((n) => n.id === id);
      return { orgId: id, name: o?.name ?? id, plan: o?.plan ?? 'free', costUsd, revenueUsd, ratio, flagged: ratio > COST_FLAG_RATIO };
    })
    .sort((a, b) => b.ratio - a.ratio);
}

// ------------------------------------------------------------------ publishing health

export async function publishingHealth(db: DB, now = new Date(), days = 7) {
  const since = new Date(now.getTime() - days * DAY);
  const r = await db
    .select({
      platform: channels.platform,
      published: sql<number>`count(*) filter (where ${postTargets.status} = 'published')::int`,
      failed: sql<number>`count(*) filter (where ${postTargets.status} = 'failed')::int`,
    })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(gte(postTargets.scheduledAt, since))
    .groupBy(channels.platform);
  return r.map((x) => ({ ...x, failureRate: x.published + x.failed ? x.failed / (x.published + x.failed) : 0 })).sort((a, b) => b.failureRate - a.failureRate);
}

/** Dead letters: targets that failed after all retries. */
export async function deadLetters(db: DB, limit = 100) {
  return db
    .select({ id: postTargets.id, postId: postTargets.postId, orgId: postTargets.orgId, platform: channels.platform, code: postTargets.lastErrorCode, message: postTargets.lastErrorMessage, attempts: postTargets.attempts, scheduledAt: postTargets.scheduledAt })
    .from(postTargets)
    .innerJoin(channels, eq(channels.id, postTargets.channelId))
    .where(eq(postTargets.status, 'failed'))
    .orderBy(desc(postTargets.scheduledAt))
    .limit(limit);
}

// ------------------------------------------------------------------ feature flags

export const FLAG_KEYS = ['platform.facebook', 'platform.instagram', 'platform.threads', 'platform.linkedin_page', 'platform.youtube', 'platform.tiktok', 'platform.gbp', 'platform.pinterest'] as const;

/** Org override wins over the global value; unknown = off. */
export async function isFlagOn(db: DB, key: string, orgId?: string | null): Promise<boolean> {
  const r = await db.select().from(featureFlags).where(and(eq(featureFlags.key, key), orgId ? or(eq(featureFlags.orgId, orgId), isNull(featureFlags.orgId)) : isNull(featureFlags.orgId)));
  const org = r.find((x) => x.orgId);
  return (org ?? r.find((x) => !x.orgId))?.enabled ?? false;
}

export async function setFlag(db: DB, key: string, enabled: boolean, orgId: string | null, by: string): Promise<void> {
  if (!/^[a-z0-9_.-]{3,64}$/.test(key)) throw new DomainError('Invalid flag key.');
  await db
    .insert(featureFlags)
    .values({ key, orgId, enabled, updatedBy: by })
    .onConflictDoUpdate({ target: [featureFlags.key, featureFlags.orgId], set: { enabled, updatedBy: by, updatedAt: new Date() } });
}

export async function listFlags(db: DB) {
  return db.select().from(featureFlags).orderBy(featureFlags.key);
}

/** Wave B platforms switched on globally by flag (merged with ENABLED_WAVE_B by callers). */
export async function enabledWaveBFromFlags(db: DB): Promise<string[]> {
  const r = await db.select({ key: featureFlags.key }).from(featureFlags).where(and(isNull(featureFlags.orgId), eq(featureFlags.enabled, true)));
  return r.map((x) => x.key).filter((k) => k.startsWith('platform.')).map((k) => k.slice('platform.'.length));
}

// ------------------------------------------------------------------ read-only "view as"

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Start a logged, read-only support view of an org (30 minutes). It never creates a user
 * session: admin pages render the org's data themselves and expose no write actions, so it
 * can never publish or approve.
 */
export async function startViewAs(db: DB, adminUserId: string, orgId: string, reason: string, now = new Date()): Promise<{ id: string; token: string; expiresAt: Date }> {
  if (reason.trim().length < 5) throw new DomainError('Give a reason (it is logged).');
  const token = randomBytes(16).toString('base64url');
  const expiresAt = new Date(now.getTime() + 30 * 60_000);
  const [r] = await db.insert(impersonationSessions).values({ adminUserId, orgId, reason: reason.trim().slice(0, 500), tokenHash: sha(token), startedAt: now, expiresAt }).returning({ id: impersonationSessions.id });
  return { id: r!.id, token, expiresAt };
}

export async function validViewAs(db: DB, adminUserId: string, token: string, now = new Date()) {
  const [s] = await db.select().from(impersonationSessions).where(and(eq(impersonationSessions.tokenHash, sha(token)), eq(impersonationSessions.adminUserId, adminUserId), isNull(impersonationSessions.endedAt)));
  return s && s.expiresAt > now ? s : null;
}

export async function endViewAs(db: DB, id: string, now = new Date()) {
  await db.update(impersonationSessions).set({ endedAt: now }).where(eq(impersonationSessions.id, id));
}

/** The read-only snapshot shown while viewing as an org. */
export async function orgSnapshot(db: DB, orgId: string) {
  const [wss, chs, recent] = await Promise.all([
    db.select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug }).from(workspaces).where(eq(workspaces.orgId, orgId)),
    db.select({ id: channels.id, workspaceId: channels.workspaceId, platform: channels.platform, name: channels.displayName, status: channels.status }).from(channels).where(eq(channels.orgId, orgId)),
    db.select({ id: posts.id, workspaceId: posts.workspaceId, text: posts.baseText, status: posts.status, scheduledAt: posts.scheduledAt }).from(posts).where(eq(posts.orgId, orgId)).orderBy(desc(posts.updatedAt)).limit(50),
  ]);
  return { workspaces: wss, channels: chs, posts: recent };
}
