'use client';
import { Alert, Button } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { acceptInviteAction } from '@/server/members';

export function AcceptInvite({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-3">
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await acceptInviteAction(token);
            if (!r.ok) return setError(r.error);
            router.replace('/onboarding');
          })
        }
      >
        Accept invite
      </Button>
      {error && <Alert tone="error">{error}</Alert>}
    </div>
  );
}
