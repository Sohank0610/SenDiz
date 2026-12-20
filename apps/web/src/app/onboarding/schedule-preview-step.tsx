'use client';
import { Alert, Button, Input, Label } from '@sendiz/ui';
import { Eye } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { finishPreviewStepAction } from '@/server/org';
import { schedulePostAction } from '@/server/posts';

/** Tomorrow 10:00 in the browser's clock, as the datetime-local value. */
function tomorrowTen(): string {
  const d = new Date(Date.now() + 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}

/**
 * Onboarding step 6, the "aha" moment: schedule the first post, then open the exact page the
 * client sees (approval page + WhatsApp message). The preview sends nothing.
 */
export function SchedulePreviewStep({ workspace, postId }: { workspace: { id: string; slug: string; timezone?: string }; postId: string }) {
  const router = useRouter();
  const [when, setWhen] = useState(tomorrowTen);
  const [done, setDone] = useState<null | { pendingApproval: boolean }>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const preview = `/app/w/${workspace.slug}/compose/${postId}/preview`;
  const finish = (to: string) => start(async () => { await finishPreviewStepAction(); router.replace(to); });

  if (done) {
    return (
      <div className="grid gap-4">
        <Alert tone="success">{done.pendingApproval ? 'Time saved. It will publish once your client approves.' : 'Scheduled. SenDiz will publish it on time and tell you if anything goes wrong.'}</Alert>
        <p className="text-sm text-muted-foreground">Now see it the way your client will: one page, no login, Approve or Request changes. On WhatsApp it&apos;s a single tap.</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => finish(preview)}><Eye /> See what your client sees</Button>
          <Button variant="ghost" disabled={pending} onClick={() => finish('/app')}>Go to my dashboard</Button>
        </div>
      </div>
    );
  }
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); start(async () => {
      setError(null);
      const r = await schedulePostAction({ workspaceId: workspace.id, postId, local: when });
      if (!r.ok) return setError(r.error);
      if ('issues' in r.data) return setError(r.data.issues.flatMap((i) => i.issues.map((x) => x.message)).join(' ') || 'Fix the post before scheduling.');
      setDone({ pendingApproval: !!r.data.pendingApproval });
    }); }}>
      <div className="grid max-w-xs gap-1.5">
        <Label htmlFor="when">Publish on</Label>
        <Input id="when" type="datetime-local" required value={when} onChange={(e) => setWhen(e.target.value)} />
        <p className="text-xs text-muted-foreground">In the workspace time zone{workspace.timezone ? ` (${workspace.timezone})` : ''}.</p>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>Schedule it</Button>
        <Button asChild variant="ghost"><Link href={`/app/w/${workspace.slug}/compose/${postId}`}>Edit first</Link></Button>
      </div>
    </form>
  );
}
