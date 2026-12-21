import { recentSecurityAlerts, securityCounters } from '@sendiz/db';
import { auditLogs } from '@sendiz/db/schema';
import { desc, inArray } from '@sendiz/db/orm';
import { Card, CardContent, CardHeader, CardTitle } from '@sendiz/ui';
import { db } from '@/lib/db';
import { AckButton } from '../admin-controls';

export const metadata = { title: 'Security · Admin' };

const COUNTERS: [string, string][] = [
  ['auth.login', 'Sign-ins'],
  ['auth.login_failed', 'Failed sign-ins'],
  ['auth.locked_out', 'Lockouts'],
  ['authz.denied', 'Access denied'],
  ['webhook.signature_failed', 'Bad webhook signatures'],
  ['privacy.export', 'Data exports'],
  ['security.rls_denied', 'RLS errors'],
  ['admin.impersonation_started', 'Admin view-as sessions'],
];

const SENSITIVE = ['auth.locked_out', 'authz.denied', 'webhook.signature_failed', 'privacy.export', 'security.rls_denied', 'admin.impersonation_started', 'admin.plan_override', 'admin.refund', 'privacy.org_deletion_requested', 'privacy.org_purged', 'privacy.account_purged', 'privacy.meta_data_deleted'];

/** Admin security dashboard (spec B9): alerts raised by the worker plus the last day's signals. */
export default async function AdminSecurity() {
  const [alerts, counters, events] = await Promise.all([
    recentSecurityAlerts(db(), 100),
    securityCounters(db()),
    db().select().from(auditLogs).where(inArray(auditLogs.action, SENSITIVE)).orderBy(desc(auditLogs.createdAt)).limit(50),
  ]);
  const open = alerts.filter((a) => !a.acknowledgedAt);
  return (
    <div className="grid gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {COUNTERS.map(([k, label]) => (
          <Card key={k} className="p-4">
            <p className={`font-display-tight text-xl ${k === 'security.rls_denied' && counters[k] ? 'text-coral' : 'text-primary'}`}>{counters[k] ?? 0}</p>
            <p className="text-xs text-muted-foreground">{label}, 24 hours</p>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader><CardTitle>Alerts ({open.length} open)</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No alerts yet. The worker checks every 5 minutes for brute force, new-country sign-ins, mass exports, scanning, webhook signature failures, spend spikes, publish failures above 2% and RLS errors.</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-normal">When (UTC)</th><th className="font-normal">Severity</th><th className="font-normal">Alert</th><th className="font-normal" /></tr></thead>
              <tbody className="divide-y">
                {alerts.map((a) => (
                  <tr key={a.id} className={a.acknowledgedAt ? 'text-muted-foreground' : a.severity === 'critical' ? 'text-coral' : ''}>
                    <td className="whitespace-nowrap py-1.5">{a.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</td>
                    <td>{a.severity}</td>
                    <td>{a.summary}</td>
                    <td className="text-right">{a.acknowledgedAt ? 'acknowledged' : <AckButton id={a.id} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Recent sensitive events</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <tbody className="divide-y">
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap py-1.5">{e.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</td>
                  <td>{e.action}</td>
                  <td className="text-muted-foreground">{e.orgId ? `org ${e.orgId.slice(0, 8)}` : ''}</td>
                  <td className="text-muted-foreground">{e.ipHash ? `ip ${e.ipHash.slice(0, 8)}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">Incident steps (CERT-In within 6 hours, DPDP Board, GDPR within 72 hours) are in SECURITY.md.</p>
    </div>
  );
}
