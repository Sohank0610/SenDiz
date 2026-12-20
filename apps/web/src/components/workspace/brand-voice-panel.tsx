'use client';
import { Alert, Button, Input, Label, Select } from '@sendiz/ui';
import { Loader2, Sparkles } from 'lucide-react';
import { useState, useTransition } from 'react';
import { learnVoiceAction, saveVoiceAction } from '@/server/ai';

export interface VoiceFields {
  tone: string;
  emojiLevel: number;
  hashtagStyle: string;
  avoidWords: string[];
  ctaStyle: string;
  summary: string;
}

/** Brand voice: learn it from sample posts (AI) or edit it by hand. Every AI call follows it. */
export function BrandVoicePanel({ workspaceId, initial, samples: initialSamples, version }: { workspaceId: string; initial: VoiceFields | null; samples: string[]; version: number }) {
  const [v, setV] = useState<VoiceFields>(initial ?? { tone: '', emojiLevel: 1, hashtagStyle: '', avoidWords: [], ctaStyle: '', summary: '' });
  const [samples, setSamples] = useState(initialSamples.join('\n---\n'));
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const list = samples.split(/\n-{3,}\n/).map((s) => s.trim()).filter(Boolean);

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="bv-samples">Sample posts (separate with a line of ---)</Label>
        <textarea id="bv-samples" className="min-h-32 rounded-md border border-input bg-white/[0.03] p-2 text-sm" value={samples} onChange={(e) => setSamples(e.target.value)} placeholder={'Our best post…\n---\nAnother post…\n---\nA third post…'} />
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={pending || list.length < 3} onClick={() => start(async () => {
            setMsg(null);
            const r = await learnVoiceAction({ workspaceId, samples: list });
            if (!r.ok) return setMsg({ tone: 'error', text: r.error });
            setV({ tone: r.data.tone, emojiLevel: r.data.emoji_level, hashtagStyle: r.data.hashtag_style, avoidWords: r.data.avoid_words, ctaStyle: r.data.cta_style, summary: r.data.summary });
            setMsg({ tone: 'success', text: 'Voice learned and saved. Adjust anything below.' });
          })}>
            {pending ? <Loader2 className="animate-spin" /> : <Sparkles />} Learn voice from {list.length} sample{list.length === 1 ? '' : 's'}
          </Button>
          <span className="text-xs text-muted-foreground">Needs at least 3. No credits used.</span>
        </div>
      </div>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveVoiceAction({ workspaceId, ...v });
          setMsg(r.ok ? { tone: 'success', text: 'Brand voice saved.' } : { tone: 'error', text: r.error });
        });
      }}>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="bv-summary">Summary</Label>
          <Input id="bv-summary" value={v.summary} maxLength={600} onChange={(e) => setV({ ...v, summary: e.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="bv-tone">Tone</Label>
          <Input id="bv-tone" value={v.tone} maxLength={200} placeholder="warm, direct, witty" onChange={(e) => setV({ ...v, tone: e.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="bv-emoji">Emojis</Label>
          <Select id="bv-emoji" value={v.emojiLevel} onChange={(e) => setV({ ...v, emojiLevel: Number(e.target.value) })}>
            <option value={0}>None</option>
            <option value={1}>Rare</option>
            <option value={2}>Some</option>
            <option value={3}>Lots</option>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="bv-hashtags">Hashtag style</Label>
          <Input id="bv-hashtags" value={v.hashtagStyle} maxLength={200} placeholder="2–3 at the end" onChange={(e) => setV({ ...v, hashtagStyle: e.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="bv-cta">Call to action style</Label>
          <Input id="bv-cta" value={v.ctaStyle} maxLength={200} placeholder="soft, question at the end" onChange={(e) => setV({ ...v, ctaStyle: e.target.value })} />
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="bv-avoid">Words to avoid (comma separated)</Label>
          <Input id="bv-avoid" value={v.avoidWords.join(', ')} onChange={(e) => setV({ ...v, avoidWords: e.target.value.split(',').map((w) => w.trim()).filter(Boolean).slice(0, 30) })} />
        </div>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" disabled={pending}>Save voice</Button>
          {version > 0 && <span className="text-xs text-muted-foreground">Version {version}</span>}
        </div>
      </form>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}
