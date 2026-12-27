import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import { getMfaState, requireUser } from '@/lib/auth';
import { twoFactorOn } from '@/lib/two-factor';
import { getCurrentOrg } from '@/lib/tenancy';
import { MfaSetup } from '@/components/mfa-setup';
import { SecurityActions } from './security-actions';

export const metadata = { title: 'Security' };

export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ mfa?: string }> }) {
  const user = await requireUser();
  const [org, mfa, sp] = await Promise.all([getCurrentOrg(user.id), getMfaState(), searchParams]);
  const privileged = org?.role === 'owner' || org?.role === 'admin';
  return (
    <div className="grid gap-6">
      {twoFactorOn() && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Two-factor authentication</CardTitle>
            <CardDescription>Use an authenticator app or a passkey. Required for owners and admins.</CardDescription>
          </CardHeader>
          <CardContent>
            <MfaSetup factors={mfa.verifiedFactors} required={privileged || sp.mfa === 'required'} />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Password and sessions</CardTitle>
          <CardDescription>Changing your password signs you out everywhere.</CardDescription>
        </CardHeader>
        <CardContent>
          <SecurityActions />
        </CardContent>
      </Card>
    </div>
  );
}
