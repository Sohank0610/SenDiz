import { costVsRevenue, deadLetters, FLAG_KEYS, listFlags, publishingHealth, revenueMetrics, searchOrgs } from '@sendiz/db';
import { webhookEvents } from '@sendiz/db/schema';
import { desc, isNotNull } from '@sendiz/db/orm';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@sendiz/ui';
import Link from 'next/link';
import { db } from '@/lib/db';
import { FlagToggle, ReplayButton, RetryButton } from './admin-controls';

const pct = (v: number | null) => (v === null ? '–' : `${(v * 100).toFixed(1)}%`);
const inr = (m: number) => `₹${new Intl.NumberFormat('en-IN').format(Math.round(m / 100))}`;
const usd = (m: number) => `$${new Intl.NumberFormat('en-US').format(Math.round(m / 100))}`;

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const [m, cost, health, dead, flags, found, rejected] = await Promise.all([
    revenueMetrics(db()),
    costVsRevenue(db()),
    publishingHealth(db()),
    deadLetters(db(), 30),
    listFlags(db()),
    q && q.trim().length >= 2 ? searchOrgs(db(), q.slice(0, 100)) : Promise.resolve(null),
    db().select().from(webhookEvents).where(isNotNull(webhookEvents.error)).orderBy(desc(webhookEvents.receivedAt)).limit(20),
  ]);
  const kpis: [string, string][] = [
    ['MRR (INR)', inr(m.mrr.INR)], ['MRR (USD)', usd(m.mrr.USD)], ['ARR (INR)', inr(m.arr.INR)], ['ARR (USD)', usd(m.arr.USD)],
    ['Active subscriptions', String(m.activeSubscriptions)], ['Churn, 30 days', pct(m.churn30d)], ['Trial to paid, 90 days', pct(m.trialToPaid90d)], ['Activation, 30 days', pct(m.activation30d)],
  ];
  return (
    <div className="grid gap-6">
      <form className="flex gap-2" action="/admin">
        <Input name="q" defaultValue={q} placeholder="Search orgs by name, slug or owner email" aria-label="Search organizations" className="max-w-md" />
      </form>
      {found && (
        <Card><CardContent className="pt-6">
          {found.length === 0 ? <p className="text-sm text-muted-foreground">No organizations found.</p> : (
            <ul className="divide-y text-sm">{found.map((o) => <li key={o.id} className="flex justify-between py-2"><Link className="text-primary hover:underline" href={`/admin/orgs/${o.id}`}>{o.name}</Link><span className="text-muted-foreground">{o.plan} · {o.country}</span></li>)}</ul>
          )}
        </CardContent></Card>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(([l, v]) => <Card key={l} className="p-4"><p className="font-display-tight text-xl text-primary">{v}</p><p className="text-xs text-muted-foreground">{l}</p></Card>)}
      </div>
      <Card>
        <CardHeader><CardTitle>Cost vs revenue, 30 days (flag above 30%)</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-normal">Org</th><th className="font-normal">Plan</th><th className="text-right font-normal">Cost (USD)</th><th className="text-right font-normal">Revenue (USD)</th><th className="text-right font-normal">Ratio</th></tr></thead>
            <tbody className="divide-y">{cost.slice(0, 50).map((c) => (
              <tr key={c.orgId} className={c.flagged ? 'text-coral' : ''}><td className="py-1.5"><Link href={`/admin/orgs/${c.orgId}`} className="hover:underline">{c.name}</Link></td><td>{c.plan}</td><td className="text-right">{c.costUsd.toFixed(2)}</td><td className="text-right">{c.revenueUsd.toFixed(2)}</td><td className="text-right">{Number.isFinite(c.ratio) ? pct(c.ratio) : 'no revenue'}</td></tr>
            ))}</tbody>
          </table>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Publishing health, 7 days</CardTitle></CardHeader>
          <CardContent>
            <table className="w-full text-sm"><tbody className="divide-y">{health.map((h) => (
              <tr key={h.platform} className={h.failureRate > 0.02 ? 'text-coral' : ''}><td className="py-1.5">{h.platform}</td><td className="text-right">{h.published} ok</td><td className="text-right">{h.failed} failed</td><td className="text-right">{pct(h.failureRate)}</td></tr>
            ))}</tbody></table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Feature flags (Wave B platforms)</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">Switch a platform on only after its app review has passed. ENABLED_WAVE_B in the environment also turns platforms on.</p>
            <ul className="divide-y text-sm">{FLAG_KEYS.map((k) => {
              const f = flags.find((x) => x.key === k && !x.orgId);
              return <li key={k} className="flex items-center justify-between py-1.5"><span>{k}</span><FlagToggle flagKey={k} enabled={!!f?.enabled} /></li>;
            })}</ul>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Rejected payment webhooks</CardTitle></CardHeader>
        <CardContent>
          {rejected.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
            <ul className="divide-y text-sm">{rejected.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{w.provider} · {w.eventId} · <span className="text-coral">{w.error}</span></span><ReplayButton id={w.id} /></li>
            ))}</ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Dead letters</CardTitle></CardHeader>
        <CardContent>
          {dead.length === 0 ? <p className="text-sm text-muted-foreground">No failed posts.</p> : (
            <ul className="divide-y text-sm">{dead.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><span className="text-primary">{d.platform}</span> · {d.code ?? 'failed'} · {d.message?.slice(0, 90)}</span><RetryButton targetId={d.id} /></li>
            ))}</ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
