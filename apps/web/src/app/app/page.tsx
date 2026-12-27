import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from '@sendiz/ui';
import { LANGUAGES } from '@sendiz/ai';
import { PLANS, effectivePlan, workspaceLimit } from '@sendiz/billing';
import { Building2, Plus } from 'lucide-react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { getCurrentOrg, listMyWorkspaces } from '@/lib/tenancy';
import { WorkspaceForm } from '@/components/app/workspace-form';

export const metadata = { title: 'Workspaces' };

export default async function WorkspacesPage() {
  const user = await requireUser();
  const org = await getCurrentOrg(user.id);
  if (!org) redirect('/onboarding'); // the page renders alongside the layout, which redirects too
  const workspaces = await listMyWorkspaces(user.id, org.id);
  const canCreate = org.role === 'owner' || org.role === 'admin';
  const plan = effectivePlan(org.plan, org.trialEndsAt);
  const max = workspaceLimit(plan);
  const lang = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{org.name}</h1>
          <p className="text-sm text-muted-foreground">
            {PLANS[plan].name} plan · {workspaces.length} of {max} workspace{max === 1 ? '' : 's'} · {org.currency}
          </p>
        </div>
        <Badge>{org.role}</Badge>
      </div>

      {workspaces.length === 0 ? (
        <EmptyState
          icon={<Building2 className="size-8" />}
          title="No workspaces yet"
          description={canCreate ? 'Create one workspace per brand or client.' : 'Ask an admin to add you to a workspace.'}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {workspaces.map((w) => (
            <Link key={w.id} href={`/app/w/${w.slug}`} className="rounded-lg focus-visible:outline-2">
              <Card className="h-full transition-colors hover:border-primary">
                <CardHeader>
                  <CardTitle className="text-lg">{w.name}</CardTitle>
                  <CardDescription>{w.timezone} · {lang(w.primaryLanguage)}</CardDescription>
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {canCreate && workspaces.length < max && (
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg"><Plus className="size-4" /> New workspace</CardTitle>
          </CardHeader>
          <CardContent>
            <WorkspaceForm orgId={org.id} country={org.country} />
          </CardContent>
        </Card>
      )}
      {canCreate && workspaces.length >= max && (
        <p className="text-sm text-muted-foreground">
          You&apos;ve reached your plan&apos;s workspace limit. <Button asChild variant="link" className="h-auto p-0"><Link href="/app/settings/org">Manage plan</Link></Button>
        </p>
      )}
    </div>
  );
}
