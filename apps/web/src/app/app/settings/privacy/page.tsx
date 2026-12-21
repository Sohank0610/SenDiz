import { accountDeletionImpact, currentConsents, deletionState } from '@sendiz/db';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { getCurrentOrg } from '@/lib/tenancy';
import { PrivacyForm } from './privacy-form';

export const metadata = { title: 'Privacy' };

export default async function PrivacyPage() {
  const user = await requireUser();
  const org = await getCurrentOrg(user.id);
  const [state, impact, consents] = await Promise.all([
    deletionState(db(), { userId: user.id }),
    accountDeletionImpact(db(), user.id),
    currentConsents(db(), 'user', user.id),
  ]);
  const productEmails = consents.latest.get('product_emails')?.granted ?? true;
  const canExportOrg = !!org && (org.role === 'owner' || org.role === 'admin');
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Your data</CardTitle>
          <CardDescription>
            Download a copy of what SenDiz stores. Exports never include social account tokens or passwords. Read the <Link className="underline" href="/privacy">privacy policy</Link>.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <a className="underline" href="/api/export/me">Download my account data (JSON)</a>
          {canExportOrg && (
            <a className="underline" href={`/api/export/org?orgId=${org!.id}`}>
              Download everything in {org!.name} (JSON)
            </a>
          )}
        </CardContent>
      </Card>
      <PrivacyForm
        productEmails={productEmails}
        deletionDueAt={state.user?.dueAt?.toISOString() ?? null}
        blocking={impact.blocking.map((o) => o.name)}
        deletedWithAccount={impact.deletedWithAccount.map((o) => o.name)}
      />
      <p className="text-sm text-muted-foreground">
        Questions or complaints about your data go to our <Link className="underline" href="/grievance">grievance officer</Link>.
      </p>
    </div>
  );
}
