'use client';
import { Alert, Badge, Button, Input, Label } from '@sendiz/ui';
import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deleteReviewerAction, saveReviewerAction } from '@/server/approvals';

export interface ReviewerRow { id: string; name: string; email: string | null; whatsapp: string | null; consentAt: string | null; optedOut: boolean }

const EMPTY = { id: null as string | null, name: '', email: '', whatsapp: '', whatsappConsent: false };

/** Client reviewers for a workspace: they approve by link or WhatsApp, never log in. */
export function ReviewersPanel({ workspaceId, reviewers }: { workspaceId: string; reviewers: ReviewerRow[] }) {
  const router = useRouter();
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'warning'; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const r = await saveReviewerAction({ workspaceId, ...form });
      if (!r.ok) return setMsg({ tone: 'error', text: r.error });
      setMsg(r.data.optedOut ? { tone: 'warning', text: 'Saved. This number replied STOP earlier, so WhatsApp stays off until they reply START.' } : { tone: 'success', text: 'Reviewer saved.' });
      setForm(EMPTY);
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      {reviewers.length > 0 && (
        <ul className="divide-y rounded-md border">
          {reviewers.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="font-semibold">{r.name}</p>
                <p className="truncate text-sm text-muted-foreground">{[r.email, r.whatsapp].filter(Boolean).join(' · ') || 'No contact details'}</p>
              </div>
              <div className="flex items-center gap-2">
                {r.whatsapp && <Badge tone={r.optedOut ? 'danger' : r.consentAt ? 'success' : 'warning'}>{r.optedOut ? 'Replied STOP' : r.consentAt ? 'WhatsApp on' : 'No WhatsApp consent'}</Badge>}
                <Button variant="ghost" size="sm" onClick={() => setForm({ id: r.id, name: r.name, email: r.email ?? '', whatsapp: r.whatsapp ?? '', whatsappConsent: !!r.consentAt })}>Edit</Button>
                <Button variant="ghost" size="icon" aria-label={`Remove ${r.name}`} disabled={pending} onClick={() => start(async () => { if (!confirm(`Remove ${r.name}?`)) return; await deleteReviewerAction({ workspaceId, id: r.id }); router.refresh(); })}><Trash2 /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="flex flex-col gap-1.5"><Label htmlFor="rv-name">Name</Label><Input id="rv-name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="rv-email">Email</Label><Input id="rv-email" type="email" maxLength={200} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="rv-wa">WhatsApp number</Label><Input id="rv-wa" inputMode="tel" placeholder="+919812345678" maxLength={20} value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value.replace(/[\s-]/g, '') })} /></div>
        <label className="flex items-start gap-2 self-end pb-2 text-sm">
          <input type="checkbox" className="mt-1" checked={form.whatsappConsent} disabled={!form.whatsapp} onChange={(e) => setForm({ ...form, whatsappConsent: e.target.checked })} />
          <span>They agreed to get approval requests on WhatsApp. We record the time.</span>
        </label>
        {msg && <div className="sm:col-span-2"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={pending || !form.name.trim()}>{form.id ? 'Save reviewer' : 'Add reviewer'}</Button>
          {form.id && <Button type="button" variant="ghost" onClick={() => setForm(EMPTY)}>Cancel</Button>}
        </div>
      </form>
    </div>
  );
}
