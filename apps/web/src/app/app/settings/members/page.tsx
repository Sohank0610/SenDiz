import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { listOrgMembers, listPendingInvites } from '@/lib/members';
import { getCurrentOrg, listMyWorkspaces } from '@/lib/tenancy';
import { MembersPanel } from './members-panel';

export const metadata = { title: 'Members' };

export default async function MembersPage() {
  const user = await requireUser();
  const org = await getCurrentOrg(user.id);
  if (!org) redirect('/onboarding'); // the page renders alongside the layout, which redirects too
  const isAdmin = org.role === 'owner' || org.role === 'admin';
  const [members, invites, workspaces] = await Promise.all([
    listOrgMembers(user.id, org.id),
    isAdmin ? listPendingInvites(user.id, org.id) : Promise.resolve([]),
    listMyWorkspaces(user.id, org.id),
  ]);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Members</CardTitle>
        <CardDescription>Owners manage billing. Admins manage members, workspaces and integrations. Members work in assigned workspaces.</CardDescription>
      </CardHeader>
      <CardContent>
        <MembersPanel
          orgId={org.id}
          me={{ id: user.id, role: org.role }}
          members={members.map((m) => ({ userId: m.userId, name: m.fullName ?? '', email: m.email ?? '', orgRole: m.orgRole }))}
          invites={invites.map((i) => ({ id: i.id, email: i.email, orgRole: i.orgRole, expiresAt: i.expiresAt.toISOString() }))}
          workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))}
        />
      </CardContent>
    </Card>
  );
}
