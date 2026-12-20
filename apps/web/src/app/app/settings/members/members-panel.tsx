'use client';
import { Alert, Badge, Button, Input, Label, Select } from '@sendiz/ui';
import { UserMinus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { changeMemberRoleAction, inviteMemberAction, removeMemberAction, revokeInviteAction } from '@/server/members';

type OrgRole = 'owner' | 'admin' | 'member';

export function MembersPanel({
  orgId,
  me,
  members,
  invites,
  workspaces,
}: {
  orgId: string;
  me: { id: string; role: OrgRole };
  members: { userId: string; name: string; email: string; orgRole: OrgRole }[];
  invites: { id: string; email: string; orgRole: OrgRole; expiresAt: string }[];
  workspaces: { id: string; name: string }[];
}) {
  const router = useRouter();
  const isAdmin = me.role === 'owner' || me.role === 'admin';
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('member');
  const [wsIds, setWsIds] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [pending, start] = useTransition();

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, success?: string) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) setMsg({ tone: 'error', text: r.error ?? 'Failed' });
      else if (success) setMsg({ tone: 'success', text: success });
      router.refresh();
    });

  return (
    <div className="grid gap-6">
      <ul className="divide-y rounded-md border">
        {members.map((m) => {
          const editable = isAdmin && m.userId !== me.id && (m.orgRole !== 'owner' || me.role === 'owner');
          return (
            <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{m.name || m.email}{m.userId === me.id && ' (you)'}</p>
                <p className="truncate text-xs text-muted-foreground">{m.email}</p>
              </div>
              <div className="flex items-center gap-2">
                {editable ? (
                  <Select
                    className="w-32"
                    aria-label={`Role for ${m.email}`}
                    value={m.orgRole}
                    disabled={pending}
                    onChange={(e) => act(() => changeMemberRoleAction({ orgId, userId: m.userId, orgRole: e.target.value as OrgRole }), 'Role updated. Their sessions were signed out.')}
                  >
                    {me.role === 'owner' && <option value="owner">Owner</option>}
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                  </Select>
                ) : (
                  <Badge>{m.orgRole}</Badge>
                )}
                {(editable || (m.userId === me.id && m.orgRole !== 'owner')) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={m.userId === me.id ? 'Leave organization' : `Remove ${m.email}`}
                    disabled={pending}
                    onClick={() => {
                      if (!window.confirm(m.userId === me.id ? 'Leave this organization?' : `Remove ${m.email}?`)) return;
                      act(() => removeMemberAction({ orgId, userId: m.userId }));
                    }}
                  >
                    <UserMinus />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {isAdmin && invites.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold">Pending invites</h3>
          <ul className="divide-y rounded-md border">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="truncate">{i.email} · {i.orgRole} · expires {new Date(i.expiresAt).toLocaleDateString()}</span>
                <Button variant="ghost" size="sm" disabled={pending} onClick={() => act(() => revokeInviteAction({ orgId, inviteId: i.id }))}>Revoke</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {isAdmin && (
        <form
          className="grid gap-3 rounded-md border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              const r = await inviteMemberAction({ orgId, email, orgRole: role, workspaceIds: wsIds });
              if (r.ok) { setEmail(''); setWsIds([]); }
              return r;
            }, 'Invite sent. It expires in 7 days.');
          }}
        >
          <h3 className="text-sm font-semibold">Invite a teammate</h3>
          <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
            <div className="grid gap-1.5">
              <Label htmlFor="invite-email">Email</Label>
              <Input id="invite-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="invite-role">Role</Label>
              <Select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'member')}>
                <option value="member">Member</option>
                {me.role === 'owner' && <option value="admin">Admin</option>}
              </Select>
            </div>
          </div>
          {role === 'member' && workspaces.length > 0 && (
            <fieldset className="grid gap-1">
              <legend className="mb-1 text-sm font-medium">Workspaces (as editor)</legend>
              {workspaces.map((w) => (
                <label key={w.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={wsIds.includes(w.id)}
                    onChange={(e) => setWsIds(e.target.checked ? [...wsIds, w.id] : wsIds.filter((x) => x !== w.id))}
                  />
                  {w.name}
                </label>
              ))}
            </fieldset>
          )}
          <Button type="submit" disabled={pending || !email} className="justify-self-start">Send invite</Button>
        </form>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}
