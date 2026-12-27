import { portalApprovals, portalCalendar, portalReports } from '@sendiz/db';
import { PLANS } from '@sendiz/billing';
import { organizations } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Label } from '@sendiz/ui';
import { PasswordInput } from '@/components/password-input';
import { formatInTimeZone } from 'date-fns-tz';
import type { Metadata } from 'next';
import { db } from '@/lib/db';
import { portalContext } from '@/lib/portal';

export const metadata: Metadata = { title: 'Client portal', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  invalid: 'This portal link is not valid.',
  expired: 'This portal link has expired. Ask your agency for a new one.',
  password_required: 'Enter the password you were given.',
  password_wrong: 'That password is not right.',
};

export default async function PortalPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ t?: string; error?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await portalContext(slug);

  if (!ctx) {
    // Open form: the token arrives in the link (?t=…) and is exchanged by POST, never stored client-side.
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
        <Card className="p-6">
          <form method="post" action={`/portal/${encodeURIComponent(slug)}/open`} className="flex flex-col gap-4">
            <h1 className="text-sm">Client portal</h1>
            <input type="hidden" name="token" value={sp.t ?? ''} />
            {!sp.t && <p className="text-sm text-muted-foreground">Open the portal from the link your agency sent you.</p>}
            {sp.t && (
              <>
                <Label htmlFor="pw">Password (if you were given one)</Label>
                <PasswordInput id="pw" name="password" autoComplete="off" />
              </>
            )}
            {sp.error && <Alert tone="error">{ERRORS[sp.error] ?? ERRORS.invalid}</Alert>}
            {sp.t && <Button type="submit">Open portal</Button>}
          </form>
        </Card>
      </main>
    );
  }

  const ws = ctx.workspace;
  const now = new Date();
  const [cal, approvals, reps, [org]] = await Promise.all([
    portalCalendar(db(), ws.id, new Date(now.getTime() - 7 * 86_400_000), new Date(now.getTime() + 45 * 86_400_000)),
    portalApprovals(db(), ws.id),
    portalReports(db(), ws.id),
    db().select({ plan: organizations.plan }).from(organizations).where(eq(organizations.id, ws.orgId)),
  ]);
  const whiteLabel = PLANS[(org?.plan ?? 'free') as keyof typeof PLANS]?.whiteLabel ?? false;
  const fmt = (d: Date | null) => (d ? formatInTimeZone(d, ws.timezone, 'EEE d MMM, HH:mm') : '—');

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">Client portal · read only</p>
        <h1 className="text-2xl sm:text-3xl" style={ws.brandColor ? { color: ws.brandColor } : undefined}>{ws.name}</h1>
      </header>
      <Card>
        <CardHeader><CardTitle>Calendar</CardTitle></CardHeader>
        <CardContent>
          {cal.length === 0 ? <p className="text-sm text-muted-foreground">Nothing scheduled in the next 45 days.</p> : (
            <ul className="divide-y text-sm">
              {cal.map((c, i) => (
                <li key={i} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="w-36 shrink-0 text-muted-foreground">{fmt(c.at)}</span>
                  <span className="w-28 shrink-0 text-[11px] uppercase tracking-[0.2em] text-primary">{c.platform}</span>
                  <span className="min-w-0 flex-1 truncate">{c.text || c.base}</span>
                  {c.url ? <a className="text-xs text-primary hover:underline" href={c.url} target="_blank" rel="noopener noreferrer">View</a> : <Badge>{c.status.replace('_', ' ')}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Approvals</CardTitle></CardHeader>
        <CardContent>
          {approvals.length === 0 ? <p className="text-sm text-muted-foreground">No approval requests yet.</p> : (
            <ul className="divide-y text-sm">
              {approvals.map((a, i) => (
                <li key={i} className="flex items-center gap-3 py-2">
                  <span className="w-36 shrink-0 text-muted-foreground">{fmt(a.sentAt)}</span>
                  <span className="min-w-0 flex-1 truncate">{a.text}</span>
                  <Badge tone={a.decision === 'approved' ? 'success' : a.decision === 'changes_requested' ? 'danger' : 'warning'}>{a.decision.replace('_', ' ')}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Reports</CardTitle></CardHeader>
        <CardContent>
          {reps.length === 0 ? <p className="text-sm text-muted-foreground">Monthly reports appear here on the 1st of each month.</p> : (
            <ul className="divide-y text-sm">
              {reps.map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2">
                  <span>{r.periodStart} to {r.periodEnd}</span>
                  {r.pdfPath && <a className="text-primary hover:underline" href={`/portal/${encodeURIComponent(slug)}/reports/${r.id}`}>Download PDF</a>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {!whiteLabel && <p className="text-center text-xs text-muted-foreground">Powered by SenDiz</p>}
    </main>
  );
}
