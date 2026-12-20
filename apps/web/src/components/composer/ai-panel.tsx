'use client';
import { PLATFORMS, type PlatformId } from '@sendiz/adapters/client';
import { LANGUAGES, type LanguageCode } from '@sendiz/ai/languages';
import { Alert, Button, Input, Label, Select, cn } from '@sendiz/ui';
import { Hash, Languages, Loader2, Repeat2, Sparkles } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import type { QuotaKind } from '@/lib/action';
import { captionsAction, hashtagsAction, repurposeAction, translateAction, usageAction } from '@/server/ai';
import { QuotaModal } from '../billing/quota-modal';

export interface AiVersion {
  channelId: string;
  text: string;
  thread: string[] | null;
  firstComment: string | null;
}

interface Meter {
  used: number;
  total: number;
  state: 'ok' | 'warn' | 'exhausted';
}

/**
 * AI writing tools in the composer: captions (1 credit), repurpose per channel (10), translate
 * (2 per version) and hashtags (1). Credits and limits are enforced on the server.
 */
export function AiPanel({
  workspaceId,
  defaultLanguage,
  baseText,
  channels,
  activeChannelId,
  activeText,
  onUseText,
  onApplyVersions,
  onAppendHashtags,
}: {
  workspaceId: string;
  defaultLanguage: LanguageCode;
  baseText: string;
  channels: Array<{ id: string; platform: string; displayName: string; text: string }>;
  activeChannelId: string | null;
  activeText: string;
  onUseText: (text: string) => void;
  onApplyVersions: (v: AiVersion[]) => void;
  onAppendHashtags: (tags: string[]) => void;
}) {
  const [lang, setLang] = useState<LanguageCode>(defaultLanguage);
  const [url, setUrl] = useState('');
  const [variants, setVariants] = useState<Array<{ text: string; hashtags: string[] }>>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [meter, setMeter] = useState<Meter | null>(null);
  const [note, setNote] = useState<{ tone: 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [quota, setQuota] = useState<{ kind: QuotaKind; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  const refreshMeter = () =>
    void usageAction({ workspaceId }).then((r) => {
      if (r.ok) setMeter(r.data.ai);
    });
  useEffect(refreshMeter, [workspaceId]);

  function call<T>(name: string, fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string; quota?: QuotaKind }>, then: (d: T) => void) {
    setNote(null);
    setBusy(name);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) {
        if (r.quota) setQuota({ kind: r.quota, message: r.error });
        else setNote({ tone: 'error', text: r.error });
        return;
      }
      then(r.data);
      refreshMeter();
    });
  }

  const activePlatform = channels.find((c) => c.id === activeChannelId)?.platform;
  const idea = (activeChannelId ? activeText : baseText).trim();
  const credits = meter ? Math.max(0, meter.total - meter.used) : null;

  return (
    <details className="rounded-md border p-3 text-sm" open={variants.length > 0}>
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <Sparkles className="size-4" /> Write with AI
        {meter && (
          <span className={cn('ml-auto text-xs font-normal', meter.state === 'ok' ? 'text-muted-foreground' : meter.state === 'warn' ? 'text-amber' : 'text-coral')}>
            {credits} of {meter.total} AI credits left
          </span>
        )}
      </summary>
      <div className="mt-3 grid gap-3">
        {meter?.state === 'warn' && (
          <Alert tone="warning">
            You've used {Math.round((meter.used / meter.total) * 100)}% of this month's AI credits. <a className="underline" href="/app/billing?pack=ai1000">Buy more</a> before you run out.
          </Alert>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="ai-lang">Language</Label>
            <Select id="ai-lang" value={lang} onChange={(e) => setLang(e.target.value as LanguageCode)} className="w-40">
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </Select>
          </div>
          <Button type="button" size="sm" variant="outline" disabled={!!busy || idea.length < 3} title="1 credit"
            onClick={() => call('captions', () => captionsAction({ workspaceId, idea, language: lang, platform: activePlatform }), (d) => {
              setVariants(d.result.variants);
              if (d.result.droppedLinks.length) setNote({ tone: 'info', text: `Removed ${d.result.droppedLinks.length} link(s) that weren't in your text.` });
            })}>
            {busy === 'captions' ? <Loader2 className="animate-spin" /> : <Sparkles />} 3 captions · 1
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!!busy || (!baseText.trim() && !url) || channels.length === 0} title="10 credits"
            onClick={() => call('repurpose', () => repurposeAction({ workspaceId, source: baseText, url: url || undefined, channelIds: channels.map((c) => c.id), language: lang }), (d) => {
              onApplyVersions(d.versions.map((v) => ({ channelId: v.channelId, text: v.text, thread: v.thread, firstComment: v.firstComment })));
              setNote({ tone: 'info', text: `Wrote a version for each channel${d.cached ? ' (from the last 24 h, no credits used)' : ''}. Review each tab before scheduling.` });
            })}>
            {busy === 'repurpose' ? <Loader2 className="animate-spin" /> : <Repeat2 />} Version per channel · 10
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!!busy || channels.length === 0 || channels.every((c) => !c.text.trim())} title="2 credits per channel"
            onClick={() => call('translate', () => translateAction({ workspaceId, language: lang, items: channels.filter((c) => c.text.trim()).map((c) => ({ channelId: c.id, text: c.text })) }), (d) => {
              onApplyVersions(d.result.translations.map((t) => ({ channelId: t.id, text: t.text, thread: null, firstComment: null })));
              setNote({ tone: 'info', text: `Translated ${d.result.translations.length} version(s). Threads were merged into one post; split again if needed.` });
            })}>
            {busy === 'translate' ? <Loader2 className="animate-spin" /> : <Languages />} Translate · {2 * Math.max(1, channels.filter((c) => c.text.trim()).length)}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!!busy || idea.length < 3} title="1 credit"
            onClick={() => call('hashtags', () => hashtagsAction({ workspaceId, text: idea, platform: activePlatform ?? channels[0]?.platform ?? 'linkedin', language: lang }), (d) => setTags(d.result.hashtags))}>
            {busy === 'hashtags' ? <Loader2 className="animate-spin" /> : <Hash />} Hashtags · 1
          </Button>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ai-url">Repurpose from a link (optional)</Label>
          <Input id="ai-url" type="url" inputMode="url" placeholder="https://your-blog.example/post" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        {note && <Alert tone={note.tone}>{note.text}</Alert>}
        {variants.length > 0 && (
          <ul className="grid gap-2" aria-label="Caption ideas">
            {variants.map((v, i) => (
              <li key={i} className="grid gap-2 rounded-md border p-2">
                <p className="whitespace-pre-wrap">{v.text}</p>
                {v.hashtags.length > 0 && <p className="text-xs text-muted-foreground">{v.hashtags.map((h) => `#${h}`).join(' ')}</p>}
                <Button type="button" size="sm" variant="ghost" className="justify-self-start" onClick={() => onUseText(v.hashtags.length ? `${v.text}\n\n${v.hashtags.map((h) => `#${h}`).join(' ')}` : v.text)}>
                  Use this{activeChannelId ? ` for ${PLATFORMS[activePlatform as PlatformId]?.name ?? 'this channel'}` : ''}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{tags.map((h) => `#${h}`).join(' ')}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => { onAppendHashtags(tags); setTags([]); }}>Add to post</Button>
          </div>
        )}
      </div>
      {quota && <QuotaModal kind={quota.kind} message={quota.message} onClose={() => setQuota(null)} />}
    </details>
  );
}
