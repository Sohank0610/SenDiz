'use client';
import { charLimit, PLATFORMS, type PlatformId } from '@sendiz/adapters/client';
import { Alert, Label, Select } from '@sendiz/ui';
import { Copy } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Turnstile } from '@/components/turnstile';

const area = 'min-h-32 w-full rounded-md border border-input bg-white/[0.03] p-3 text-[15px] leading-relaxed outline-none focus-visible:border-primary';
const btn = 'rounded-md bg-primary px-6 py-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-primary-foreground disabled:opacity-50';

export function AiTool({ tool, siteKey, nonce }: { tool: 'caption-generator' | 'hindi-caption-generator' | 'hashtag-generator'; siteKey?: string; nonce?: string }) {
  const [text, setText] = useState('');
  const [language, setLanguage] = useState<'en' | 'hi' | 'hinglish'>(tool === 'hindi-caption-generator' ? 'hi' : 'en');
  const [platform, setPlatform] = useState<'instagram' | 'linkedin' | 'x'>('instagram');
  const [token, setToken] = useState<string | undefined>();
  const [out, setOut] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      setError(null);
      const res = await fetch('/api/tools', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, text, language, platform, turnstileToken: token }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string; captions?: string[]; hashtags?: string[] };
      if (!res.ok) return setError(j.error ?? 'Something went wrong.');
      setOut(j.captions ?? (j.hashtags ? [j.hashtags.map((h) => `#${h}`).join(' ')] : []));
    });
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tool-text">{tool === 'hashtag-generator' ? 'Your post or topic' : 'What is the post about?'}</Label>
        <textarea id="tool-text" className={area} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} placeholder="New monsoon menu: 5 chai flavours, launching Friday at our Pune café." />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tool-platform">Platform</Label>
          <Select id="tool-platform" className="w-40" value={platform} onChange={(e) => setPlatform(e.target.value as typeof platform)}>
            <option value="instagram">Instagram</option>
            <option value="linkedin">LinkedIn</option>
            <option value="x">X</option>
          </Select>
        </div>
        {tool === 'hindi-caption-generator' && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tool-lang">Script</Label>
            <Select id="tool-lang" className="w-48" value={language} onChange={(e) => setLanguage(e.target.value as typeof language)}>
              <option value="hi">Hindi (देवनागरी)</option>
              <option value="hinglish">Hinglish (Roman)</option>
            </Select>
          </div>
        )}
        <button type="button" className={btn} disabled={pending || text.trim().length < 3} onClick={run}>{pending ? 'Writing…' : tool === 'hashtag-generator' ? 'Suggest hashtags' : 'Write captions'}</button>
      </div>
      <Turnstile siteKey={siteKey} nonce={nonce} onToken={setToken} />
      {error && <Alert tone="error">{error}</Alert>}
      {out.length > 0 && (
        <ul className="flex flex-col gap-3" aria-live="polite">
          {out.map((o, i) => (
            <li key={i} className="glass flex items-start justify-between gap-3 rounded-lg p-4">
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{o}</p>
              <button type="button" aria-label="Copy" className="shrink-0 text-muted-foreground hover:text-primary" onClick={() => navigator.clipboard.writeText(o)}><Copy className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">Want this in your brand’s voice, for every channel, with client approval? <Link className="text-primary underline" href="/signup">Start free</Link>.</p>
    </div>
  );
}

const COUNTED: PlatformId[] = ['x', 'bluesky', 'threads', 'mastodon', 'instagram', 'linkedin', 'tiktok', 'gbp', 'pinterest', 'facebook', 'youtube', 'telegram', 'discord'];

/** Counts graphemes the way platforms do (an emoji or a Devanagari cluster can be several code points). */
function length(s: string): number {
  try {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].length;
  } catch {
    return [...s].length;
  }
}

export function CharacterCounter() {
  const [text, setText] = useState('');
  const n = length(text);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cc-text">Your post</Label>
        <textarea id="cc-text" className={`${area} min-h-48`} value={text} onChange={(e) => setText(e.target.value)} />
        <p className="text-sm text-muted-foreground">{n} characters</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {COUNTED.map((p) => {
          const lim = charLimit(p) ?? 0;
          const over = n > lim;
          return (
            <li key={p} className={`glass flex items-center justify-between rounded-md px-4 py-3 text-sm ${over ? 'border-coral/50' : ''}`}>
              <span>{PLATFORMS[p].name}</span>
              <span className={over ? 'text-coral' : 'text-muted-foreground'}>{n} / {lim.toLocaleString('en-IN')}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function PostPreviewer() {
  const [text, setText] = useState('Our monsoon menu is here ☔ 5 new chai flavours, from Friday.\n\nWhich one are you trying first?');
  const previews: { p: PlatformId; title: string }[] = [
    { p: 'x', title: 'X' },
    { p: 'linkedin', title: 'LinkedIn' },
    { p: 'instagram', title: 'Instagram caption' },
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pp-text">Your post</Label>
        <textarea id="pp-text" className={`${area} min-h-64`} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="flex flex-col gap-4">
        {previews.map(({ p, title }) => {
          const lim = charLimit(p) ?? 0;
          const n = length(text);
          // LinkedIn shows about 210 characters before "…see more"; Instagram about 125 before "more".
          const fold = p === 'linkedin' ? 210 : p === 'instagram' ? 125 : null;
          const shown = fold && n > fold ? `${[...text].slice(0, fold).join('')}… more` : text;
          return (
            <section key={p} className="rounded-lg border border-white/10 bg-white p-4 text-[#0f1419]">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#536471]">{title}</p>
              <div className="mb-2 flex items-center gap-2"><span className="size-8 rounded-full bg-[#cfd9de]" aria-hidden /><span className="text-sm font-semibold">Your brand</span></div>
              <p className="whitespace-pre-wrap text-[15px] leading-snug">{shown}</p>
              <p className={`mt-2 text-xs ${n > lim ? 'text-[#c0283e]' : 'text-[#536471]'}`}>{n > lim ? `${n - lim} characters over the ${lim.toLocaleString('en-IN')} limit` : `${n} / ${lim.toLocaleString('en-IN')}`}</p>
            </section>
          );
        })}
      </div>
    </div>
  );
}
