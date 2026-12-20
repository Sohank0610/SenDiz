'use client';
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@sendiz/ui';
import { KeyRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { runPasskey, usePasskeySupport } from '@/components/mfa-client';
import { postJson } from '@/lib/client-fetch';

export function MfaChallenge({ factors, next }: { factors: { id: string; type: string; friendlyName: string | null }[]; next: string }) {
  const router = useRouter();
  const canPasskey = usePasskeySupport();
  const totp = factors.find((f) => f.type === 'totp');
  const passkey = factors.find((f) => f.type === 'webauthn');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const done = () => {
    router.replace(next);
    router.refresh();
  };

  async function verifyTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!totp) return;
    setBusy(true);
    setError(null);
    const r = await postJson('/api/auth/mfa/totp/verify', { factorId: totp.id, code });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    done();
  }

  async function usePasskey() {
    if (!passkey) return;
    setBusy(true);
    setError(null);
    const r = await runPasskey({ mode: 'request', factorId: passkey.id });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    done();
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Two-factor verification</CardTitle>
        <CardDescription>Confirm it&apos;s you to continue.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {passkey && canPasskey && (
          <Button type="button" onClick={usePasskey} disabled={busy}>
            <KeyRound /> Use your passkey
          </Button>
        )}
        {totp && (
          <form onSubmit={verifyTotp} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="code">Code from your authenticator app</Label>
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
            </div>
            <Button type="submit" variant={passkey ? 'outline' : 'default'} disabled={busy || code.length !== 6}>Verify</Button>
          </form>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </CardContent>
    </Card>
  );
}
