'use client';
import { Alert, Badge, Button, Input, Label } from '@sendiz/ui';
import { KeyRound, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postJson } from '@/lib/client-fetch';
import { runPasskey, usePasskeySupport } from './mfa-client';

interface Factor {
  id: string;
  type: string;
  friendlyName: string | null;
}

export function MfaSetup({ factors, required }: { factors: Factor[]; required: boolean }) {
  const router = useRouter();
  const canPasskey = usePasskeySupport();
  const [enroll, setEnroll] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function startTotp() {
    setBusy(true);
    setError(null);
    const r = await postJson<{ factorId: string; qr: string; secret: string }>('/api/auth/mfa/totp/enroll', {});
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setEnroll(r.data);
  }

  async function confirmTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!enroll) return;
    setBusy(true);
    setError(null);
    const r = await postJson('/api/auth/mfa/totp/verify', { factorId: enroll.factorId, code, enrolling: true });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setEnroll(null);
    setCode('');
    setOk('Authenticator app added.');
    router.refresh();
  }

  async function addPasskey() {
    setBusy(true);
    setError(null);
    const r = await runPasskey({ mode: 'create', friendlyName: `Passkey ${new Date().toLocaleDateString()}` });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOk('Passkey added.');
    router.refresh();
  }

  async function remove(factorId: string) {
    setBusy(true);
    setError(null);
    const r = await postJson('/api/auth/mfa/factor', { factorId }, 'DELETE');
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
  }

  return (
    <div className="grid gap-4">
      {required && factors.length === 0 && (
        <Alert tone="info">Owners and admins must turn on two-factor authentication before managing the organization.</Alert>
      )}
      {factors.length > 0 ? (
        <ul className="divide-y rounded-md border">
          {factors.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="flex items-center gap-2 text-sm">
                {f.type === 'webauthn' ? <KeyRound className="size-4" /> : <Smartphone className="size-4" />}
                {f.friendlyName ?? (f.type === 'webauthn' ? 'Passkey' : 'Authenticator app')}
                <Badge tone="success">Active</Badge>
              </span>
              <Button variant="ghost" size="sm" onClick={() => remove(f.id)} disabled={busy} aria-label="Remove factor">
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="size-4" /> No second factor yet.
        </p>
      )}

      {enroll ? (
        <form onSubmit={confirmTotp} className="grid gap-3 rounded-md border p-4">
          <p className="text-sm">Scan this QR code with Google Authenticator, 1Password, Authy or similar, then enter the 6-digit code.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- data: SVG from Supabase Auth */}
          <img src={enroll.qr} alt="TOTP QR code" width={180} height={180} className="rounded bg-white p-2" />
          <p className="break-all text-xs text-muted-foreground">Can&apos;t scan? Enter this key: <code>{enroll.secret}</code></p>
          <div className="grid gap-1.5">
            <Label htmlFor="totp">6-digit code</Label>
            <Input id="totp" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </div>
          <Button type="submit" disabled={busy || code.length !== 6}>Turn on</Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={startTotp} disabled={busy}><Smartphone /> Add authenticator app</Button>
          {canPasskey && (
            <Button variant="outline" onClick={addPasskey} disabled={busy}><KeyRound /> Add passkey</Button>
          )}
        </div>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {ok && <Alert tone="success">{ok}</Alert>}
    </div>
  );
}
