import { AuthFrame } from '@/components/brand/auth-frame';
import { redirect } from 'next/navigation';
import { getMfaState, requireUser } from '@/lib/auth';
import { twoFactorOn } from '@/lib/two-factor';
import { MfaChallenge } from './mfa-challenge';

export const metadata = { title: 'Two-factor verification' };

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  await requireUser();
  const mfa = await getMfaState();
  const sp = await searchParams;
  const next = sp.next?.startsWith('/') && !sp.next.startsWith('//') ? sp.next : '/app';
  if (!twoFactorOn() || mfa.currentLevel === 'aal2') redirect(next);
  if (mfa.verifiedFactors.length === 0) redirect('/app/settings/security?mfa=required');
  return (
    <AuthFrame>
      <MfaChallenge factors={mfa.verifiedFactors} next={next} />
    </AuthFrame>
  );
}
