'use client';
import { Select } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { switchOrgAction } from '@/server/org';

export function OrgSwitcher({ orgs, currentId }: { orgs: { id: string; name: string }[]; currentId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-1">
      <label htmlFor="org-switcher" className="text-xs font-medium text-muted-foreground">Organization</label>
      <div className="flex gap-2">
        <Select
          id="org-switcher"
          value={currentId}
          disabled={pending}
          onChange={(e) =>
            start(async () => {
              const r = await switchOrgAction(e.target.value);
              if (r.ok) router.push('/app');
            })
          }
        >
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </Select>
      </div>
      <a href="/onboarding?new=1" className="text-xs text-primary hover:underline">+ New organization</a>
    </div>
  );
}
