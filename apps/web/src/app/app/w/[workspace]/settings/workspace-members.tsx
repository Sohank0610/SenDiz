'use client';
import { Alert, Badge, Select } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { assignWorkspaceMemberAction } from '@/server/workspace';

type Role = 'manager' | 'editor' | 'viewer';

export function WorkspaceMembers({
  workspaceId,
  members,
  assignments,
}: {
  workspaceId: string;
  members: { userId: string; name: string; orgRole: 'owner' | 'admin' | 'member' }[];
  assignments: { userId: string; role: Role }[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const roleOf = (id: string) => assignments.find((a) => a.userId === id)?.role ?? '';

  return (
    <div className="grid gap-3">
      <ul className="divide-y rounded-md border">
        {members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span className="text-sm">{m.name}</span>
            {m.orgRole === 'member' ? (
              <Select
                className="w-40"
                aria-label={`Workspace role for ${m.name}`}
                value={roleOf(m.userId)}
                disabled={pending}
                onChange={(e) =>
                  start(async () => {
                    setError(null);
                    const role = (e.target.value || null) as Role | null;
                    const r = await assignWorkspaceMemberAction({ workspaceId, userId: m.userId, role });
                    if (!r.ok) setError(r.error);
                    router.refresh();
                  })
                }
              >
                <option value="">No access</option>
                <option value="manager">Manager</option>
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </Select>
            ) : (
              <Badge>{m.orgRole} · full access</Badge>
            )}
          </li>
        ))}
      </ul>
      {error && <Alert tone="error">{error}</Alert>}
    </div>
  );
}
