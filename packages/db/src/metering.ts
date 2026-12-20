/**
 * Credit metering (spec B6/B7). Balances live in credit_balances (one row per org per monthly
 * period, UTC); every charge also writes a usage_events row with its cost in micro-USD.
 *
 * Rules:
 *  - AI credits are checked before a call and deducted only after it succeeds.
 *  - X credits are checked at schedule time and deducted when the worker publishes; an org's own
 *    X developer key (channel meta.ownKey) uses none.
 *  - Running out of AI or X credits never blocks publishing to non-X channels.
 *  - Free plan: 30 scheduled posts per period, counted once per post.
 * Callers MUST authorize (requireRole) first. The org's plan always comes from the database.
 */
import { dailyAiCeilingMicros, effectivePlan, marketForCountry, PLANS, quotaState, xCreditsFor, type PlanId, type QuotaState } from '@sendiz/billing';
import { and, desc, eq, gt, gte, lt, sql } from 'drizzle-orm';
import type { DB, Tx } from './client';
import { DomainError } from './errors';
import { creditBalances, creditPacks, organizations, posts, usageEvents } from './schema';

export type QuotaKind = 'ai' | 'x' | 'posts' | 'spend' | 'wa';

export class QuotaError extends DomainError {
  constructor(
    public kind: QuotaKind,
    message: string,
  ) {
    super(message);
  }
}

