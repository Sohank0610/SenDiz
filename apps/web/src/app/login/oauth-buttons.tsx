'use client';
import { Alert, Button } from '@sendiz/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { OAuthProvider } from '@/lib/oauth-providers';
import { supabaseBrowser } from '@/lib/supabase/browser';

export function OAuthButtons({ next, providers }: { next?: string; providers: OAuthProvider[] }) {
  const t = useTranslations('auth');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (providers.length === 0) return null;
  const go = async (provider: OAuthProvider) => {
    setBusy(true);
    setFailed(false);
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next ?? '/app')}`;
    const { error } = await supabaseBrowser().auth.signInWithOAuth({ provider, options: { redirectTo } });
    if (error) {
      setBusy(false);
      setFailed(true);
    }
  };
  return (
    <div className="grid gap-2">
      {providers.map((p) => (
        <Button key={p} type="button" variant="outline" disabled={busy} onClick={() => go(p)}>
          {t(p)}
        </Button>
      ))}
      {failed && <Alert tone="error">Sign-in with that provider failed. Please try again.</Alert>}
    </div>
  );
}
