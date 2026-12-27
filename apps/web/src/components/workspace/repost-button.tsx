'use client';
import { Button } from '@sendiz/ui';
import { Repeat2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { repostAction } from '@/server/posts';

/** Opens a new draft copied from a published post. */
export function RepostButton({ workspaceId, slug, postId }: { workspaceId: string; slug: string; postId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="flex items-center gap-2">
      {error && <span role="alert" className="text-xs text-coral">{error}</span>}
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => {
        setError(null);
        const r = await repostAction({ workspaceId, postId });
        if (!r.ok) return setError(r.error);
        router.push(`/app/w/${slug}/compose/${r.data.postId}`);
      })}><Repeat2 /> Repost</Button>
    </span>
  );
}