/** First day of the UTC month, as YYYY-MM-DD. */
export function periodStart(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function orgPlan(db: DB | Tx, orgId: string, now = new Date()): Promise<{ plan: PlanId; market: 'IN' | 'GLOBAL' }> {
  const [org] = await db.select({ plan: organizations.plan, trialEndsAt: organizations.trialEndsAt, country: organizations.country }).from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw new DomainError('Organization not found.');
  return { plan: effectivePlan(org.plan, org.trialEndsAt, now), market: marketForCountry(org.country) };
}

/** Get (or open) the current period's balance; included amounts always follow the current plan. */
export async function ensureBalance(db: DB | Tx, orgId: string, now = new Date()) {
  const { plan, market } = await orgPlan(db, orgId, now);
  const def = PLANS[plan];
  const included = { aiCreditsIncluded: def.aiCredits[market], xCreditsIncluded: def.xCredits[market], waMessagesIncluded: def.waMessages[market] };
  const period = periodStart(now);
  const [existing] = await db.select({ orgId: creditBalances.orgId }).from(creditBalances).where(and(eq(creditBalances.orgId, orgId), eq(creditBalances.periodStart, period)));
  const carry = existing ? {} : await carriedPacks(db, orgId, period, now);
  const [row] = await db
    .insert(creditBalances)
    .values({ orgId, periodStart: period, ...included, ...carry })
    .onConflictDoUpdate({ target: [creditBalances.orgId, creditBalances.periodStart], set: included })
    .returning();
  return { balance: row!, plan, market };
}

/**
 * Opening a new period: purchased credits left over from the previous period carry forward,
 * capped by packs that have not yet expired (packs last 12 months). Included credits never carry.
 */
async function carriedPacks(db: DB | Tx, orgId: string, period: string, now: Date) {
  const [prev] = await db
    .select()
    .from(creditBalances)
    .where(and(eq(creditBalances.orgId, orgId), lt(creditBalances.periodStart, period)))
    .orderBy(desc(creditBalances.periodStart))
    .limit(1);
  if (!prev) return {};
  const live = await db
    .select({ kind: creditPacks.kind, qty: sql<number>`coalesce(sum(${creditPacks.quantity}), 0)::int` })
    .from(creditPacks)
    .where(and(eq(creditPacks.orgId, orgId), gt(creditPacks.expiresAt, now)))
    .groupBy(creditPacks.kind);
  const cap = (k: string) => Number(live.find((l) => l.kind === k)?.qty ?? 0);
  const left = (purchased: number, used: number, included: number) => Math.max(0, purchased - Math.max(0, used - included));
  return {
    aiCreditsPurchased: Math.min(left(prev.aiCreditsPurchased, prev.aiCreditsUsed, prev.aiCreditsIncluded), cap('ai_credit')),
    xCreditsPurchased: Math.min(left(prev.xCreditsPurchased, prev.xCreditsUsed, prev.xCreditsIncluded), cap('x_credit')),
    waMessagesPurchased: Math.min(left(prev.waMessagesPurchased, prev.waMessagesUsed, prev.waMessagesIncluded), cap('wa_message')),
  };
}

export interface Meter {
  used: number;
  total: number;
  state: QuotaState;
}
export interface UsageSummary {
  plan: PlanId;
  periodStart: string;
  ai: Meter;
  x: Meter;
  wa: Meter;
  /** Free plan only; null limit = unlimited. */
  posts: { used: number; limit: number | null; state: QuotaState };
}

function meter(used: number, total: number): Meter {
  return { used, total, state: quotaState(used, total) };
}

export async function usageSummary(db: DB | Tx, orgId: string, now = new Date()): Promise<UsageSummary> {
  const { balance: b, plan } = await ensureBalance(db, orgId, now);
  const limit = PLANS[plan].scheduledPostsPerMonth;
  return {
    plan,
    periodStart: b.periodStart,
    ai: meter(b.aiCreditsUsed, b.aiCreditsIncluded + b.aiCreditsPurchased),
    x: meter(b.xCreditsUsed, b.xCreditsIncluded + b.xCreditsPurchased),
    wa: meter(b.waMessagesUsed, b.waMessagesIncluded + b.waMessagesPurchased),
    posts: { used: b.scheduledPostsUsed, limit, state: limit === null ? 'ok' : quotaState(b.scheduledPostsUsed, limit) },
  };
}

// ------------------------------------------------------------------------- AI credits
/** Throws QuotaError if the org cannot afford `credits` now, or has hit today's spend ceiling. */
export async function assertAiAllowance(db: DB, orgId: string, credits: number, now = new Date()): Promise<void> {
  const { balance: b } = await ensureBalance(db, orgId, now);
  const total = b.aiCreditsIncluded + b.aiCreditsPurchased;
  if (b.aiCreditsUsed + credits > total) {
    const left = Math.max(0, total - b.aiCreditsUsed);
    throw new QuotaError('ai', `This needs ${credits} AI credit${credits === 1 ? '' : 's'} and you have ${left} left this month. Buy a credit pack or upgrade to keep using AI. Scheduling and publishing are not affected.`);
  }
  const [spent] = await db
    .select({ micros: sql<number>`coalesce(sum(${usageEvents.costMicrosUsd}), 0)::bigint` })
    .from(usageEvents)
    .where(and(eq(usageEvents.orgId, orgId), eq(usageEvents.kind, 'ai_credit'), gte(usageEvents.createdAt, startOfUtcDay(now))));
  if (Number(spent?.micros ?? 0) >= dailyAiCeilingMicros(total)) {
    throw new QuotaError('spend', "You've reached today's AI usage limit, a safety cap on unusual activity. It resets at midnight UTC. Scheduling and publishing are not affected.");
  }
}

export interface AiCharge {
  orgId: string;
  workspaceId: string | null;
  credits: number;
  costMicros: number;
  task: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  refId?: string | null;
}

/** Deduct after a successful call and record tokens and cost. */
export async function chargeAi(db: DB, c: AiCharge, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    await ensureBalance(tx, c.orgId, now);
    await tx
      .update(creditBalances)
      .set({ aiCreditsUsed: sql`${creditBalances.aiCreditsUsed} + ${c.credits}` })
      .where(and(eq(creditBalances.orgId, c.orgId), eq(creditBalances.periodStart, periodStart(now))));
    await tx.insert(usageEvents).values({
      orgId: c.orgId,
      workspaceId: c.workspaceId,
      kind: 'ai_credit',
      quantity: c.credits,
      costMicrosUsd: c.costMicros,
      task: c.task,
      model: c.model,
      inputTokens: c.inputTokens,
      outputTokens: c.outputTokens,
      refId: c.refId ?? null,
    });
  });
}

/** A failed call is not charged, but its model cost is still recorded (cost tracking, spec B7). */
export async function recordAiCostOnly(db: DB, c: Omit<AiCharge, 'credits'>): Promise<void> {
  if (c.costMicros <= 0) return;
  await db.insert(usageEvents).values({ orgId: c.orgId, workspaceId: c.workspaceId, kind: 'ai_credit', quantity: 0, costMicrosUsd: c.costMicros, task: c.task, model: c.model, inputTokens: c.inputTokens, outputTokens: c.outputTokens });
}

// ------------------------------------------------------------------------- X credits
export interface XTarget {
  platform: string;
  text: string;
  thread: string[] | null;
  ownKey: boolean;
}

/** X credits a set of targets will use (non-X and own-key targets cost nothing). */
export function xCreditsNeeded(targets: XTarget[]): number {
  return targets.filter((t) => t.platform === 'x' && !t.ownKey).reduce((n, t) => n + xCreditsFor([t.text, ...(t.thread ?? [])]), 0);
}

