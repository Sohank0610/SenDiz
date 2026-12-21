/**
 * Security alerts (spec B9 "Detect and respond"). The worker runs detectSecurityAlerts every
 * 5 minutes; each finding is stored once per kind + key + window (dedupe_key) and sent to platform
 * admins by email and to Sentry. The admin security dashboard reads the same table.
 */
import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { DB } from './client';
import { captureMessage } from './monitoring';
import { escapeHtml, type Mailer } from './notify';
import { auditLogs, platformAdmins, postTargets, profiles, securityAlerts, usageEvents } from './schema';

export type SecurityAlertKind =
  | 'brute_force'
  | 'new_country_login'
  | 'mass_export'
  | 'scanning'
  | 'webhook_signature_failures'
  | 'spend_spike'
  | 'publish_failure_rate'
  | 'rls_errors';

export interface Finding {
  kind: SecurityAlertKind;
  severity: 'info' | 'warning' | 'critical';
  key: string;
  summary: string;
  details?: Record<string, unknown>;
  orgId?: string | null;
}

/** Thresholds; conservative so a quiet launch doesn't page anyone for nothing. */
export const THRESHOLDS = {
  loginFailures15m: 25,
  exportsPerOrgHour: 3,
  denialsPerIp10m: 20,
  webhookFailures15m: 5,
  spendMultiplier: 3,
  spendFloorMicros: 2_000_000, // US$2 in an hour before a spike counts
  publishFailureRate: 0.02,
  publishMinSample: 20,
};

const MIN = 60_000;
const bucket = (now: Date, minutes: number) => Math.floor(now.getTime() / (minutes * MIN));

export async function detectSecurityAlerts(db: DB, now: Date): Promise<Finding[]> {
  const out: Finding[] = [];
  const since = (m: number) => new Date(now.getTime() - m * MIN);
  const count = async (actions: string[], minutes: number) =>
    (await db.select({ n: sql<number>`count(*)::int` }).from(auditLogs).where(and(inArray(auditLogs.action, actions), gte(auditLogs.createdAt, since(minutes)))))[0]!.n;

  // Brute force: many failed sign-ins, or any account lockout.
  const failures = await count(['auth.login_failed'], 15);
  const lockouts = await count(['auth.locked_out'], 15);
  if (failures >= THRESHOLDS.loginFailures15m || lockouts > 0) {
    out.push({ kind: 'brute_force', severity: failures >= THRESHOLDS.loginFailures15m ? 'critical' : 'warning', key: `${bucket(now, 15)}`, summary: `${failures} failed sign-ins and ${lockouts} lockouts in 15 minutes`, details: { failures, lockouts } });
  }

  // New-country sign-ins: a country never seen for that person in the previous 90 days.
  const logins = await db
    .select({ userId: auditLogs.actorUserId, meta: auditLogs.meta, at: auditLogs.createdAt })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'auth.login'), gte(auditLogs.createdAt, since(10))));
  for (const l of logins) {
    const country = (l.meta as { country?: string | null })?.country;
    if (!l.userId || !country) continue;
    const seen = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorUserId, l.userId), eq(auditLogs.action, 'auth.login'), lt(auditLogs.createdAt, l.at), gte(auditLogs.createdAt, new Date(l.at.getTime() - 90 * 1440 * MIN)), sql`${auditLogs.meta}->>'country' = ${country}`));
    const any = await db.select({ n: sql<number>`count(*)::int` }).from(auditLogs).where(and(eq(auditLogs.actorUserId, l.userId), eq(auditLogs.action, 'auth.login'), lt(auditLogs.createdAt, l.at)));
    if (seen[0]!.n === 0 && any[0]!.n > 0) {
      out.push({ kind: 'new_country_login', severity: 'warning', key: `${l.userId}:${country}:${l.at.toISOString().slice(0, 10)}`, summary: `Sign-in from a new country (${country})`, details: { userId: l.userId, country } });
    }
  }

  // Mass export: more than a few full exports of one organization in an hour.
  const exports = await db
    .select({ orgId: auditLogs.orgId, n: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'privacy.export'), gte(auditLogs.createdAt, since(60))))
    .groupBy(auditLogs.orgId);
  for (const e of exports) {
    if (e.orgId && e.n >= THRESHOLDS.exportsPerOrgHour) out.push({ kind: 'mass_export', severity: 'warning', key: `${e.orgId}:${bucket(now, 60)}`, summary: `${e.n} data exports of one organization in an hour`, orgId: e.orgId, details: { exports: e.n } });
  }

  // Scanning: bursts of access-denied responses from one address.
  const denials = await db
    .select({ ip: auditLogs.ipHash, n: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'authz.denied'), gte(auditLogs.createdAt, since(10))))
    .groupBy(auditLogs.ipHash);
  for (const d of denials) {
    if (d.ip && d.n >= THRESHOLDS.denialsPerIp10m) out.push({ kind: 'scanning', severity: 'warning', key: `${d.ip}:${bucket(now, 10)}`, summary: `${d.n} denied requests from one address in 10 minutes`, details: { ipHash: d.ip, denials: d.n } });
  }

  // Webhook signature failures (Razorpay, Paddle, WhatsApp, Telegram, Meta).
  const hooks = await count(['webhook.signature_failed'], 15);
  if (hooks >= THRESHOLDS.webhookFailures15m) out.push({ kind: 'webhook_signature_failures', severity: 'critical', key: `${bucket(now, 15)}`, summary: `${hooks} webhook signature failures in 15 minutes`, details: { failures: hooks } });

  // AI / X spend spike: last hour vs the hourly average of the previous 7 days.
  const spend = async (from: Date, to: Date) =>
    (await db
      .select({ c: sql<number>`coalesce(sum(${usageEvents.costMicrosUsd}),0)::bigint`.mapWith(Number) })
      .from(usageEvents)
      .where(and(inArray(usageEvents.kind, ['ai_credit', 'x_credit']), gte(usageEvents.createdAt, from), lt(usageEvents.createdAt, to))))[0]!.c;
  const lastHour = await spend(since(60), now);
  const baseline = (await spend(since(60 * 24 * 7 + 60), since(60))) / (24 * 7);
  if (lastHour >= THRESHOLDS.spendFloorMicros && lastHour > baseline * THRESHOLDS.spendMultiplier) {
    out.push({ kind: 'spend_spike', severity: 'warning', key: `${bucket(now, 60)}`, summary: `AI/X spend US$${(lastHour / 1e6).toFixed(2)} in the last hour (usual ${(baseline / 1e6).toFixed(2)})`, details: { lastHourMicros: lastHour, baselineMicros: Math.round(baseline) } });
  }

  // Publish failure rate over 2% in 15 minutes.
  const [pub] = await db
    .select({
      ok: sql<number>`count(*) filter (where ${postTargets.status} = 'published' and ${postTargets.publishedAt} >= ${since(15)})::int`,
      bad: sql<number>`count(*) filter (where ${postTargets.status} = 'failed' and ${postTargets.publishStartedAt} >= ${since(15)})::int`,
    })
    .from(postTargets)
    .where(gte(sql`coalesce(${postTargets.publishedAt}, ${postTargets.publishStartedAt})`, since(15)));
  const total = (pub?.ok ?? 0) + (pub?.bad ?? 0);
  if (total >= THRESHOLDS.publishMinSample && (pub!.bad / total) > THRESHOLDS.publishFailureRate) {
    out.push({ kind: 'publish_failure_rate', severity: 'critical', key: `${bucket(now, 15)}`, summary: `${pub!.bad} of ${total} publishes failed in 15 minutes (${((pub!.bad / total) * 100).toFixed(1)}%)`, details: { failed: pub!.bad, total } });
  }

  // Row-level-security errors: the database refused a query the app made on someone's behalf.
  const rls = await count(['security.rls_denied'], 15);
  if (rls > 0) out.push({ kind: 'rls_errors', severity: 'critical', key: `${bucket(now, 15)}`, summary: `${rls} row-level-security errors in 15 minutes`, details: { errors: rls } });

  return out.map((f) => ({ ...f, key: `${f.kind}:${f.key}` }));
}

