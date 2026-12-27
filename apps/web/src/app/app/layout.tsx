import { withUser } from '@sendiz/db';
import { notifications } from '@sendiz/db/schema';
import { and, count, eq, isNull } from '@sendiz/db/orm';
import { headers } from 'next/headers';
import { db } from '@/lib/db';
import { redirect } from 'next/navigation';
import { getMfaState, mfaRedirectFor, requireUser } from '@/lib/auth';
import { getCurrentOrg, listMyOrgs, listMyWorkspaces } from '@/lib/tenancy';
import { FullPageRedirect } from '@/components/app/full-page-redirect';
import { AppShell } from '@/components/app/app-shell';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [orgs, org] = await Promise.all([listMyOrgs(user.id), getCurrentOrg(user.id)]);
  if (!org) redirect('/onboarding');
  const workspaces = await listMyWorkspaces(user.id, org.id);
  const privileged = org.role === 'owner' || org.role === 'admin';
  if (privileged && workspaces.length === 0) redirect('/onboarding');

  // MFA policy (B9): owners/admins need a verified factor and an aal2 session.
  const pathname = (await headers()).get('x-pathname') ?? '/app';
  const target = mfaRedirectFor(privileged, await getMfaState());
  if (target && !pathname.startsWith('/app/settings/security')) {
    if (target === '/auth/mfa') redirect(`/auth/mfa?next=${encodeURIComponent(pathname)}`);
    return <FullPageRedirect to={target} />;
  }

  const [{ n: unread } = { n: 0 }] = await withUser(db(), user.id, (tx) =>
    tx.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt))),
  );
  return (
    <AppShell user={user} orgs={orgs} currentOrg={org} workspaces={workspaces} unread={unread}>
      {children}
    </AppShell>
  );
}
