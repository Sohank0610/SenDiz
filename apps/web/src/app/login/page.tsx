import { AuthFrame } from '@/components/brand/auth-frame';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { enabledOAuthProviders } from '@/lib/oauth-providers';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  if (await getSessionUser()) redirect('/app');
  const sp = await searchParams;
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <AuthFrame>
      <LoginForm providers={await enabledOAuthProviders()} siteKey={process.env.TURNSTILE_SITE_KEY} nonce={nonce} next={sp.next} oauthError={sp.error} />
    </AuthFrame>
  );
}
