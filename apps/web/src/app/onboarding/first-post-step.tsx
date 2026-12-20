'use client';
import { LANGUAGES, type LanguageCode } from '@sendiz/ai/languages';
import { Alert, Button, Label, Select } from '@sendiz/ui';
import { Loader2, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { captionsAction } from '@/server/ai';
import { finishAiStepAction } from '@/server/org';
import { savePostAction } from '@/server/posts';

/** Onboarding step 5: a first post written by AI in the brand's language (1 credit). */
export function FirstPostStep({ workspace, channelIds, onSkip }: { workspace: { id: string; slug: string; primaryLanguage: string }; channelIds: string[]; onSkip: () => void }) {
  const router = useRouter();
  const [idea, setIdea] = useState('');
  const [lang, setLang] = useState<LanguageCode>(workspace.primaryLanguage as LanguageCode);
  const [variants, setVariants] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="idea">What&apos;s happening at your business?</Label>
        <textarea id="idea" className="min-h-24 rounded-md border border-input bg-white/[0.03] p-2 text-sm" maxLength={1000} placeholder="We're launching a monsoon menu with 5 new chai flavours this Friday." value={idea} onChange={(e) => setIdea(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="lang">Language</Label>
          <Select id="lang" value={lang} onChange={(e) => setLang(e.target.value as LanguageCode)} className="w-40">
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </Select>
        </div>
        <Button type="button" disabled={pending || idea.trim().length < 3} onClick={() => start(async () => {
          setError(null);
          const r = await captionsAction({ workspaceId: workspace.id, idea, language: lang });
          if (!r.ok) return setError(r.error);
          setVariants(r.data.result.variants.map((v) => (v.hashtags.length ? `${v.text}\n\n${v.hashtags.map((h) => `#${h}`).join(' ')}` : v.text)));
        })}>
          {pending ? <Loader2 className="animate-spin" /> : <Sparkles />} Write 3 options · 1 credit
        </Button>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {variants.length > 0 && (
        <ul className="grid gap-2" aria-label="Drafts">
          {variants.map((text, i) => (
            <li key={i} className="grid gap-2 rounded-md border p-3 text-sm">
              <p className="whitespace-pre-wrap">{text}</p>
              <Button type="button" size="sm" className="justify-self-start" disabled={pending} onClick={() => start(async () => {
                const r = await savePostAction({ workspaceId: workspace.id, postId: null, baseText: text, targets: channelIds.map((channelId) => ({ channelId, text, mediaIds: [] })) });
                if (!r.ok) return setError(r.error);
                await finishAiStepAction(r.data.postId);
                router.replace('/onboarding');
                router.refresh();
              })}>Use this draft</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button type="button" variant="ghost" disabled={pending} onClick={onSkip}>Skip for now</Button>
      </div>
    </div>
  );
}
