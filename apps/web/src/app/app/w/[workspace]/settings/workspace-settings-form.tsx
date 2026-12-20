'use client';
import { Alert, Button, Input, Label } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { LanguageSelect, TimezoneSelect } from '@/components/app/workspace-form';
import { deleteWorkspaceAction, updateWorkspaceAction } from '@/server/workspace';

interface Ws {
  id: string;
  name: string;
  timezone: string;
  primaryLanguage: string;
  brandColor: string;
  requireApproval: boolean;
  autoApproveHours: number | null;
}

export function WorkspaceSettingsForm({ ws, canDelete }: { ws: Ws; canDelete: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(ws);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await updateWorkspaceAction({ workspaceId: v.id, ...v });
          setMsg(r.ok ? { tone: 'success', text: 'Saved.' } : { tone: 'error', text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="name">Name</Label>
        <Input id="name" value={v.name} maxLength={60} onChange={(e) => setV({ ...v, name: e.target.value })} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="tz">Time zone</Label>
          <TimezoneSelect id="tz" value={v.timezone} onChange={(timezone) => setV({ ...v, timezone })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="lang">Language</Label>
          <LanguageSelect id="lang" value={v.primaryLanguage} onChange={(primaryLanguage) => setV({ ...v, primaryLanguage })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="color">Brand colour</Label>
          <Input id="color" type="color" value={v.brandColor || '#1f8a5b'} onChange={(e) => setV({ ...v, brandColor: e.target.value })} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.requireApproval} onChange={(e) => setV({ ...v, requireApproval: e.target.checked })} />
        Posts need approval before they can publish
      </label>
      {v.requireApproval && (
        <div className="grid max-w-xs gap-1.5">
          <Label htmlFor="auto">Auto-approve after (hours, 6–72, blank = never)</Label>
          <Input
            id="auto"
            type="number"
            min={6}
            max={72}
            value={v.autoApproveHours ?? ''}
            onChange={(e) => setV({ ...v, autoApproveHours: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </div>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="submit" disabled={pending}>Save changes</Button>
        {canDelete && (
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => {
              if (!window.confirm(`Delete ${ws.name}? All its posts and channels will be removed.`)) return;
              start(async () => {
                const r = await deleteWorkspaceAction({ workspaceId: ws.id });
                if (!r.ok) return setMsg({ tone: 'error', text: r.error });
                router.push('/app');
                router.refresh();
              });
            }}
          >
            Delete workspace
          </Button>
        )}
      </div>
    </form>
  );
}
