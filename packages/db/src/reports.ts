/**
 * Monthly report on the 1st (spec Phase 5 step 5). One report per workspace per month
 * (unique index), white-label on Agency, in the workspace language, stored in object storage.
 */
import { PLANS } from '@sendiz/billing';
import { renderReportPdf } from '@sendiz/billing/report';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { bestTimes, workspaceDashboard } from './analytics';
import type { DB } from './client';
import { orgPlan } from './metering';
import { organizations, posts, reports, workspaces } from './schema';

export interface ReportDeps {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

/** Calendar month containing `d` in `tz`, as UTC instants plus YYYY-MM-DD labels. */
export function previousMonth(now: Date, tz: string): { from: Date; to: Date; startDate: string; endDate: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(now);
  let y = Number(parts.find((p) => p.type === 'year')!.value);
  let m = Number(parts.find((p) => p.type === 'month')!.value) - 1; // previous month, 1-based
  if (m === 0) {
    m = 12;
    y--;
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = (v: number) => String(v).padStart(2, '0');
  const startDate = `${y}-${pad(m)}-01`;
  const endDate = `${y}-${pad(m)}-${pad(lastDay)}`;
  return { from: zonedMidnight(startDate, tz), to: zonedMidnight(nextDay(endDate), tz), startDate, endDate };
}

function nextDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

/** UTC instant of 00:00 local time on `date` in `tz` (DST-safe: probe the offset at that instant). */
export function zonedMidnight(date: string, tz: string): Date {
  const guess = new Date(`${date}T00:00:00Z`);
  const offset = (at: Date) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - at.getTime();
  };
  const first = new Date(guess.getTime() - offset(guess));
  return new Date(guess.getTime() - offset(first));
}

export async function generateMonthlyReport(db: DB, workspaceId: string, now: Date, deps: ReportDeps): Promise<'created' | 'exists' | 'empty'> {
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!ws) return 'empty';
  const period = previousMonth(now, ws.timezone);
  const [existing] = await db.select({ id: reports.id }).from(reports).where(and(eq(reports.workspaceId, ws.id), eq(reports.periodStart, period.startDate)));
  if (existing) return 'exists';
  const dash = await workspaceDashboard(db, ws.id, period.from, period.to, ws.timezone);
  if (dash.published === 0 && dash.failed === 0) return 'empty';
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ws.orgId));
  const { plan } = await orgPlan(db, ws.orgId, now);
  const whiteLabel = PLANS[plan].whiteLabel;
  const label = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const { bytes } = await renderReportPdf(
    {
      brandName: whiteLabel ? (org?.name ?? ws.name) : ws.name,
      workspaceName: ws.name,
      periodLabel: `${label.format(new Date(`${period.startDate}T12:00:00Z`))} – ${label.format(new Date(`${period.endDate}T12:00:00Z`))}`,
      language: ws.primaryLanguage,
      published: dash.published,
      failed: dash.failed,
      impressions: dash.impressions,
      engagements: dash.engagements,
      engagementRate: dash.engagementRate,
      byPlatform: dash.byPlatform,
      topPosts: dash.topPosts.map((p) => ({ platform: p.platform, text: p.text, engagements: p.engagements, impressions: p.impressions })),
      bestTimes: await bestTimes(db, ws.id, ws.timezone),
    },
    { whiteLabel, brandColor: ws.brandColor },
  );
  const key = `reports/${ws.orgId}/${ws.id}/${period.startDate}.pdf`;
  await deps.put(key, bytes, 'application/pdf');
  const inserted = await db
    .insert(reports)
    .values({ orgId: ws.orgId, workspaceId: ws.id, periodStart: period.startDate, periodEnd: period.endDate, pdfPath: key, whiteLabel, language: ws.primaryLanguage })
    .onConflictDoNothing()
    .returning({ id: reports.id });
  return inserted.length ? 'created' : 'exists';
}

/** Worker job (hourly): on the 1st (in each workspace's zone) build last month's reports. */
export async function runMonthlyReports(db: DB, now: Date, deps: ReportDeps): Promise<number> {
  const active = await db
    .selectDistinct({ id: workspaces.id, tz: workspaces.timezone })
    .from(workspaces)
    .innerJoin(posts, eq(posts.workspaceId, workspaces.id))
    .where(and(isNotNull(posts.scheduledAt), sql`${workspaces.suspendedAt} is null`));
  let created = 0;
  for (const w of active) {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: w.tz, day: 'numeric' }).format(now);
    if (day !== '1') continue;
    try {
      if ((await generateMonthlyReport(db, w.id, now, deps)) === 'created') created++;
    } catch (e) {
      console.error('monthly report failed', w.id, (e as Error).message);
    }
  }
  return created;
}
