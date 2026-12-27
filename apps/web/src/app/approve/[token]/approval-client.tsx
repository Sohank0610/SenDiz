'use client';
import { Alert, Badge, Button, Card, Label } from '@sendiz/ui';
import { PasswordInput } from '@/components/password-input';
import { Check, Lock, MessageSquare } from 'lucide-react';
import Image from 'next/image';
import { useState, useTransition } from 'react';
import type { PublicApproval } from '@/lib/approval-view';
import { decideApprovalAction, openApprovalAction } from '@/server/public-approval';

type Choice = { decision: 'approved' | 'changes_requested' | null; comment: string };

const fmt = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

export function ApprovalClient({ token, initial, needsPassword, preview = false }: { token: string; initial: PublicApproval | null; needsPassword: boolean; preview?: boolean }) {
  const [data, setData] = useState(initial);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ approved: number; changes: number; stale: number } | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [pending, start] = useTransition();

  if (!data) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
        <Card className="p-6">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await openApprovalAction(token, password);
                if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
              });
            }}
          >
            <div className="flex items-center gap-2"><Lock className="size-4 text-primary" /><h1 className="text-sm">Password needed</h1></div>
            <p className="text-sm text-muted-foreground">The sender protected these posts with a password. It was shared with you separately.</p>
            <Label htmlFor="pw">Password</Label>
            <PasswordInput id="pw" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" disabled={pending}>Open posts</Button>
          </form>
        </Card>
      </main>
    );
  }

  const open = data.items.filter((i) => i.decision === 'pending' && !i.stale);
  const set = (postId: string, c: Partial<Choice>) => setChoices((cur) => ({ ...cur, [postId]: { decision: cur[postId]?.decision ?? null, comment: cur[postId]?.comment ?? '', ...c } }));
  const chosen = open.filter((i) => choices[i.postId]?.decision);
  const missingComment = chosen.some((i) => choices[i.postId]!.decision === 'changes_requested' && !choices[i.postId]!.comment.trim());

  const submit = (all?: 'approved') =>
    start(async () => {
      setError(null);
      if (preview) return setError('This is a preview. Your client\u2019s buttons work exactly like this; nothing was sent.');
      const decisions = all
        ? open.map((i) => ({ postId: i.postId, decision: 'approved' as const, comment: choices[i.postId]?.comment || null }))
        : chosen.map((i) => ({ postId: i.postId, decision: choices[i.postId]!.decision!, comment: choices[i.postId]!.comment || null }));
      const r = await decideApprovalAction(token, needsPassword ? password : null, decisions);
      if (r.ok) setDone(r.data);
      else setError(r.error);
    });

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-8 px-4 pb-32 pt-10 sm:px-6">
      {preview && <Alert tone="info">Preview: this is the page your client opens from the link or WhatsApp. They don\u2019t need an account.</Alert>}
      <header className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          {data.logoUrl ? <Image src={data.logoUrl} alt="" width={40} height={40} unoptimized className="rounded-md" /> : null}
          <p className="text-sm text-muted-foreground">{data.workspaceName}</p>
        </div>
        <h1 className="text-2xl leading-tight sm:text-3xl">{open.length === 1 ? 'A post is waiting for your approval' : `${open.length} posts are waiting for your approval`}</h1>
        <p className="text-sm text-muted-foreground">
          {data.reviewerName ? `Hi ${data.reviewerName}. ` : ''}Approve each post or tell the team what to change. This link works once and expires on {fmt(data.expiresAt)}.
        </p>
        {data.note && <Alert tone="info">{data.note}</Alert>}
      </header>

      {done ? (
        <Card className="flex flex-col items-center gap-3 p-10 text-center">
          <Check className="size-8 text-emerald" aria-hidden />
          <h2 className="text-lg">Thank you</h2>
          <p className="text-sm text-muted-foreground">
            {[done.approved && `${done.approved} approved`, done.changes && `${done.changes} sent back with your notes`, done.stale && `${done.stale} changed since this link was sent and will be sent again`].filter(Boolean).join(', ')}. The team has been told. You can close this page.
          </p>
        </Card>
      ) : (
        <>
          {data.items.map((item) => {
            const c = choices[item.postId];
            const closed = item.decision !== 'pending' || item.stale;
            return (
              <Card key={item.postId} className="flex flex-col gap-5 p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">{item.scheduledAt ? `Planned for ${fmt(item.scheduledAt)}` : 'No time picked yet'}</p>
                  {closed && <Badge tone={item.stale ? 'warning' : 'default'}>{item.stale ? 'Changed since sent' : item.decision.replace('_', ' ')}</Badge>}
                </div>
                {item.changes && (
                  <div className="rounded-md border border-neon/30 bg-neon/5 p-3 text-sm">
                    <p className="mb-1 font-semibold">What changed since you last saw it</p>
                    <p className="whitespace-pre-wrap leading-relaxed">
                      {item.changes.map((p, i) => (p.kind === 'same' ? <span key={i}>{p.text}</span> : p.kind === 'added' ? <ins key={i} className="bg-emerald/15 text-emerald no-underline">{p.text}</ins> : <del key={i} className="text-coral">{p.text}</del>))}
                    </p>
                  </div>
                )}
                <div className="flex flex-col gap-4">
                  {item.targets.map((t, i) => (
                    <section key={i} className="rounded-md border p-4">
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-primary">{t.platform} · {t.channel}</p>
                      <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{t.text || item.baseText}</p>
                      {t.images.length > 0 && (
                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                          {t.images.map((src) => <Image key={src} src={src} alt="" width={320} height={320} unoptimized className="aspect-square w-full rounded-md object-cover" />)}
                        </div>
                      )}
                    </section>
                  ))}
                </div>
                {item.comments.length > 0 && (
                  <ul className="flex flex-col gap-2 border-t pt-4 text-sm">
                    {item.comments.map((cm, i) => (
                      <li key={i} className="flex gap-2"><MessageSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /><span><span className="font-semibold">{cm.who}:</span> {cm.body}</span></li>
                    ))}
                  </ul>
                )}
                {!closed && (
                  <fieldset className="flex flex-col gap-3 border-t pt-4">
                    <legend className="sr-only">Your decision</legend>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant={c?.decision === 'approved' ? 'default' : 'outline'} aria-pressed={c?.decision === 'approved'} onClick={() => set(item.postId, { decision: 'approved' })}>Approve</Button>
                      <Button type="button" variant={c?.decision === 'changes_requested' ? 'secondary' : 'outline'} aria-pressed={c?.decision === 'changes_requested'} onClick={() => set(item.postId, { decision: 'changes_requested' })}>Request changes</Button>
                    </div>
                    {c?.decision && (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`c-${item.postId}`}>{c.decision === 'changes_requested' ? 'What should change?' : 'Comment (optional)'}</Label>
                        <textarea id={`c-${item.postId}`} className="min-h-20 rounded-md border border-input bg-white/[0.03] p-2 text-sm" maxLength={4000} value={c.comment} onChange={(e) => set(item.postId, { comment: e.target.value })} required={c.decision === 'changes_requested'} />
                      </div>
                    )}
                  </fieldset>
                )}
              </Card>
            );
          })}

          {open.length > 0 && (
            <div className="glass fixed inset-x-0 bottom-0 z-10 border-x-0 border-b-0">
              <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <p className="text-sm text-muted-foreground">{chosen.length} of {open.length} answered</p>
                <div className="flex gap-2">
                  {open.length > 1 && <Button variant="outline" disabled={pending} onClick={() => submit('approved')}>Approve all</Button>}
                  <Button disabled={pending || chosen.length === 0 || missingComment} onClick={() => submit()}>Send my answers</Button>
                </div>
              </div>
              {error && <div className="mx-auto max-w-3xl px-4 pb-3 sm:px-6"><Alert tone="error">{error}</Alert></div>}
            </div>
          )}
        </>
      )}
      {!data.whiteLabel && <p className="text-center text-xs text-muted-foreground">Sent with SenDiz</p>}
    </main>
  );
}