/** Store new findings and notify platform admins. Returns how many were new. */
export async function runSecurityAlerts(db: DB, now: Date, deps: { mailer?: Mailer; appUrl: string; fetch?: typeof fetch }): Promise<number> {
  const findings = await detectSecurityAlerts(db, now);
  let fresh = 0;
  for (const f of findings) {
    const [row] = await db
      .insert(securityAlerts)
      .values({ kind: f.kind, severity: f.severity, dedupeKey: f.key, summary: f.summary, details: f.details ?? {}, orgId: f.orgId ?? null, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: securityAlerts.id });
    if (!row) continue;
    fresh++;
    await captureMessage(`[security] ${f.summary}`, { service: 'worker', level: f.severity === 'critical' ? 'error' : 'warning', tags: { alert: f.kind } }, deps.fetch);
    if (deps.mailer) {
      const admins = await db.select({ email: profiles.email }).from(platformAdmins).innerJoin(profiles, eq(profiles.userId, platformAdmins.userId));
      const url = `${deps.appUrl.replace(/\/$/, '')}/admin/security`;
      for (const a of admins) {
        await deps.mailer({
          to: a.email,
          subject: `[SenDiz ${f.severity}] ${f.summary}`,
          text: `${f.summary}\n\nOpen the security dashboard: ${url}\n\nRunbook: SECURITY.md (incident response).`,
          html: `<p>${escapeHtml(f.summary)}</p><p><a href="${escapeHtml(url)}">Open the security dashboard</a></p><p>Runbook: SECURITY.md (incident response).</p>`,
        }).catch((e: Error) => console.error('security alert email failed', e.message));
      }
    }
  }
  return fresh;
}

export async function recentSecurityAlerts(db: DB, limit = 100) {
  return db.select().from(securityAlerts).orderBy(desc(securityAlerts.createdAt)).limit(limit);
}

export async function acknowledgeSecurityAlert(db: DB, id: string, userId: string) {
  const r = await db.update(securityAlerts).set({ acknowledgedAt: new Date(), acknowledgedBy: userId }).where(and(eq(securityAlerts.id, id), isNull(securityAlerts.acknowledgedAt))).returning({ id: securityAlerts.id });
  return r.length > 0;
}

/** Counters for the dashboard header (last 24 hours). */
export async function securityCounters(db: DB, now = new Date()) {
  const day = new Date(now.getTime() - 1440 * MIN);
  const rows = await db
    .select({ action: auditLogs.action, n: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(inArray(auditLogs.action, ['auth.login', 'auth.login_failed', 'auth.locked_out', 'authz.denied', 'webhook.signature_failed', 'privacy.export', 'security.rls_denied', 'admin.impersonation_started']), gte(auditLogs.createdAt, day)))
    .groupBy(auditLogs.action);
  return Object.fromEntries(rows.map((r) => [r.action, r.n])) as Record<string, number>;
}
