import { AuthFrame } from '@/components/brand/auth-frame';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { SignupForm } from './signup-form';

export const metadata = { title: 'Create account' };

export default async function SignupPage() {
  if (await getSessionUser()) redirect('/app');
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <AuthFrame>
      <SignupForm siteKey={process.env.TURNSTILE_SITE_KEY} nonce={nonce} />
    </AuthFrame>
  );
}
