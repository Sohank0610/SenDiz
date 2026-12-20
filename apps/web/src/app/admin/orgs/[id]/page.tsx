import { PLANS } from '@sendiz/billing';
import { orgDetail } from '@sendiz/db';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@sendiz/ui';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { OrgActions, RefundForm } from '../../admin-controls';

export default async function AdminOrg({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await orgDetail(db(), id);
  if (!d) notFound();
  const money = (m: number, c: string) => (c === 'INR' ? `₹${new Intl.NumberFormat('en-IN').format(m / 100)}` : `$${(m / 100).toFixed(2)}`);
  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl">{d.org.name}</h1>
        <Badge>{d.org.plan}</Badge>
        <span className="text-sm text-muted-foreground">{d.org.country} · {d.org.currency} · trial ends {d.org.trialEndsAt?.toISOString().slice(0, 10) ?? '–'}</span>
      </header>
      <Card><CardHeader><CardTitle>Actions</CardTitle></CardHeader><CardContent><OrgActions orgId={d.org.id} plan={d.org.plan} plans={Object.keys(PLANS)} /></CardContent></Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Members</CardTitle></CardHeader><CardContent><ul className="divide-y text-sm">{d.members.map((m) => <li key={m.userId} className="flex justify-between py-1.5"><span>{m.name ?? m.email}</span><span className="text-muted-foreground">{m.role} · {m.email}</span></li>)}</ul></CardContent></Card>
        <Card><CardHeader><CardTitle>Workspaces</CardTitle></CardHeader><CardContent><ul className="divide-y text-sm">{d.workspaces.map((w) => <li key={w.id} className="flex justify-between py-1.5"><span>{w.name}</span>{w.suspendedAt && <Badge tone="warning">read-only</Badge>}</li>)}</ul></CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle>Subscriptions</CardTitle></CardHeader><CardContent><ul className="divide-y text-sm">{d.subscriptions.map((s) => <li key={s.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{s.provider} · {s.plan} · {s.interval} · {s.kind}</span><span className="text-muted-foreground">{s.status}{s.currentPeriodEnd ? ` · until ${s.currentPeriodEnd.toISOString().slice(0, 10)}` : ''}</span></li>)}</ul></CardContent></Card>
      <Card>
        <CardHeader><CardTitle>Invoices and refunds</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">{d.invoices.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{i.number} · {i.issuedAt.toISOString().slice(0, 10)} · {money(i.totalMinor, i.currency)}</span>
              {i.provider === 'razorpay' ? <RefundForm invoiceId={i.id} max={i.totalMinor} currency={i.currency} /> : <span className="text-xs text-muted-foreground">Refund in Paddle</span>}
            </li>
          ))}</ul>
        </CardContent>
      </Card>
    </div>
  );
}
