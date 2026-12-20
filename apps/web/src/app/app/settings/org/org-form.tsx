'use client';
import { Alert, Button, Input, Label, Select } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deleteOrgAction, updateOrgAction } from '@/server/org';

interface Org {
  id: string;
  name: string;
  gstin: string;
  billingStateCode: string;
  billingAddress: string;
}

export function OrgForm({ org, canEdit, isOwner, isIndia, states }: { org: Org; canEdit: boolean; isOwner: boolean; isIndia: boolean; states: { code: string; name: string }[] }) {
  const router = useRouter();
  const [v, setV] = useState(org);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="grid gap-6">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await updateOrgAction({ orgId: v.id, name: v.name, gstin: v.gstin, billingStateCode: v.billingStateCode, billingAddress: v.billingAddress });
            setMsg(r.ok ? { tone: 'success', text: 'Saved.' } : { tone: 'error', text: r.error });
            if (r.ok) router.refresh();
          });
        }}
      >
        <fieldset disabled={!canEdit || pending} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="org-name">Organization name</Label>
            <Input id="org-name" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          {isIndia && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="state">Billing state</Label>
                  <Select id="state" value={v.billingStateCode} onChange={(e) => setV({ ...v, billingStateCode: e.target.value })}>
                    <option value="">Select a state</option>
                    {states.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="gstin">GSTIN (optional, for B2B invoices)</Label>
                  <Input id="gstin" value={v.gstin} maxLength={15} onChange={(e) => setV({ ...v, gstin: e.target.value.toUpperCase() })} />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="addr">Billing address</Label>
                <Input id="addr" value={v.billingAddress} maxLength={500} onChange={(e) => setV({ ...v, billingAddress: e.target.value })} />
              </div>
            </>
          )}
        </fieldset>
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {canEdit && <Button type="submit" disabled={pending} className="justify-self-start">Save</Button>}
        {!canEdit && <p className="text-sm text-muted-foreground">Only owners and admins can change organization settings.</p>}
      </form>
      {isOwner && (
        <div className="grid gap-2 rounded-md border border-coral/40 p-4">
          <h3 className="font-semibold text-coral">Delete organization</h3>
          <p className="text-sm text-muted-foreground">Permanently deletes every workspace, post and channel. This cannot be undone.</p>
          <Button
            variant="destructive"
            className="justify-self-start"
            disabled={pending}
            onClick={() => {
              const confirmName = window.prompt(`Type "${org.name}" to confirm`);
              if (confirmName === null) return;
              start(async () => {
                const r = await deleteOrgAction({ orgId: org.id, confirmName });
                if (!r.ok) return setMsg({ tone: 'error', text: r.error });
                router.push('/app');
                router.refresh();
              });
            }}
          >
            Delete organization
          </Button>
        </div>
      )}
    </div>
  );
}
