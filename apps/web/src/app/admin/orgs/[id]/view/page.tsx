import { orgSnapshot, validViewAs } from '@sendiz/db';
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle } from '@sendiz/ui';
import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/admin';
import { db } from '@/lib/db';
import { EndViewAs } from '../../../admin-controls';

/** Read-only support view: renders the org's data with no write controls at all. */
export default async function ViewAs({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  const { t } = await searchParams;
  const session = t ? await validViewAs(db(), admin.id, t) : null;
  if (!session || session.orgId !== id) notFound();
  const s = await orgSnapshot(db(), id);
  return (
    <div className="grid gap-6">
      <Alert tone="warning">Read-only view, logged as “{session.reason}”. Ends {session.expiresAt.toISOString().slice(11, 16)} UTC. Nothing here can publish, approve or change data.</Alert>
      <div className="flex justify-end"><EndViewAs orgId={id} sessionId={session.id} /></div>
      <Card><CardHeader><CardTitle>Channels</CardTitle></CardHeader><CardContent><ul className="divide-y text-sm">{s.channels.map((c) => <li key={c.id} className="flex justify-between py-1.5"><span>{c.platform} · {c.name}</span><Badge tone={c.status === 'connected' ? 'success' : 'warning'}>{c.status}</Badge></li>)}</ul></CardContent></Card>
      <Card><CardHeader><CardTitle>Recent posts</CardTitle></CardHeader><CardContent><ul className="divide-y text-sm">{s.posts.map((p) => <li key={p.id} className="flex justify-between gap-3 py-1.5"><span className="truncate">{p.text}</span><span className="shrink-0 text-muted-foreground">{p.status}{p.scheduledAt ? ` · ${p.scheduledAt.toISOString().slice(0, 16)}` : ''}</span></li>)}</ul></CardContent></Card>
    </div>
  );
}
