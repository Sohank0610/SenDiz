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
  const [form, setForm] = useState({ fullName: '', email: '', password: '', acceptTerms: false, productEmails: false });
  const [token, setToken] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const onToken = useCallback((v: string | undefined) => setToken(v), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password.length < 10) return setError('Use at least 10 characters for your password.');
    if (!form.acceptTerms) return setError('Please accept the terms and privacy policy.');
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
            <p className="text-xs text-muted-foreground">
              Continuing with Google or Apple means you agree to the <Link className="underline" href="/terms">terms</Link> and <Link className="underline" href="/privacy">privacy policy</Link>.
            </p>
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
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={form.acceptTerms} onChange={(e) => setForm({ ...form, acceptTerms: e.target.checked })} />
                <span>
                  I agree to the <Link className="underline" href="/terms" target="_blank">terms</Link> and <Link className="underline" href="/privacy" target="_blank">privacy policy</Link>.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={form.productEmails} onChange={(e) => setForm({ ...form, productEmails: e.target.checked })} />
                <span>Send me tips and onboarding emails (optional).</span>
              </label>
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
