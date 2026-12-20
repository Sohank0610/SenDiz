'use client';
import { Alert, Badge, Button, Input, Select } from '@sendiz/ui';
import { Copy } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { sendForApprovalAction } from '@/server/approvals';

export interface BulkRow { id: string; text: string; status: string; when: string }
const LABEL: Record<string, string> = { draft: 'Draft', in_review: 'Team review', client_review: 'With client', changes_requested: 'Changes requested', approved: 'Approved' };

export function BulkApproval({ workspaceId, slug, rows, reviewers, canSend }: { workspaceId: string; slug: string; rows: BulkRow[]; reviewers: { id: string; name: string; waReady: boolean; email: boolean }[]; canSend: boolean }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [channel, setChannel] = useState<'link' | 'email' | 'whatsapp'>('link');
  const [reviewerId, setReviewerId] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'warning'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const rv = reviewers.find((r) => r.id === reviewerId);
  const sendableIds = rows.filter((r) => r.status !== 'client_review').map((r) => r.id);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-4 py-2 text-sm">
            {canSend && <input type="checkbox" aria-label={`Select: ${r.text.slice(0, 40)}`} checked={picked.includes(r.id)} disabled={!sendableIds.includes(r.id)} onChange={() => toggle(r.id)} />}
            <span className="w-32 shrink-0 text-muted-foreground">{r.when}</span>
            <span className="min-w-0 flex-1 truncate">{r.text || 'Empty draft'}</span>
            <Badge tone={r.status === 'changes_requested' ? 'danger' : r.status === 'approved' ? 'success' : r.status === 'draft' ? 'default' : 'warning'}>{LABEL[r.status] ?? r.status}</Badge>
            <Button asChild size="sm" variant="ghost"><Link href={`/app/w/${slug}/compose/${r.id}`}>Open</Link></Button>
          </li>
        ))}
      </ul>
      {canSend && picked.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 border-t px-4 pt-3">
          <Select aria-label="How to send" className="w-40" value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
            <option value="link">Copy a link</option>
            <option value="email">Email</option>
            <option value="whatsapp">WhatsApp</option>
          </Select>
          <Select aria-label="Reviewer" className="w-48" value={reviewerId} onChange={(e) => setReviewerId(e.target.value)}>
            <option value="">{channel === 'link' ? 'Anyone with the link' : 'Pick a reviewer'}</option>
            {reviewers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
          <Button
            disabled={pending || (channel !== 'link' && !rv) || (channel === 'whatsapp' && !rv?.waReady) || (channel === 'email' && !rv?.email)}
            onClick={() =>
              start(async () => {
                setMsg(null);
                const r = await sendForApprovalAction({ workspaceId, postIds: picked, reviewerId: reviewerId || null, channel });
                if (!r.ok) return setMsg({ tone: 'error', text: r.error });
                setLink(r.data.link);
                setMsg(r.data.deliveryError ? { tone: 'warning', text: r.data.deliveryError } : { tone: 'success', text: `${picked.length} posts sent for approval in one link.` });
                setPicked([]);
                router.refresh();
              })
            }
          >
            Send {picked.length} for approval
          </Button>
        </div>
      )}
      {msg && <div className="px-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {link && (
        <div className="flex items-center gap-2 px-4">
          <Input readOnly value={link} aria-label="Approval link" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" size="icon" aria-label="Copy link" onClick={() => navigator.clipboard.writeText(link)}><Copy /></Button>
        </div>
      )}
    </div>
  );
}
