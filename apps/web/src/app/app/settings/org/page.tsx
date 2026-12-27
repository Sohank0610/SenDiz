import { withUser } from '@sendiz/db';
import { organizations } from '@sendiz/db/schema';
import { PLANS, effectivePlan, GST_STATES } from '@sendiz/billing';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import { eq } from '@sendiz/db/orm';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { getCurrentOrg } from '@/lib/tenancy';
import { OrgForm } from './org-form';

export const metadata = { title: 'Organization' };

export default async function OrgPage() {
  const user = await requireUser();
  const current = await getCurrentOrg(user.id);
  if (!current) redirect('/onboarding'); // the page renders alongside the layout, which redirects too
  const [org] = await withUser(db(), user.id, (tx) => tx.select().from(organizations).where(eq(organizations.id, current.id)));
  const canEdit = current.role === 'owner' || current.role === 'admin';
  const plan = effectivePlan(org!.plan, org!.trialEndsAt);
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Organization</CardTitle>
          <CardDescription>
            {PLANS[plan].name} plan · billed in {org!.currency} · country {org!.country}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <OrgForm
            canEdit={canEdit}
            isOwner={current.role === 'owner'}
            isIndia={org!.country === 'IN'}
            states={Object.entries(GST_STATES).map(([code, name]) => ({ code, name }))}
            org={{
              id: org!.id,
              name: org!.name,
              gstin: org!.gstin?.trim() ?? '',
              billingStateCode: org!.billingStateCode ?? '',
              billingAddress: org!.billingAddress ?? '',
            }}
            deletionDueAt={org!.deletionDueAt?.toISOString() ?? null}
          />
        </CardContent>
      </Card>
    </div>
  );
}
