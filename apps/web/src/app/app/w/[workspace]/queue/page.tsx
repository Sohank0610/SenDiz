import { withUser } from '@sendiz/db';
import { channels, posts, postTargets, reviewers } from '@sendiz/db/schema';
import { BulkApproval } from '@/components/approvals/bulk-approval';
import { and, asc, desc, eq, inArray } from '@sendiz/db/orm';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState } from '@sendiz/ui';
import { format, toZonedTime } from 'date-fns-tz';
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { loadWorkspace } from '@/lib/workspace';
import { PlatformIcon } from '@/components/workspace/platform-icon';
import { RepostButton } from '@/components/workspace/repost-button';

export const metadata = { title: 'Queue' };

export default async function QueuePage({ params }: { params: Promise<{ workspace: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const { ws, access } = await loadWorkspace(user.id, workspace);
  const rows = await withUser(db(), user.id, (tx) =>
    tx
      .select({ t: postTargets, p: posts, c: { name: channels.displayName, platform: channels.platform } })
      .from(postTargets)
      .innerJoin(posts, eq(posts.id, postTargets.postId))
      .innerJoin(channels, eq(channels.id, postTargets.channelId))
      .where(and(eq(posts.workspaceId, ws.id), inArray(postTargets.status, ['scheduled', 'publishing', 'failed'])))
      .orderBy(asc(postTargets.scheduledAt))
      .limit(200),
  );
  const recent = await withUser(db(), user.id, (tx) =>
    tx
      .select({ t: postTargets, c: { name: channels.displayName, platform: channels.platform }, text: posts.baseText, postStatus: posts.status })
      .from(postTargets)
      .innerJoin(posts, eq(posts.id, postTargets.postId))
      .innerJoin(channels, eq(channels.id, postTargets.channelId))
      .where(and(eq(posts.workspaceId, ws.id), eq(postTargets.status, 'published')))
      .orderBy(desc(postTargets.publishedAt))
      .limit(20),
  );
  const waiting = await withUser(db(), user.id, (tx) =>
    tx
      .select({ id: posts.id, text: posts.baseText, status: posts.status, scheduledAt: posts.scheduledAt })
      .from(posts)
      .where(and(eq(posts.workspaceId, ws.id), inArray(posts.status, ['draft', 'in_review', 'client_review', 'changes_requested', 'approved'])))
      .orderBy(desc(posts.updatedAt))
      .limit(100),
  );
  const rvs = access.workspaceRole === 'manager' ? await db().select().from(reviewers).where(eq(reviewers.workspaceId, ws.id)) : [];
  const when = (d: Date | null) => (d ? format(toZonedTime(d, ws.timezone), 'EEE d MMM, HH:mm', { timeZone: ws.timezone }) : '—');
  const failed = rows.filter((r) => r.t.status === 'failed');
  const upcoming = rows.filter((r) => r.t.status !== 'failed');
  const Row = ({ r }: { r: (typeof rows)[number] }) => (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
      <span className="flex min-w-0 items-center gap-2">
        <PlatformIcon platform={r.c.platform} />
        <span className="w-32 shrink-0 text-muted-foreground">{when(r.t.nextAttemptAt ?? r.t.scheduledAt)}</span>
        <span className="truncate">{r.t.text || r.p.baseText}</span>
      </span>
      <span className="flex items-center gap-2">
        {r.t.status === 'failed' ? <Badge tone="danger">{r.t.lastErrorCode ?? 'failed'}</Badge> : r.t.attempts > 0 && r.t.status === 'scheduled' ? <Badge tone="warning">retry {r.t.attempts}</Badge> : <Badge>{r.t.status}</Badge>}
        <Button asChild size="sm" variant={r.t.status === 'failed' ? 'default' : 'ghost'}>
          <Link href={`/app/w/${ws.slug}/compose/${r.p.id}${r.t.status === 'failed' ? `?retry=${r.t.id}` : ''}`}>{r.t.status === 'failed' ? 'Fix and retry' : 'Edit'}</Link>
        </Button>
      </span>
      {r.t.status === 'failed' && r.t.lastErrorMessage && <p className="w-full text-xs text-coral">{r.t.lastErrorMessage}</p>}
    </li>
  );
  return (
    <div className="grid gap-4">
      {failed.length > 0 && (
        <Card className="border-coral/40">
          <CardHeader><CardTitle className="text-base text-coral">Needs attention ({failed.length})</CardTitle></CardHeader>
          <CardContent className="p-0"><ul className="divide-y">{failed.map((r) => <Row key={r.t.id} r={r} />)}</ul></CardContent>
        </Card>
      )}
      {waiting.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Approvals and drafts</CardTitle></CardHeader>
          <CardContent className="p-0 pb-4">
            <BulkApproval
              workspaceId={ws.id}
              slug={ws.slug}
              canSend={access.workspaceRole === 'manager'}
              rows={waiting.map((w) => ({ id: w.id, text: w.text, status: w.status, when: w.scheduledAt ? when(w.scheduledAt) : 'No time yet' }))}
              reviewers={rvs.map((r) => ({ id: r.id, name: r.name, email: !!r.email, waReady: !!r.whatsappE164 && !!r.whatsappConsentAt && !r.whatsappOptOutAt }))}
            />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="text-base">Upcoming</CardTitle></CardHeader>
        <CardContent className="p-0">
          {upcoming.length ? <ul className="divide-y">{upcoming.map((r) => <Row key={r.t.id} r={r} />)}</ul> : <div className="p-4"><EmptyState title="The queue is empty" description="Scheduled posts appear here in publishing order." action={<Button asChild><Link href={`/app/w/${ws.slug}/compose`}>New post</Link></Button>} /></div>}
        </CardContent>
      </Card>
      {recent.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Recently published</CardTitle></CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y">
              {recent.map((r) => (
                <li key={r.t.id} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2"><PlatformIcon platform={r.c.platform} /><span className="w-32 shrink-0 text-muted-foreground">{when(r.t.publishedAt)}</span><span className="truncate">{r.t.text || r.text}</span></span>
                  <span className="flex shrink-0 items-center gap-2">
                    {r.t.externalUrl && <a href={r.t.externalUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">View</a>}
                    {r.postStatus === 'published' && <RepostButton workspaceId={ws.id} slug={ws.slug} postId={r.t.postId} />}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
