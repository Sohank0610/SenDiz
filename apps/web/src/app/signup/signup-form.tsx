'use client';
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@sendiz/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { Turnstile } from '@/components/turnstile';
import { postJson } from '@/lib/client-fetch';
import { OAuthButtons } from '../login/oauth-buttons';

export function SignupForm({ siteKey, nonce }: { siteKey?: string; nonce?: string }) {
  const t = useTranslations('auth');
  const [form, setForm] = useState({ fullName: '', email: '', password: '' });
  const [token, setToken] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const onToken = useCallback((v: string | undefined) => setToken(v), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password.length < 10) return setError('Use at least 10 characters for your password.');
    setBusy(true);
    setError(null);
    const r = await postJson('/api/auth/signup', { ...form, turnstileToken: token });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setDone(true);
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{t('signUp')}</CardTitle>
        <CardDescription>Free forever plan. Unlimited teammates on paid plans.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {done ? (
          <Alert tone="success">Check your inbox to confirm your email, then sign in.</Alert>
        ) : (
          <>
            <OAuthButtons next="/onboarding" />
            <form onSubmit={submit} className="grid gap-3" noValidate>
              <div className="grid gap-1.5">
                <Label htmlFor="fullName">Your name</Label>
                <Input id="fullName" autoComplete="name" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="email">{t('email')}</Label>
                <Input id="email" type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="password">{t('password')}</Label>
                <Input id="password" type="password" autoComplete="new-password" minLength={10} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                <p className="text-xs text-muted-foreground">At least 10 characters. We check it against known breaches.</p>
              </div>
              <Turnstile siteKey={siteKey} nonce={nonce} onToken={onToken} />
              {error && <Alert tone="error">{error}</Alert>}
              <Button type="submit" disabled={busy}>{t('signUp')}</Button>
            </form>
          </>
        )}
        <p className="text-center text-sm text-muted-foreground">
          {t('haveAccount')} <Link className="font-medium text-primary hover:underline" href="/login">{t('signIn')}</Link>
        </p>
      </CardContent>
    </Card>
  );
}
