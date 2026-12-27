'use client';
import { PLATFORMS, charLimit, countChars, splitIntoThread, type PlatformId } from '@sendiz/adapters/client';
import { Alert, Badge, Button, Card, CardContent, Input, Label, cn } from '@sendiz/ui';
import { CalendarClock, ImagePlus, Loader2, Repeat2, RotateCcw, Send, Sparkles, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { ComposerChannel, ComposerPost } from '@/lib/composer-data';
import { uploadAll, uploadFile } from '@/lib/upload-client';
import { mediaStatusAction } from '@/server/media';
import { deletePostAction, nextFreeSlotAction, repostAction, retryTargetAction, savePostAction, schedulePostAction } from '@/server/posts';
import type { LanguageCode } from '@sendiz/ai/languages';
import type { QuotaKind } from '@/lib/action';
import { QuotaModal } from '../billing/quota-modal';
import { PlatformIcon } from '../workspace/platform-icon';
import { AiPanel } from './ai-panel';
import { Preview } from './preview';

interface Override {
  text?: string;
  threadOn?: boolean;
  thread?: string[];
  firstComment?: string;
}

interface Media {
  id: string;
  name: string;
  mime: string;
  scanStatus: 'pending' | 'clean' | 'infected' | 'rejected' | 'uploading';
  rejectReason?: string | null;
  previewUrl?: string | null;
  progress?: number;
}

type Issues = { channelId: string; channelName: string; issues: { code: string; message: string }[] }[];

const THREADS: PlatformId[] = ['x', 'bluesky', 'mastodon', 'threads'];
const FIRST_COMMENT: PlatformId[] = ['x', 'linkedin', 'bluesky', 'mastodon'];

function toLocalInput(iso: string, timeZone: string) {
  const d = new Date(iso);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function Composer({
  workspace,
  channels,
  canSchedule,
  post,
  retryTargetId,
  initialLocal,
  initialText,
}: {
  workspace: { id: string; slug: string; timezone: string; primaryLanguage: string };
  channels: ComposerChannel[];
  canSchedule: boolean;
  post: ComposerPost | null;
  retryTargetId?: string | null;
  initialLocal: string;
  /** Prefilled idea (e.g. "Draft a post" from the festival calendar). */
  initialText?: string;
}) {
  const router = useRouter();
  const [postId, setPostId] = useState<string | null>(post?.id ?? null);
  const [baseText, setBaseText] = useState(post?.baseText ?? initialText ?? '');
  const [selected, setSelected] = useState<string[]>(post && (post.targets.length || channels.length === 0) ? post.targets.map((t) => t.channelId) : channels.filter((c) => c.status === 'connected').map((c) => c.id).slice(0, 3));
  const [overrides, setOverrides] = useState<Record<string, Override>>(() => {
    const o: Record<string, Override> = {};
    for (const t of post?.targets ?? []) {
      o[t.channelId] = {
        ...(t.text !== post!.baseText ? { text: t.text } : {}),
        ...(t.thread?.length ? { threadOn: true, thread: t.thread } : {}),
        ...(t.firstComment ? { firstComment: t.firstComment } : {}),
      };
    }
    return o;
  });
  const [active, setActive] = useState<string | 'all'>('all');
  const [media, setMedia] = useState<Media[]>(post?.media.map((m) => ({ ...m })) ?? []);
  const [utm, setUtm] = useState(post?.utmCampaign ?? '');
  const [evergreen, setEvergreen] = useState<number | null>(post?.evergreenEveryDays ?? null);
  const evergreenOk = evergreen === null || (Number.isInteger(evergreen) && evergreen >= 7 && evergreen <= 365);
  const [when, setWhen] = useState(initialLocal);
  const [issues, setIssues] = useState<Issues>([]);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [quota, setQuota] = useState<{ kind: QuotaKind; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [pending, start] = useTransition();
  const locked = post?.status === 'published' || post?.status === 'publishing';
  const dirty = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);
  const retryTarget = post?.targets.find((t) => t.id === retryTargetId);
  const failed = post?.targets.filter((t) => t.status === 'failed') ?? [];

  const targetFor = useCallback(
    (channelId: string) => {
      const c = byId.get(channelId)!;
      const o = overrides[channelId] ?? {};
      const platform = c.platform as PlatformId;
      const text = o.text ?? baseText;
      const thread = THREADS.includes(platform) && o.threadOn ? (o.thread ?? []).filter((p) => p.trim()) : null;
      return { channelId, text, thread, mediaIds: media.filter((m) => m.scanStatus !== 'uploading').map((m) => m.id), firstComment: FIRST_COMMENT.includes(platform) ? o.firstComment || null : null };
    },
    [byId, overrides, baseText, media],
  );

  const payload = useCallback(
    () => ({
      workspaceId: workspace.id,
      postId,
      baseText,
      targets: selected.filter((id) => byId.has(id)).map(targetFor),
      utmCampaign: utm || undefined,
      evergreenEveryDays: evergreenOk ? evergreen : null,
    }),
    [workspace.id, postId, baseText, selected, byId, targetFor, utm, evergreen, evergreenOk],
  );

  const save = useCallback(async () => {
    if (locked) return postId;
    setSaving(true);
    const r = await savePostAction(payload());
    setSaving(false);
    if (!r.ok) {
      setMsg({ tone: 'error', text: r.error });
      return null;
    }
    dirty.current = false;
    setSavedAt(new Date(r.data.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    if (!postId) {
      setPostId(r.data.postId);
      window.history.replaceState(null, '', `/app/w/${workspace.slug}/compose/${r.data.postId}`);
    }
    return r.data.postId;
  }, [locked, payload, postId, workspace.slug]);

  // Autosave 2 s after the last change (spec Phase 2 step 5).
  useEffect(() => {
    if (locked) return;
    if (!baseText.trim() && !media.length && !postId) return;
    dirty.current = true;
    const t = setTimeout(() => void save(), 2000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save on content changes only
  }, [baseText, selected, overrides, media, utm, evergreen]);

  // Poll the virus scan / processing status of new uploads.
  useEffect(() => {
    const waiting = media.filter((m) => m.scanStatus === 'pending').map((m) => m.id);
    if (!waiting.length) return;
    const t = setInterval(async () => {
      const r = await mediaStatusAction({ workspaceId: workspace.id, ids: waiting });
      if (!r.ok || !r.data.some((x) => x.scanStatus !== 'pending')) return; // nothing new: don't trigger autosave
      setMedia((cur) => cur.map((m) => {
        const s = r.data.find((x) => x.id === m.id);
        return s ? { ...m, scanStatus: s.scanStatus, rejectReason: s.rejectReason, previewUrl: s.previewUrl } : m;
      }));
    }, 2000);
    return () => clearInterval(t);
  }, [media, workspace.id]);

  const schedule = useCallback(
    (local: string | 'now') =>
      start(async () => {
        setMsg(null);
        setIssues([]);
        const id = await save();
        if (!id) return;
        const r = await schedulePostAction({ workspaceId: workspace.id, postId: id, local });
        if (!r.ok) {
          if (r.quota) return setQuota({ kind: r.quota, message: r.error });
          return setMsg({ tone: 'error', text: r.error });
        }
        if ('issues' in r.data) {
          setIssues(r.data.issues);
          return setMsg({ tone: 'error', text: 'Fix the highlighted problems before scheduling.' });
        }
        if (r.data.pendingApproval) {
          setMsg({ tone: 'info', text: 'Time saved. This workspace needs client approval, so the post will be scheduled as soon as it is approved. Send it for approval below.' });
          if (!post) router.replace(`/app/w/${workspace.slug}/compose/${id}`);
          router.refresh();
          return;
        }
        if (r.data.warnings.length) {
          // Scheduled, but X credits are short: say so before leaving the composer.
          setMsg({ tone: 'info', text: `Scheduled. ${r.data.warnings.join(' ')}` });
          setQuota({ kind: 'x', message: r.data.warnings.join(' ') });
          return;
        }
        router.push(`/app/w/${workspace.slug}/calendar?scheduled=1`);
        router.refresh();
      }),
    [save, workspace.id, workspace.slug, router, post],
  );

  // Ctrl/Cmd+Enter = schedule (B10).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSchedule && when) {
        e.preventDefault();
        schedule(when);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [schedule, when, canSchedule]);

  async function addFiles(files: File[]) {
    setMsg(null);
    // Show everything at once, with the picture from this device, then upload in parallel.
    const items = files.slice(0, 10 - media.length).map((file) => ({ file, tmp: `tmp-${crypto.randomUUID()}`, local: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }));
    setMedia((m) => [...m, ...items.map(({ file, tmp, local }) => ({ id: tmp, name: file.name, mime: file.type, scanStatus: 'uploading' as const, previewUrl: local, progress: 0 }))]);
    await uploadAll(items, async ({ file, tmp, local }) => {
      const r = await uploadFile(workspace.id, file, (progress) => setMedia((m) => m.map((x) => (x.id === tmp ? { ...x, progress } : x))));
      setMedia((m) => (r.ok ? m.map((x) => (x.id === tmp ? { ...x, id: r.assetId, scanStatus: r.scanStatus, previewUrl: local ?? r.previewUrl } : x)) : m.filter((x) => x.id !== tmp)));
      if (!r.ok) {
        if (local) URL.revokeObjectURL(local);
        setMsg({ tone: 'error', text: `${file.name}: ${r.error}` });
      }
    });
  }

  const setOv = (id: string, patch: Partial<Override>) => setOverrides((o) => ({ ...o, [id]: { ...o[id], ...patch } }));
  const activeChannel = active === 'all' ? null : byId.get(active);
  const activeOv = activeChannel ? (overrides[activeChannel.id] ?? {}) : {};
  const editorText = activeChannel ? (activeOv.text ?? baseText) : baseText;
  const issuesFor = (id: string) => issues.find((i) => i.channelId === id)?.issues ?? [];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid content-start gap-4">
        {channels.length === 0 && (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <p className="text-sm"><b>No channel connected yet.</b> You can write and save drafts now. Connect a channel to publish or schedule them.</p>
              <Button asChild size="sm"><a href={`/app/w/${workspace.slug}/settings#channels`}>Connect a channel</a></Button>
            </CardContent>
          </Card>
        )}
        {retryTarget && retryTarget.status === 'failed' && (
          <Alert tone="error">
            <p className="font-medium">Publishing to {byId.get(retryTarget.channelId)?.displayName ?? 'a channel'} failed</p>
            <p>{retryTarget.lastErrorMessage}</p>
            {canSchedule && (
              <Button size="sm" className="mt-2" disabled={pending} onClick={() => start(async () => {
                await save();
                const r = await retryTargetAction({ workspaceId: workspace.id, targetId: retryTarget.id });
                if (!r.ok) return setMsg({ tone: 'error', text: r.error });
                if (r.data.issues) return setIssues(r.data.issues);
                setMsg({ tone: 'success', text: 'Retrying now. It will publish within a minute.' });
                router.refresh();
              })}><RotateCcw /> Fix saved, retry now</Button>
            )}
          </Alert>
        )}
        {!retryTarget && failed.length > 0 && <Alert tone="error">{failed.length} channel{failed.length > 1 ? 's' : ''} failed: {failed.map((f) => f.lastErrorMessage).join(' · ')}</Alert>}
        {locked && (
          <Alert tone="info">
            <p>{post?.status === 'publishing' ? 'This post is being published right now.' : 'This post has been published and can no longer be edited.'}</p>
            {post?.status === 'published' && (
              <Button type="button" size="sm" className="mt-2" disabled={pending} onClick={() => start(async () => {
                const r = await repostAction({ workspaceId: workspace.id, postId: post.id });
                if (!r.ok) return setMsg({ tone: 'error', text: r.error });
                router.push(`/app/w/${workspace.slug}/compose/${r.data.postId}`);
              })}><Repeat2 /> Repost</Button>
            )}
          </Alert>
        )}

        <fieldset disabled={locked} className="grid gap-4">
          <div className="grid gap-2">
            {channels.length > 0 && <Label>Post to</Label>}
            <div className="flex flex-wrap gap-2">
              {channels.map((c) => {
                const on = selected.includes(c.id);
                return (
                  <button key={c.id} type="button" onClick={() => setSelected((s) => (on ? s.filter((x) => x !== c.id) : [...s, c.id]))} aria-pressed={on}
                    className={cn('flex items-center gap-2 rounded-full border px-3 py-1 text-sm', on ? 'border-primary bg-accent' : 'opacity-60 hover:opacity-100', issuesFor(c.id).length && 'border-coral/40')}>
                    <PlatformIcon platform={c.platform} className="size-5" /> {c.displayName}
                    {c.status === 'expiring' && <Badge tone="warning">expiring</Badge>}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex gap-1 overflow-x-auto border-b" role="tablist" aria-label="Edit per channel">
            <button role="tab" aria-selected={active === 'all'} className={cn('whitespace-nowrap border-b-2 px-3 py-1.5 text-sm', active === 'all' ? 'border-primary font-medium' : 'border-transparent')} onClick={() => setActive('all')}>All channels</button>
            {selected.map((id) => byId.get(id)).filter(Boolean).map((c) => (
              <button key={c!.id} role="tab" aria-selected={active === c!.id} className={cn('flex items-center gap-1 whitespace-nowrap border-b-2 px-3 py-1.5 text-sm', active === c!.id ? 'border-primary font-medium' : 'border-transparent')} onClick={() => setActive(c!.id)}>
                <PlatformIcon platform={c!.platform} className="size-4 text-[8px]" /> {PLATFORMS[c!.platform as PlatformId]?.name}
                {overrides[c!.id]?.text !== undefined && <span className="size-1.5 rounded-full bg-primary" title="Customised" />}
              </button>
            ))}
          </div>

          <div className="grid gap-2">
            <textarea
              aria-label={activeChannel ? `Text for ${activeChannel.displayName}` : 'Post text'}
              className="min-h-40 w-full rounded-md border border-input bg-white/[0.03] p-3 text-sm focus-visible:outline-2"
              placeholder={activeChannel ? `Customise for ${activeChannel.displayName}…` : 'What do you want to share?'}
              value={editorText}
              onChange={(e) => (activeChannel ? setOv(activeChannel.id, { text: e.target.value }) : setBaseText(e.target.value))}
            />
            {activeChannel && activeOv.text !== undefined && (
              <button type="button" className="justify-self-start text-xs text-muted-foreground underline" onClick={() => setOv(activeChannel.id, { text: undefined })}>Use the shared text again</button>
            )}
            <div className="flex flex-wrap gap-3 text-xs">
              {selected.map((id) => byId.get(id)).filter(Boolean).map((c) => {
                const platform = c!.platform as PlatformId;
                const t = targetFor(c!.id);
                const limit = charLimit(platform, { maxChars: c!.maxChars ?? undefined }, media.length > 0);
                const n = countChars(platform, t.text);
                return (
                  <span key={c!.id} className={cn('flex items-center gap-1', limit && n > limit ? 'font-semibold text-coral' : 'text-muted-foreground')}>
                    <PlatformIcon platform={platform} className="size-4 text-[8px]" /> {n}{limit ? `/${limit}` : ''}
                  </span>
                );
              })}
            </div>
          </div>

          <AiPanel
            workspaceId={workspace.id}
            defaultLanguage={workspace.primaryLanguage as LanguageCode}
            baseText={baseText}
            channels={selected.map((id) => byId.get(id)).filter(Boolean).map((c) => ({ id: c!.id, platform: c!.platform, displayName: c!.displayName, text: targetFor(c!.id).text }))}
            activeChannelId={activeChannel?.id ?? null}
            activeText={editorText}
            onUseText={(text) => (activeChannel ? setOv(activeChannel.id, { text }) : setBaseText(text))}
            onApplyVersions={(vs) =>
              setOverrides((o) => {
                const next = { ...o };
                for (const v of vs) next[v.channelId] = { ...o[v.channelId], text: v.text, threadOn: Boolean(v.thread?.length), thread: v.thread ?? [], ...(v.firstComment ? { firstComment: v.firstComment } : {}) };
                return next;
              })
            }
            onAppendHashtags={(tags) => {
              const line = tags.map((t) => `#${t}`).join(' ');
              if (activeChannel) setOv(activeChannel.id, { text: `${editorText.trimEnd()}\n\n${line}` });
              else setBaseText(`${baseText.trimEnd()}\n\n${line}`);
            }}
          />

          {activeChannel && THREADS.includes(activeChannel.platform as PlatformId) && (
            <div className="grid gap-2 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={Boolean(activeOv.threadOn)} onChange={(e) => setOv(activeChannel.id, { threadOn: e.target.checked, thread: activeOv.thread ?? [''] })} />
                Thread mode (up to 25 parts)
              </label>
              {activeOv.threadOn && (
                <>
                  {(activeOv.thread ?? []).map((part, i) => (
                    <div key={i} className="flex gap-2">
                      <textarea aria-label={`Thread part ${i + 2}`} className="min-h-16 flex-1 rounded-md border p-2 text-sm" value={part} onChange={(e) => setOv(activeChannel.id, { thread: (activeOv.thread ?? []).map((p, j) => (j === i ? e.target.value : p)) })} />
                      <Button type="button" size="icon" variant="ghost" aria-label="Remove part" onClick={() => setOv(activeChannel.id, { thread: (activeOv.thread ?? []).filter((_, j) => j !== i) })}><X /></Button>
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={(activeOv.thread?.length ?? 0) >= 24} onClick={() => setOv(activeChannel.id, { thread: [...(activeOv.thread ?? []), ''] })}>Add part</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => {
                      const parts = splitIntoThread(activeChannel.platform as PlatformId, editorText, { maxChars: activeChannel.maxChars ?? undefined });
                      setOv(activeChannel.id, { text: parts[0] ?? '', thread: parts.slice(1, 25), threadOn: true });
                    }}><Sparkles /> Split long text into a thread</Button>
                  </div>
                </>
              )}
            </div>
          )}

          {activeChannel && FIRST_COMMENT.includes(activeChannel.platform as PlatformId) && (
            <div className="grid gap-1.5">
              <Label htmlFor="first-comment">First comment (optional)</Label>
              <Input id="first-comment" placeholder="Link or hashtags to post as the first reply" value={activeOv.firstComment ?? ''} onChange={(e) => setOv(activeChannel.id, { firstComment: e.target.value })} />
            </div>
          )}

          <div className="grid gap-2">
            <div className="flex flex-wrap gap-2">
              {media.map((m) => (
                <div key={m.id} className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-md border bg-muted text-[10px]">
                  {m.previewUrl && m.mime.startsWith('image/') ? (
                    // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
                    <img src={m.previewUrl} alt={m.name} className="h-full w-full object-cover" />
                  ) : (
                    <span className="p-1 text-center">{m.scanStatus === 'uploading' ? `Uploading ${m.progress ?? 0}%` : m.scanStatus === 'pending' ? 'Checking…' : m.scanStatus === 'clean' ? m.name : 'Blocked'}</span>
                  )}
                  {m.scanStatus === 'uploading' && m.previewUrl && <span className="absolute inset-x-0 bottom-0 bg-black/80 text-center text-white">{m.progress ?? 0}%</span>}
                  {(m.scanStatus === 'uploading' || m.scanStatus === 'pending') && <Loader2 className="absolute right-1 top-1 size-3 animate-spin" />}
                  {(m.scanStatus === 'infected' || m.scanStatus === 'rejected') && <span className="absolute inset-x-0 bottom-0 bg-coral px-1 text-white" title={m.rejectReason ?? ''}>Blocked</span>}
                  <button type="button" aria-label={`Remove ${m.name}`} className="absolute left-1 top-1 rounded bg-black/80" onClick={() => setMedia((cur) => cur.filter((x) => x.id !== m.id))}><X className="size-3" /></button>
                </div>
              ))}
              <button type="button" onClick={() => fileInput.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(Array.from(e.dataTransfer.files)); }}
                className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-xs text-muted-foreground hover:border-primary">
                <ImagePlus className="size-5" /> Add media
              </button>
              <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void addFiles(files); }} />
            </div>
            {media.some((m) => m.rejectReason) && <p className="text-xs text-coral">{media.filter((m) => m.rejectReason).map((m) => `${m.name}: ${m.rejectReason}`).join(' · ')}</p>}
          </div>

          <details className="rounded-md border p-3 text-sm">
            <summary className="cursor-pointer font-medium">Tracking and recycling</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="utm">UTM campaign</Label>
                <Input id="utm" placeholder="diwali-sale" value={utm} onChange={(e) => setUtm(e.target.value.replace(/[^\w-]/g, ''))} />
                <p className="text-xs text-muted-foreground">Adds utm_source (the platform), utm_medium=social and utm_campaign to every link.</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="evergreen">Evergreen: repost every … days</Label>
                <Input id="evergreen" aria-invalid={!evergreenOk} type="number" min={7} max={365} placeholder="Off" value={evergreen ?? ''} onChange={(e) => setEvergreen(e.target.value ? Number(e.target.value) : null)} />
                <p className={cn('text-xs', evergreenOk ? 'text-muted-foreground' : 'text-coral')}>{evergreenOk ? 'From 7 to 365 days. A copy is scheduled each time the post is published.' : 'Enter 7 to 365 days. Reposting stays off until then.'}</p>
              </div>
            </div>
          </details>
        </fieldset>

        {issues.length > 0 && (
          <Alert tone="error">
            <ul className="grid gap-1">
              {issues.flatMap((i) => i.issues.map((x, k) => <li key={`${i.channelId}-${k}`}><b>{i.channelName}:</b> {x.message}</li>))}
            </ul>
          </Alert>
        )}
        {msg && <Alert tone={msg.tone === 'info' ? 'info' : msg.tone}>{msg.text}</Alert>}
        {quota && <QuotaModal kind={quota.kind} message={quota.message} onClose={() => setQuota(null)} />}

        {!locked && (
          <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
            <div className="grid gap-1.5">
              <Label htmlFor="when">Schedule for ({workspace.timezone})</Label>
              <Input id="when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="w-56" />
            </div>
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => start(async () => {
              const r = await nextFreeSlotAction({ workspaceId: workspace.id });
              if (r.ok && r.data.at) setWhen(toLocalInput(r.data.at, workspace.timezone));
              else setMsg({ tone: 'info', text: 'No free posting slot found. Add slots in workspace settings.' });
            })}><CalendarClock /> Next free slot</Button>
            <div className="ml-auto flex flex-wrap gap-2">
              <span className="self-center text-xs text-muted-foreground" aria-live="polite">{saving ? 'Saving…' : savedAt ? `Saved ${savedAt}` : ''}</span>
              {postId && (
                <Button type="button" variant="ghost" size="icon" aria-label="Delete post" disabled={pending} onClick={() => {
                  if (!window.confirm('Delete this post?')) return;
                  start(async () => {
                    const r = await deletePostAction({ workspaceId: workspace.id, postId });
                    if (r.ok) router.push(`/app/w/${workspace.slug}/calendar`);
                  });
                }}><Trash2 /></Button>
              )}
              <Button type="button" variant="outline" disabled={pending || saving} onClick={() => void save()}>Save draft</Button>
              {canSchedule ? (
                <>
                  <Button type="button" variant="outline" disabled={pending || !selected.length} onClick={() => schedule('now')}><Send /> Publish now</Button>
                  <Button type="button" disabled={pending || !when || !selected.length} onClick={() => schedule(when)} title="Ctrl/⌘ + Enter">Schedule</Button>
                </>
              ) : (
                <span className="self-center text-xs text-muted-foreground">A manager schedules this draft.</span>
              )}
            </div>
          </div>
        )}
      </div>

      <aside className="grid content-start gap-3" aria-label="Previews">
        <h2 className="text-sm font-semibold">Preview</h2>
        {selected.length === 0 && <p className="text-sm text-muted-foreground">Pick a channel to see a preview.</p>}
        {selected.map((id) => byId.get(id)).filter(Boolean).map((c) => {
          const t = targetFor(c!.id);
          return <Preview key={c!.id} channel={c!} text={t.text} thread={t.thread} firstComment={t.firstComment} media={media.filter((m) => m.previewUrl).map((m) => m.previewUrl!)} />;
        })}
      </aside>
    </div>
  );
}