export async function xCreditsLeft(db: DB | Tx, orgId: string, now = new Date()): Promise<number> {
  const { balance: b } = await ensureBalance(db, orgId, now);
  return b.xCreditsIncluded + b.xCreditsPurchased - b.xCreditsUsed;
}

export function xCreditsMessage(needed: number, left: number): string {
  return `Posting this to X needs ${needed} X credit${needed === 1 ? '' : 's'} (posts with a link use 14) and you have ${Math.max(0, left)} left. Buy an X credit pack, connect your own X developer key, or remove the X channel. Other channels are not affected.`;
}

/** Deduct X credits for a published X post, inside the worker's publish transaction. */
export async function chargeX(tx: Tx, c: { orgId: string; workspaceId: string; credits: number; costMicros: number; refId: string }, now = new Date()): Promise<void> {
  if (c.credits <= 0) return;
  await ensureBalance(tx, c.orgId, now);
  await tx
    .update(creditBalances)
    .set({ xCreditsUsed: sql`${creditBalances.xCreditsUsed} + ${c.credits}` })
    .where(and(eq(creditBalances.orgId, c.orgId), eq(creditBalances.periodStart, periodStart(now))));
  await tx.insert(usageEvents).values({ orgId: c.orgId, workspaceId: c.workspaceId, kind: 'x_credit', quantity: c.credits, costMicrosUsd: c.costMicros, refId: c.refId });
}

// ------------------------------------------------------------------------- Free plan post limit
/**
 * Count a post against the Free plan's monthly limit, once per period. Rescheduling the same
 * post in the same period never counts twice. Must run inside the scheduling transaction.
 */
export async function countScheduledPost(tx: Tx, postId: string, now = new Date()): Promise<void> {
  const [p] = await tx.select({ orgId: posts.orgId, quotaPeriod: posts.quotaPeriod }).from(posts).where(eq(posts.id, postId));
  if (!p) throw new DomainError('Post not found.');
  const period = periodStart(now);
  if (p.quotaPeriod === period) return;
  const { balance: b, plan } = await ensureBalance(tx, p.orgId, now);
  const limit = PLANS[plan].scheduledPostsPerMonth;
  if (limit !== null) {
    const [locked] = await tx.select({ used: creditBalances.scheduledPostsUsed }).from(creditBalances).where(and(eq(creditBalances.orgId, p.orgId), eq(creditBalances.periodStart, b.periodStart))).for('update');
    if ((locked?.used ?? 0) >= limit) {
      throw new QuotaError('posts', `The Free plan includes ${limit} scheduled posts a month and you've used them all. Upgrade to schedule more; drafts are still saved.`);
    }
  }
  await tx.update(creditBalances).set({ scheduledPostsUsed: sql`${creditBalances.scheduledPostsUsed} + 1` }).where(and(eq(creditBalances.orgId, p.orgId), eq(creditBalances.periodStart, period)));
  await tx.update(posts).set({ quotaPeriod: period }).where(eq(posts.id, postId));
}

/** X credit cost estimate in micro-USD per credit, from env (X's own API pricing varies). */
export function xCreditCostMicros(): number {
  const v = Number(process.env.X_CREDIT_COST_MICROS ?? 0);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

// ------------------------------------------------------------------------- WhatsApp messages
export async function waMessagesLeft(db: DB | Tx, orgId: string, now = new Date()): Promise<number> {
  const { balance: b } = await ensureBalance(db, orgId, now);
  return b.waMessagesIncluded + b.waMessagesPurchased - b.waMessagesUsed;
}

/** Count one business-initiated WhatsApp message (approval request, reminder or alert). */
export async function chargeWa(db: DB | Tx, c: { orgId: string; workspaceId: string | null; costMicros: number; refId: string | null }, now = new Date()): Promise<void> {
  const left = await waMessagesLeft(db, c.orgId, now);
  if (left < 1) throw new QuotaError('wa', 'Your WhatsApp messages for this month are used up. Buy a WhatsApp pack or send the approval link by email instead.');
  await db
    .update(creditBalances)
    .set({ waMessagesUsed: sql`${creditBalances.waMessagesUsed} + 1` })
    .where(and(eq(creditBalances.orgId, c.orgId), eq(creditBalances.periodStart, periodStart(now))));
  await db.insert(usageEvents).values({ orgId: c.orgId, workspaceId: c.workspaceId, kind: 'wa_message', quantity: 1, costMicrosUsd: c.costMicros, refId: c.refId && /^[0-9a-f-]{36}$/i.test(c.refId) ? c.refId : null });
}
