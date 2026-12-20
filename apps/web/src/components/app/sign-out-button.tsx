'use client';
import { Button } from '@sendiz/ui';
import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { postJson } from '@/lib/client-fetch';

export function SignOutButton({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  return (
    <Button
      variant="outline"
      size={compact ? 'icon' : 'sm'}
      aria-label="Sign out"
      onClick={async () => {
        await postJson('/api/auth/logout', {});
        router.replace('/login');
        router.refresh();
      }}
    >
      <LogOut /> {compact ? null : 'Sign out'}
    </Button>
  );
}
