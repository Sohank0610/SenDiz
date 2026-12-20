import { withUser } from '@sendiz/db';
import { notifications } from '@sendiz/db/schema';
import { desc, eq } from '@sendiz/db/orm';
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from '@sendiz/ui';
import { Bell } from 'lucide-react';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { MarkAllRead } from './mark-all-read';

export const metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  const user = await requireUser();
  const rows = await withUser(db(), user.id, (tx) => tx.select().from(notifications).where(eq(notifications.userId, user.id)).orderBy(desc(notifications.createdAt)).limit(100));
  return (
    <Card className="max-w-3xl">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-lg">Notifications</CardTitle>
        {rows.some((r) => !r.readAt) && <MarkAllRead />}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <EmptyState icon={<Bell className="size-8" />} title="All quiet" description="Failed posts and channels that need attention show up here." />
        ) : (
          <ul className="divide-y rounded-md border">
            {rows.map((n) => {
              const p = n.payload as { title?: string; body?: string; actionUrl?: string };
              // Only same-site links are rendered (the payload is server-written, but stay strict).
              const href = p.actionUrl && p.actionUrl.startsWith(process.env.APP_URL ?? 'https://sendiz.app') ? p.actionUrl.slice((process.env.APP_URL ?? '').length) || '/app' : null;
              return (
                <li key={n.id} className={`grid gap-1 px-4 py-3 text-sm ${n.readAt ? '' : 'bg-accent/40'}`}>
                  <span className="font-medium">{p.title ?? n.kind}</span>
                  {p.body && <span className="text-muted-foreground">{p.body}</span>}
                  <span className="flex gap-3 text-xs text-muted-foreground">
                    {n.createdAt.toUTCString()}
                    {href && <a className="text-primary hover:underline" href={href}>Open</a>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
