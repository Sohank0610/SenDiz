'use client';
import { Button } from '@sendiz/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/browser';

export function OAuthButtons({ next }: { next?: string }) {
  const t = useTranslations('auth');
  const [busy, setBusy] = useState<string | null>(null);
  const go = async (provider: 'google' | 'apple') => {
    setBusy(provider);
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next ?? '/app')}`;
    await supabaseBrowser().auth.signInWithOAuth({ provider, options: { redirectTo } });
  };
  return (
    <div className="grid gap-2">
      <Button type="button" variant="outline" disabled={busy !== null} onClick={() => go('google')}>
        {t('google')}
      </Button>
      <Button type="button" variant="outline" disabled={busy !== null} onClick={() => go('apple')}>
        {t('apple')}
      </Button>
    </div>
  );
}
