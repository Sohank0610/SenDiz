'use client';
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@sendiz/ui';
import { PasswordInput } from '@/components/password-input';
import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { Turnstile } from '@/components/turnstile';
import { postJson } from '@/lib/client-fetch';
import type { OAuthProvider } from '@/lib/oauth-providers';
import { OAuthButtons } from './oauth-buttons';

type Mode = 'code' | 'verify' | 'password';

export function LoginForm({ providers, siteKey, nonce, next, oauthError }: { providers: OAuthProvider[]; siteKey?: string; nonce?: string; next?: string; oauthError?: string }) {
  const t = useTranslations('auth');
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('code');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [token, setToken] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(oauthError ? 'Sign-in with that provider failed. Please try again.' : null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onToken = useCallback((v: string | undefined) => setToken(v), []);
  const dest = next && next.startsWith('/') && !next.startsWith('//') ? next : '/app';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (siteKey && mode !== 'verify' && !token) return setError('Finish the human check first: tick the box if you see one, then try again.');
    setBusy(true);
    setError(null);
    const r =
      mode === 'code'
        ? await postJson('/api/auth/otp', { email, turnstileToken: token })
        : mode === 'verify'
          ? await postJson('/api/auth/verify', { email, code })
          : await postJson('/api/auth/login', { email, password, turnstileToken: token });
    if (mode !== 'verify') setAttempt((n) => n + 1);
    if (!r.ok) {
      setBusy(false);
      if ('data' in r && (r.data as { needsCode?: boolean }).needsCode) {
        setCode('');
        setMode('verify');
      }
      return setError(r.error);
    }
    if (mode === 'code') {
      setBusy(false);
      return setMode('verify');
    }
    // Stay busy until the next page shows. Accounts with a second factor go straight to it.
    const { mfa } = r.data as { mfa?: boolean };
    router.replace(mfa ? `/auth/mfa?next=${encodeURIComponent(dest)}` : dest);
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{t('signIn')}</CardTitle>
        <CardDescription>{mode === 'verify' ? t('codeSent', { email }) : 'Welcome back to SenDiz.'}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {mode !== 'verify' && <OAuthButtons next={dest} providers={providers} />}
        <form onSubmit={submit} className="grid gap-3" noValidate>
          {mode !== 'verify' && (
            <div className="grid gap-1.5">
              <Label htmlFor="email">{t('email')}</Label>
              <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          )}
          {mode === 'password' && (
            <div className="grid gap-1.5">
              <Label htmlFor="password">{t('password')}</Label>
              <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          {mode === 'verify' && (
            <div className="grid gap-1.5">
              <Label htmlFor="code">{t('code')}</Label>
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6,8}" maxLength={8} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </div>
          )}
          {mode !== 'verify' && <Turnstile siteKey={siteKey} nonce={nonce} onToken={onToken} attempt={attempt} />}
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {mode === 'code' ? t('sendCode') : mode === 'verify' ? t('verifyCode') : t('signIn')}
          </Button>
        </form>
        <button type="button" className="text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={() => { setError(null); setMode(mode === 'password' ? 'code' : 'password'); }}>
          {mode === 'password' ? t('useCode') : t('usePassword')}
        </button>
        <p className="text-center text-sm text-muted-foreground">
          {t('noAccount')} <Link className="font-medium text-primary hover:underline" href="/signup">{t('signUp')}</Link>
        </p>
      </CardContent>
    </Card>
  );
}
