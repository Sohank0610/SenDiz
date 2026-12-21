'use client';
import { Alert, Button, Input, Select } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { endViewAsAction, extendTrialAction, overridePlanAction, refundAction, replayWebhookAction, retryDeadLetterAction, setFlagAction, startViewAsAction, acknowledgeAlertAction } from '@/server/admin';

export function ReplayButton({ id }: { id: string }) {
  const { pending, msg, act } = useAct();
  return <span className="inline-flex items-center gap-2"><Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => replayWebhookAction({ id }), 'Replayed')}>Replay</Button>{msg && <span className={`text-xs ${msg.tone === 'error' ? 'text-coral' : 'text-emerald'}`}>{msg.text}</span>}</span>;
}

type R = { ok: true } | { ok: false; error: string };
function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const act = (fn: () => Promise<R>, ok: string) => start(async () => { const r = await fn(); setMsg(r.ok ? { tone: 'success', text: ok } : { tone: 'error', text: r.error }); router.refresh(); });
  return { pending, msg, act };
}

export function FlagToggle({ flagKey, enabled }: { flagKey: string; enabled: boolean }) {
  const { pending, msg, act } = useAct();
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant={enabled ? 'default' : 'outline'} disabled={pending} onClick={() => act(() => setFlagAction({ key: flagKey, enabled: !enabled, orgId: null }), `${flagKey} ${enabled ? 'off' : 'on'}`)}>{enabled ? 'On' : 'Off'}</Button>
      {msg?.tone === 'error' && <span className="text-xs text-coral">{msg.text}</span>}
    </span>
  );
}

export function RetryButton({ targetId }: { targetId: string }) {
  const { pending, msg, act } = useAct();
  return <span className="inline-flex items-center gap-2"><Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => retryDeadLetterAction({ targetId }), 'Queued again')}>Retry</Button>{msg && <span className={`text-xs ${msg.tone === 'error' ? 'text-coral' : 'text-emerald'}`}>{msg.text}</span>}</span>;
}

export function OrgActions({ orgId, plan, plans }: { orgId: string; plan: string; plans: string[] }) {
  const { pending, msg, act } = useAct();
  const [p, setP] = useState(plan);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(7);
  const [viewReason, setViewReason] = useState('');
  const router = useRouter();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Select aria-label="Plan" className="w-36" value={p} onChange={(e) => setP(e.target.value)}>{plans.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
        <Input aria-label="Reason for override" className="w-72" placeholder="Reason (logged)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button size="sm" disabled={pending || reason.trim().length < 5} onClick={() => act(() => overridePlanAction({ orgId, plan: p, reason }), `Plan set to ${p}`)}>Override plan</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label="Days" type="number" min={1} max={60} className="w-24" value={days} onChange={(e) => setDays(Number(e.target.value))} />
        <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => extendTrialAction({ orgId, days }), `Trial extended by ${days} days`)}>Extend trial</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label="Reason to view as this org" className="w-72" placeholder="Support reason (logged)" value={viewReason} onChange={(e) => setViewReason(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={pending || viewReason.trim().length < 5} onClick={async () => { const r = await startViewAsAction({ orgId, reason: viewReason }); if (r.ok) router.push(r.data.url); }}>View as (read only, 30 min)</Button>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}

export function RefundForm({ invoiceId, max, currency }: { invoiceId: string; max: number; currency: string }) {
  const { pending, msg, act } = useAct();
  const [amount, setAmount] = useState(max / 100);
  const [reason, setReason] = useState('');
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Input aria-label="Refund amount" type="number" step="0.01" className="w-28" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
      <Input aria-label="Refund reason" className="w-48" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" variant="destructive" disabled={pending || reason.trim().length < 5 || amount <= 0} onClick={() => { if (confirm(`Refund ${currency} ${amount.toFixed(2)}?`)) act(() => refundAction({ invoiceId, amountMinor: Math.round(amount * 100), reason }), 'Refunded; credit note issued'); }}>Refund</Button>
      {msg && <span className={`text-xs ${msg.tone === 'error' ? 'text-coral' : 'text-emerald'}`}>{msg.text}</span>}
    </span>
  );
}

export function EndViewAs({ orgId, sessionId }: { orgId: string; sessionId: string }) {
  const router = useRouter();
  return <Button size="sm" variant="outline" onClick={async () => { await endViewAsAction({ orgId, sessionId }); router.push(`/admin/orgs/${orgId}`); }}>End view</Button>;
}

export function AckButton({ id }: { id: string }) {
  const { pending, msg, act } = useAct();
  return <span className="inline-flex items-center gap-2"><Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => acknowledgeAlertAction({ id }), 'Acknowledged')}>Acknowledge</Button>{msg && <span className={`text-xs ${msg.tone === 'error' ? 'text-coral' : 'text-emerald'}`}>{msg.text}</span>}</span>;
}
