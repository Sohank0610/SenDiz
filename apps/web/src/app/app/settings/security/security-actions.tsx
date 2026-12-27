'use client';
import { Alert, Button, Label } from '@sendiz/ui';
import { PasswordInput } from '@/components/password-input';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postJson } from '@/lib/client-fetch';

export function SecurityActions() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid gap-6">
      <form
        className="grid gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg(null);
          const r = await postJson('/api/auth/password', { password });
          setBusy(false);
          if (!r.ok) return setMsg({ tone: 'error', text: r.error });
          router.replace('/login');
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="new-password">New password</Label>
          <PasswordInput id="new-password" autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="text-xs text-muted-foreground">At least 10 characters, checked against known breaches.</p>
        </div>
        <Button type="submit" disabled={busy || password.length < 10} className="justify-self-start">Set password</Button>
      </form>
      <div className="grid gap-2">
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await postJson('/api/auth/sessions', {}, 'DELETE');
            setBusy(false);
            if (!r.ok) return setMsg({ tone: 'error', text: r.error });
            router.replace('/login');
          }}
        >
          Sign out of all sessions
        </Button>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}
