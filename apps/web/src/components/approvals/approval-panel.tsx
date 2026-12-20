'use client';
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Select } from '@sendiz/ui';
import { Copy, Send } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ApprovalPanelData } from '@/lib/approval-panel-data';
import { addCommentAction, sendForApprovalAction, submitForReviewAction } from '@/server/approvals';

const STATUS: Record<string, { label: string; tone: 'default' | 'success' | 'warning' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'default' },
  in_review: { label: 'Waiting for team review', tone: 'warning' },
  client_review: { label: 'Waiting for client', tone: 'warning' },
  changes_requested: { label: 'Changes requested', tone: 'danger' },
  approved: { label: 'Approved', tone: 'success' },
  scheduled: { label: 'Scheduled', tone: 'success' },
};
const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

export function ApprovalPanel({ workspaceId, data, role, previewHref }: { workspaceId: string; data: ApprovalPanelData; role: 'manager' | 'editor' | 'viewer'; previewHref: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [channel, setChannel] = useState<'link' | 'email' | 'whatsapp'>('link');
  const [reviewerId, setReviewerId] = useState<string>(data.reviewers[0]?.id ?? '');
  const [password, setPassword] = useState('');
  const [note, setNote] = useState('');
  const [comment, setComment] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'warning'; text: string } | null>(null);
  const s = STATUS[data.status] ?? { label: data.status.replace('_', ' '), tone: 'default' as const };
  const rv = data.reviewers.find((r) => r.id === reviewerId);
  const sendable = !['publishing', 'published', 'partially_failed'].includes(data.status);

  const send = () =>
    start(async () => {
      setMsg(null);
      setLink(null);
      const r = await sendForApprovalAction({ workspaceId, postIds: [data.postId], reviewerId: channel === 'link' && !reviewerId ? null : reviewerId || null, channel, password: password || null, note: note || null });
      if (!r.ok) return setMsg({ tone: 'error', text: r.error });
      setLink(r.data.link);
      setMsg(r.data.deliveryError ? { tone: 'warning', text: `Link created, but the message was not sent: ${r.data.deliveryError}` } : { tone: 'success', text: channel === 'link' ? 'Link created. Copy it and share it with your client.' : `Sent by ${channel === 'whatsapp' ? 'WhatsApp' : 'email'}.` });
      setPassword('');
      router.refresh();
    });

  return (
    <Card className="mt-8">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Approval</CardTitle>
          <CardDescription>
            {data.requireApproval ? 'This workspace needs client approval before posts publish.' : 'Approval is optional in this workspace.'}
            {data.approvalDueAt ? ` Approves automatically on ${when(data.approvalDueAt)} if the client doesn't reply.` : ''}
          </CardDescription>
        </div>
        <div className="flex items-center gap-3">
          <a className="text-xs font-semibold uppercase tracking-[0.14em] text-primary hover:underline" href={previewHref}>Preview as client</a>
          <Badge tone={data.approved ? 'success' : s.tone}>{data.approved && data.status !== 'scheduled' ? 'Approved' : s.label}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {role === 'editor' && ['draft', 'changes_requested'].includes(data.status) && (
          <Button variant="outline" className="self-start" disabled={pending} onClick={() => start(async () => { const r = await submitForReviewAction({ workspaceId, postId: data.postId }); setMsg(r.ok ? { tone: 'success', text: 'Sent to your managers for review.' } : { tone: 'error', text: r.error }); router.refresh(); })}>
            Send to my team for review
          </Button>
        )}

        {role === 'manager' && sendable && (
          data.clientApprovals ? (
            <section className="flex flex-col gap-3" aria-labelledby="send-title">
              <h4 id="send-title" className="text-sm">Send to your client</h4>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ap-channel">How</Label>
                  <Select id="ap-channel" value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
                    <option value="link">Copy a link</option>
                    <option value="email">Email</option>
                    <option value="whatsapp">WhatsApp</option>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ap-reviewer">Reviewer</Label>
                  <Select id="ap-reviewer" value={reviewerId} onChange={(e) => setReviewerId(e.target.value)}>
                    {channel === 'link' && <option value="">Anyone with the link</option>}
                    {data.reviewers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ap-pw">Password (optional)</Label>
                  <Input id="ap-pw" type="text" autoComplete="off" minLength={6} maxLength={100} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ap-note">Note to the client (optional)</Label>
                <Input id="ap-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Here's next week's Diwali post." />
              </div>
              {channel === 'whatsapp' && rv && !rv.waReady && <Alert tone="warning">{rv.optedOut ? `${rv.name} replied STOP, so WhatsApp is off for them.` : `Add ${rv.name}'s WhatsApp number and record their consent in workspace settings first.`}</Alert>}
              {channel !== 'link' && data.reviewers.length === 0 && <Alert tone="warning">Add a reviewer in workspace settings first.</Alert>}
              <Button className="self-start" disabled={pending || (channel !== 'link' && !rv) || (channel === 'whatsapp' && !rv?.waReady) || (password.length > 0 && password.length < 6)} onClick={send}>
                <Send /> {channel === 'link' ? 'Create approval link' : 'Send for approval'}
              </Button>
              <p className="text-xs text-muted-foreground">The link works once, expires in 14 days, and stops working for any version you edit afterwards.</p>
            </section>
          ) : (
            <Alert tone="info">Client approval links and WhatsApp approvals are on the Pro and Agency plans. <a className="underline" href="/app/billing">See plans</a></Alert>
          )
        )}

        {msg && <Alert tone={msg.tone === 'warning' ? 'warning' : msg.tone}>{msg.text}</Alert>}
        {link && (
          <div className="flex items-center gap-2">
            <Input readOnly value={link} aria-label="Approval link" onFocus={(e) => e.currentTarget.select()} />
            <Button variant="outline" size="icon" aria-label="Copy link" onClick={() => navigator.clipboard.writeText(link).then(() => setMsg({ tone: 'success', text: 'Link copied.' }))}><Copy /></Button>
          </div>
        )}

        <section className="flex flex-col gap-3" aria-labelledby="hist-title">
          <h4 id="hist-title" className="text-sm">Comments and history</h4>
          {data.comments.length === 0 && data.requests.length === 0 && <p className="text-sm text-muted-foreground">No comments yet.</p>}
          <ul className="flex flex-col gap-2 text-sm">
            {data.requests.map((r, i) => (
              <li key={`r${i}`} className="text-muted-foreground">
                {when(r.sentAt)}: sent by {r.channel}{r.reviewer ? ` to ${r.reviewer}` : ''} (version {r.version}) · <span className={r.decision === 'approved' ? 'text-emerald' : r.decision === 'changes_requested' ? 'text-coral' : ''}>{r.decision.replace('_', ' ')}</span>
              </li>
            ))}
            {data.comments.map((c, i) => (
              <li key={`c${i}`}><span className="font-semibold">{c.who}</span> <span className="text-xs text-muted-foreground">{when(c.at)}{c.source === 'whatsapp' ? ' · WhatsApp' : ''}</span><p className="whitespace-pre-wrap">{c.body}</p></li>
            ))}
          </ul>
          {role !== 'viewer' && (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await addCommentAction({ workspaceId, postId: data.postId, body: comment }); if (r.ok) { setComment(''); router.refresh(); } else setMsg({ tone: 'error', text: r.error }); }); }}>
              <Input aria-label="Add a comment" value={comment} maxLength={4000} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment for the team" />
              <Button type="submit" variant="secondary" disabled={pending || !comment.trim()}>Comment</Button>
            </form>
          )}
        </section>

        {data.versions.some((v) => v.diff) && (
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">Version changes</summary>
            <ol className="mt-3 flex flex-col gap-3">
              {data.versions.filter((v) => v.diff).map((v) => (
                <li key={v.version} className="rounded-md border p-3">
                  <p className="mb-1 text-xs text-muted-foreground">Version {v.version} · {when(v.at)}</p>
                  <p className="whitespace-pre-wrap">{v.diff!.map((p, i) => (p.kind === 'same' ? <span key={i}>{p.text}</span> : p.kind === 'added' ? <ins key={i} className="bg-emerald/15 text-emerald no-underline">{p.text}</ins> : <del key={i} className="text-coral">{p.text}</del>))}</p>
                </li>
              ))}
            </ol>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
