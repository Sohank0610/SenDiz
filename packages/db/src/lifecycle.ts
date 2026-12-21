/**
 * Lifecycle emails (spec Phase 5 step 7). Sent hourly by the worker to org owners; each kind at
 * most once per person (and per org for trial emails), enforced by the lifecycle_emails key.
 */
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { DB } from './client';
import { escapeHtml, resendMailer, type Mailer } from './notify';
import { channels, consentEvents, lifecycleEmails, memberships, organizations, posts, profiles, subscriptions } from './schema';

const DAY = 86_400_000;

interface Email {
  subject: string;
  body: string;
  cta: string;
  path: string;
}

const COPY = {
  welcome: { subject: 'Welcome to SenDiz', body: 'Your 14-day Pro trial has started. Connect a channel and schedule your first post: it takes about two minutes.', cta: 'Open SenDiz', path: '/app' },
  connect_channel: { subject: 'Connect your first channel', body: 'SenDiz can’t post anywhere yet. Connect X, LinkedIn, Bluesky, Mastodon, Telegram or Discord to get started.', cta: 'Connect a channel', path: '/onboarding' },
  first_post: { subject: 'Schedule your first post', body: 'Write a post once and SenDiz adapts it for each channel, in your language. Then send it to your client for approval on WhatsApp.', cta: 'Write a post', path: '/app' },
  trial_ending: { subject: 'Your Pro trial ends in 3 days', body: 'Pick a plan to keep client approvals, WhatsApp and more brands. If you do nothing, your account moves to the Free plan; nothing is deleted.', cta: 'Choose a plan', path: '/app/billing' },
  trial_ended: { subject: 'Your Pro trial has ended', body: 'Your account is now on the Free plan. Upgrade any time to bring back client approvals and your extra brands.', cta: 'See plans', path: '/app/billing' },
} satisfies Record<string, Email>;
export type LifecycleKind = keyof typeof COPY;

async function owners(db: DB, orgIds: string[]) {
  if (!orgIds.length) return [];
  return db
    .select({ orgId: memberships.orgId, userId: memberships.userId, email: profiles.email, name: profiles.fullName })
    .from(memberships)
    .innerJoin(profiles, eq(profiles.userId, memberships.userId))
    .where(and(inArray(memberships.orgId, orgIds), eq(memberships.orgRole, 'owner')));
}

async function hasPaidPlan(db: DB, orgId: string): Promise<boolean> {
  const [s] = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.orgId, orgId), inArray(subscriptions.status, ['active', 'authenticated', 'past_due']), eq(subscriptions.kind, 'plan'))).limit(1);
  return !!s;
}

/** Tips need the person's consent (DPDP); welcome and trial/billing notices are service emails. */
const TIPS: LifecycleKind[] = ['connect_channel', 'first_post'];

async function wantsProductEmails(db: DB, userId: string): Promise<boolean> {
  const [last] = await db
    .select({ granted: consentEvents.granted })
    .from(consentEvents)
    .where(and(eq(consentEvents.subjectType, 'user'), eq(consentEvents.subjectId, userId), eq(consentEvents.purpose, 'product_emails')))
    .orderBy(sql`${consentEvents.createdAt} desc`)
    .limit(1);
  // Accounts created before the consent log existed have no row: they keep the old behaviour.
  return last ? last.granted : true;
}

/** Claim then send; a failed send releases the claim so the next run retries. */
async function send(db: DB, mailer: Mailer, appUrl: string, to: { userId: string; email: string; name: string | null; orgId: string }, kind: LifecycleKind, key: string): Promise<boolean> {
  if (TIPS.includes(kind) && !(await wantsProductEmails(db, to.userId))) return false;
  const claimed = await db.insert(lifecycleEmails).values({ userId: to.userId, kind: key, orgId: to.orgId }).onConflictDoNothing().returning({ k: lifecycleEmails.kind });
  if (!claimed.length) return false;
  const c = COPY[kind];
  const url = `${appUrl.replace(/\/$/, '')}${c.path}`;
  try {
    await mailer({
      to: to.email,
      subject: c.subject,
      text: `Hi${to.name ? ` ${to.name}` : ''},\n\n${c.body}\n\n${c.cta}: ${url}\n\nSenDiz`,
      html: `<p>Hi${to.name ? ` ${escapeHtml(to.name)}` : ''},</p><p>${escapeHtml(c.body)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(c.cta)}</a></p>`,
    });
    return true;
  } catch (e) {
    await db.delete(lifecycleEmails).where(and(eq(lifecycleEmails.userId, to.userId), eq(lifecycleEmails.kind, key)));
    console.error('lifecycle email failed', kind, (e as Error).message);
    return false;
  }
}

export async function runLifecycleEmails(db: DB, now: Date, o: { appUrl: string; mailer?: Mailer }): Promise<Record<LifecycleKind, number>> {
  const mailer = o.mailer ?? resendMailer;
  const sent: Record<LifecycleKind, number> = { welcome: 0, connect_channel: 0, first_post: 0, trial_ending: 0, trial_ended: 0 };
  // Orgs created in the last 14 days drive the onboarding nudges.
  const recent = await db.select({ id: organizations.id, createdAt: organizations.createdAt, trialEndsAt: organizations.trialEndsAt }).from(organizations).where(gte(organizations.createdAt, new Date(now.getTime() - 14 * DAY)));
  const people = await owners(db, recent.map((r) => r.id));
  for (const org of recent) {
    const age = now.getTime() - org.createdAt.getTime();
    const mine = people.filter((p) => p.orgId === org.id);
    const [ch] = await db.select({ n: sql<number>`count(*)::int` }).from(channels).where(eq(channels.orgId, org.id));
    const [ps] = await db.select({ n: sql<number>`count(*)::int` }).from(posts).where(and(eq(posts.orgId, org.id), sql`${posts.scheduledAt} is not null`));
    for (const p of mine) {
      if (age < 2 * DAY && (await send(db, mailer, o.appUrl, p, 'welcome', 'welcome'))) sent.welcome++;
      if (age >= DAY && (ch?.n ?? 0) === 0 && (await send(db, mailer, o.appUrl, p, 'connect_channel', 'connect_channel'))) sent.connect_channel++;
      if (age >= 3 * DAY && (ps?.n ?? 0) === 0 && (await send(db, mailer, o.appUrl, p, 'first_post', 'first_post'))) sent.first_post++;
    }
  }
  // Trial reminders: 3 days before the end, and once just after it ends (only if still unpaid).
  const trials = await db
    .select({ id: organizations.id, trialEndsAt: organizations.trialEndsAt })
    .from(organizations)
    .where(and(gte(organizations.trialEndsAt, new Date(now.getTime() - 2 * DAY)), lte(organizations.trialEndsAt, new Date(now.getTime() + 3 * DAY))));
  const trialPeople = await owners(db, trials.map((t) => t.id));
  for (const t of trials) {
    if (!t.trialEndsAt || (await hasPaidPlan(db, t.id))) continue;
    const kind: LifecycleKind = t.trialEndsAt > now ? 'trial_ending' : 'trial_ended';
    for (const p of trialPeople.filter((x) => x.orgId === t.id)) {
      if (await send(db, mailer, o.appUrl, p, kind, `${kind}:${t.id}`)) sent[kind]++;
    }
  }
  return sent;
}
