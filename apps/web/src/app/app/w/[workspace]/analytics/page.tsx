import { bestTimes, workspaceDashboard } from '@sendiz/db';
import { reports } from '@sendiz/db/schema';
import { desc, eq } from '@sendiz/db/orm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from '@sendiz/ui';
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { loadWorkspace } from '@/lib/workspace';
import { PlatformIcon } from '@/components/workspace/platform-icon';

export const metadata = { title: 'Analytics' };

const RANGES = { '7': 7, '30': 30, '90': 90 } as const;

export default async function AnalyticsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ days?: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const sp = await searchParams;
  const { ws } = await loadWorkspace(user.id, workspace);
  const days = RANGES[(sp.days ?? '30') as keyof typeof RANGES] ?? 30;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const [d, best, reps] = await Promise.all([
    workspaceDashboard(db(), ws.id, from, to, ws.timezone),
    bestTimes(db(), ws.id, ws.timezone),
    db().select().from(reports).where(eq(reports.workspaceId, ws.id)).orderBy(desc(reports.periodStart)).limit(12),
  ]);
  const num = new Intl.NumberFormat('en-IN');
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' });
  const maxDay = Math.max(1, ...d.daily.map((x) => x.engagements));
  const kpis: [string, string][] = [
    ['Posts published', num.format(d.published)],
    ['Impressions', num.format(d.impressions)],
    ['Engagements', num.format(d.engagements)],
    ['Engagement rate', d.engagementRate === null ? '–' : `${(d.engagementRate * 100).toFixed(1)}%`],
  ];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Results update every 6 hours for 30 days after each post.</p>
        <nav className="flex gap-1" aria-label="Date range">
          {Object.keys(RANGES).map((k) => (
            <Link key={k} href={`?days=${k}`} aria-current={String(days) === k ? 'page' : undefined} className={`rounded-md px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] ${String(days) === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-primary'}`}>
              {k} days
            </Link>
          ))}
        </nav>
      </div>

      {d.published === 0 ? (
        <EmptyState title="No results yet" description="Once posts are published, their reach and engagement show up here." action={<Link className="text-primary underline" href={`/app/w/${ws.slug}/compose`}>Write a post</Link>} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {kpis.map(([label, value]) => (
              <Card key={label} className="p-5">
                <p className="font-display-tight text-2xl text-primary">{value}</p>
                <p className="mt-1 text-sm text-muted-foreground">{label}</p>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader><CardTitle>Engagement by day</CardTitle></CardHeader>
            <CardContent>
              <div className="flex h-40 items-end gap-1" role="img" aria-label="Daily engagements bar chart">
                {d.daily.map((x) => (
                  <div key={x.day} className="group relative flex-1">
                    <div className="w-full rounded-t-sm bg-gradient-to-t from-cyan/40 to-cyan" style={{ height: `${Math.max(4, (x.engagements / maxDay) * 150)}px` }} title={`${x.day}: ${num.format(x.engagements)} engagements, ${x.posts} posts`} />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>By platform</CardTitle></CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-normal">Platform</th><th className="py-1 text-right font-normal">Posts</th><th className="py-1 text-right font-normal">Impressions</th><th className="py-1 text-right font-normal">Engagements</th></tr></thead>
                  <tbody className="divide-y">
                    {d.byPlatform.map((p) => (
                      <tr key={p.platform}><td className="flex items-center gap-2 py-2"><PlatformIcon platform={p.platform} /> {p.platform}</td><td className="text-right">{p.posts}</td><td className="text-right">{num.format(p.impressions)}</td><td className="text-right">{num.format(p.engagements)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Best time to post</CardTitle>
                <CardDescription>From your own results, in {ws.timezone}.</CardDescription>
              </CardHeader>
              <CardContent>
                {best ? (
                  <ol className="flex flex-col gap-2 text-sm">
                    {best.map((b) => (
                      <li key={`${b.weekday}-${b.hour}`} className="flex justify-between"><span>{weekday.format(new Date(Date.UTC(2023, 0, 1 + b.weekday, 12)))} {String(b.hour).padStart(2, '0')}:00</span><span className="text-muted-foreground">{b.avgEngagements} avg engagements · {b.posts} posts</span></li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-sm text-muted-foreground">This appears after 20 published posts with results.</p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader><CardTitle>Top posts</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {d.topPosts.map((p) => (
                  <li key={p.targetId} className="flex items-center gap-3 py-2">
                    <PlatformIcon platform={p.platform} />
                    <span className="min-w-0 flex-1 truncate">{p.text}</span>
                    <span className="shrink-0 text-muted-foreground">{num.format(p.engagements)} engagements</span>
                    {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">View</a>}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Monthly reports</CardTitle>
          <CardDescription>A PDF for each month arrives on the 1st. White-label on the Agency plan.</CardDescription>
        </CardHeader>
        <CardContent>
          {reps.length === 0 ? <p className="text-sm text-muted-foreground">Your first report arrives on the 1st of next month.</p> : (
            <ul className="divide-y text-sm">
              {reps.map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2"><span>{r.periodStart} to {r.periodEnd}</span>{r.pdfPath && <a className="text-primary hover:underline" href={`/api/reports/${r.id}`}>Download PDF</a>}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
