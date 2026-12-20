/**
 * The five AI steps (spec B6). Each returns validated, guard-railed output plus token usage and
 * cost. Metering, caching and quotas are the caller's job (apps/web/src/lib/ai-service.ts).
 */
import { charLimit, countChars, PLATFORMS, type PlatformId } from '@sendiz/adapters/client';
import { generate, AiError, type Transport } from './client';
import { enforceChannel, extractUrls, filterHashtags, stripBannedInlineHashtags, dropForeignLinks, versionProblems, trimToLimit } from './guardrails';
import { languageName, scriptProblem, type LanguageCode } from './languages';
import { MODELS, type TokenUsage } from './models';
import { asData, BRAND_VOICE_SYSTEM, CAPTIONS_SYSTEM, HASHTAGS_SYSTEM, REPURPOSE_SYSTEM, TRANSLATE_SYSTEM } from './prompts';
import { BrandVoiceSchema, CaptionsSchema, HashtagsSchema, RepurposeSchema, TranslateSchema, type BrandVoiceProfile } from './schemas';

export interface BrandVoice {
  tone: string | null;
  emojiLevel: number;
  hashtagStyle: string | null;
  avoidWords: string[];
  ctaStyle: string | null;
  summary?: string | null;
  version: number;
}

export interface StepMeta {
  usage: TokenUsage;
  costMicros: number;
  attempts: number;
  model: string;
}

/** Stable brand-voice block (prompt-cached per workspace version). */
export function voiceContext(v: BrandVoice | null): string | null {
  if (!v) return null;
  const emoji = ['no emojis', 'rare emojis', 'some emojis', 'many emojis'][Math.max(0, Math.min(3, v.emojiLevel))];
  return [
    `Brand voice (version ${v.version}). Follow it exactly.`,
    v.summary ? `Summary: ${v.summary}` : null,
    v.tone ? `Tone: ${v.tone}` : null,
    `Emoji use: ${emoji}`,
    v.hashtagStyle ? `Hashtags: ${v.hashtagStyle}` : null,
    v.ctaStyle ? `Calls to action: ${v.ctaStyle}` : null,
    v.avoidWords.length ? `Never use these words: ${v.avoidWords.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function hashtagLine(tags: string[]): string {
  return tags.map((t) => `#${t}`).join(' ');
}

/** The leading hashtags that still fit after `text` within `limit`. */
export function fitHashtags(platform: PlatformId, text: string, tags: string[], limit: number | null): string[] {
  let keep = [...tags];
  while (keep.length && limit && countChars(platform, `${text}\n\n${hashtagLine(keep)}`) > limit) keep = keep.slice(0, -1);
  return keep;
}

/** Append hashtags to the text, keeping only as many as fit the limit. */
function withHashtags(platform: PlatformId, text: string, tags: string[], limit: number | null): string {
  const keep = fitHashtags(platform, text, tags, limit);
  return keep.length ? `${text}\n\n${hashtagLine(keep)}` : text;
}

// ------------------------------------------------------------------------- brand voice
export async function learnBrandVoice(t: Transport, samples: string[]): Promise<{ profile: BrandVoiceProfile } & StepMeta> {
  const clean = samples.map((s) => s.trim()).filter(Boolean).slice(0, 20);
  if (clean.length < 3) throw new AiError('invalid_output', 'Add at least 3 sample posts.');
  const res = await generate(t, {
    model: MODELS.smart,
    system: BRAND_VOICE_SYSTEM,
    user: asData('samples', clean.map((s, i) => `--- sample ${i + 1} ---\n${s.slice(0, 3000)}`).join('\n')),
    schema: BrandVoiceSchema,
    effort: 'low',
  });
  return { profile: { ...res.data, avoid_words: res.data.avoid_words.slice(0, 30) }, usage: res.usage, costMicros: res.costMicros, attempts: res.attempts, model: MODELS.smart };
}

// ------------------------------------------------------------------------- captions
export interface CaptionInput {
  idea: string;
  language: LanguageCode;
  platform?: PlatformId;
  voice: BrandVoice | null;
}
export interface Caption {
  text: string;
  hashtags: string[];
}

export async function captions(t: Transport, input: CaptionInput): Promise<{ variants: Caption[]; droppedLinks: string[] } & StepMeta> {
  const platform = input.platform ?? 'linkedin';
  const limit = charLimit(platform) ?? 3000;
  const allowed = extractUrls(input.idea);
  const avoid = input.voice?.avoidWords ?? [];
  const res = await generate(t, {
    model: MODELS.fast,
    system: CAPTIONS_SYSTEM,
    context: voiceContext(input.voice),
    user: `Language: ${languageName(input.language)} (${input.language}). Platform: ${PLATFORMS[platform].name}. Character limit per variant including hashtags: ${limit}.\n${asData('source', input.idea)}`,
    schema: CaptionsSchema,
    check: (d) => {
      const p: string[] = [];
      if (d.variants.length !== 3) p.push(`Return exactly 3 variants (got ${d.variants.length}).`);
      d.variants.forEach((v, i) => {
        const n = countChars(platform, withHashtags(platform, v.text, v.hashtags, null));
        if (n > limit) p.push(`Variant ${i + 1} is ${n} characters with hashtags; the limit is ${limit}.`);
        const s = scriptProblem(input.language, v.text);
        if (s) p.push(`Variant ${i + 1}: ${s}`);
      });
      return p;
    },
  });
  if (res.problems.some((p) => p.includes('script'))) throw new AiError('invalid_output', `The AI did not write in ${languageName(input.language)}. Please try again.`);
  const droppedLinks: string[] = [];
  const variants = res.data.variants.slice(0, 3).map((v) => {
    const d = dropForeignLinks(v.text, allowed);
    droppedLinks.push(...d.dropped);
    const tags = filterHashtags(v.hashtags, avoid, 15);
    const text = trimToLimit(platform, stripBannedInlineHashtags(d.text, avoid), limit);
    return { text, hashtags: fitHashtags(platform, text, tags, limit) };
  });
  return { variants, droppedLinks, usage: res.usage, costMicros: res.costMicros, attempts: res.attempts, model: MODELS.fast };
}

// ------------------------------------------------------------------------- repurpose
export interface RepurposeInput {
  source: string;
  /** Page text fetched through the SSRF guard (data only). */
  page?: { url: string; text: string } | null;
  channels: Array<{ platform: PlatformId; meta?: { maxChars?: number } }>;
  language: LanguageCode;
  voice: BrandVoice | null;
}
export interface RepurposedVersion {
  channel: PlatformId;
  language: LanguageCode;
  text: string;
  thread: string[] | null;
  title: string | null;
  hashtags: string[];
  firstComment: string | null;
}

export async function repurpose(t: Transport, input: RepurposeInput): Promise<{ versions: RepurposedVersion[]; droppedLinks: string[] } & StepMeta> {
  const wanted = [...new Map(input.channels.map((c) => [c.platform, c])).values()];
  if (!wanted.length) throw new AiError('invalid_output', 'Pick at least one channel.');
  const allowed = [...extractUrls(input.source), ...(input.page ? [input.page.url] : [])];
  const avoid = input.voice?.avoidWords ?? [];
  const limits = wanted.map((c) => `${c.platform} (${PLATFORMS[c.platform].name}): ${charLimit(c.platform, c.meta) ?? 'no'} characters per part${PLATFORMS[c.platform].maxThreadParts ? ', threads allowed' : ', no threads'}`);
  const user = [
    `Language: ${languageName(input.language)} (${input.language}).`,
    `Channels (use these ids for "channel"):\n- ${limits.join('\n- ')}`,
    allowed.length ? `Links you may use: ${allowed.join(', ')}` : 'There are no links you may use.',
    asData('source', input.source),
    input.page ? asData('page', `URL: ${input.page.url}\n${input.page.text}`) : null,
  ]
    .filter(Boolean)
    .join('\n\n');
  const res = await generate(t, {
    model: MODELS.smart,
    system: REPURPOSE_SYSTEM,
    context: voiceContext(input.voice),
    user,
    schema: RepurposeSchema,
    effort: 'medium',
    check: (d) => {
      const p: string[] = [];
      for (const c of wanted) {
        const v = d.outputs.find((o) => o.channel === c.platform);
        if (!v) {
          p.push(`Missing output for channel "${c.platform}".`);
          continue;
        }
        if (v.language !== input.language) p.push(`${c.platform}: language must be "${input.language}".`);
        const withTags = v.hashtags.length && !PLATFORMS[c.platform].maxThreadParts ? withHashtags(c.platform, v.text, filterHashtags(v.hashtags, avoid), null) : v.text;
        p.push(...versionProblems(c.platform, { text: withTags, thread: v.thread, title: v.title }, input.language, c.meta).map((x) => `${c.platform}: ${x}`));
      }
      return p;
    },
  });
  if (res.problems.some((p) => p.includes('script'))) throw new AiError('invalid_output', `The AI did not write in ${languageName(input.language)}. Please try again.`);
  const droppedLinks: string[] = [];
  const versions: RepurposedVersion[] = [];
  for (const c of wanted) {
    const v = res.data.outputs.find((o) => o.channel === c.platform);
    if (!v) continue;
    const tags = filterHashtags(v.hashtags, avoid, 30);
    const limit = charLimit(c.platform, c.meta);
    const enforced = enforceChannel(c.platform, { text: v.text, thread: v.thread, title: v.title }, { allowedLinks: allowed, avoidWords: avoid, meta: c.meta });
    droppedLinks.push(...enforced.droppedLinks);
    let text = enforced.text;
    let thread = enforced.thread;
    // Hashtags go at the end of the post (or the last thread part) only if they fit.
    if (tags.length && c.platform !== 'youtube') {
      if (thread?.length) thread = [...thread.slice(0, -1), withHashtags(c.platform, thread[thread.length - 1]!, tags, limit)];
      else text = withHashtags(c.platform, text, tags, limit);
    }
    const first = v.first_comment ? dropForeignLinks(v.first_comment, allowed) : null;
    if (first) droppedLinks.push(...first.dropped);
    versions.push({
      channel: c.platform,
      language: input.language,
      text,
      thread,
      title: enforced.title,
      hashtags: tags,
      firstComment: first?.text ? trimToLimit(c.platform, first.text, limit ?? 2000) : null,
    });
  }
  return { versions, droppedLinks, usage: res.usage, costMicros: res.costMicros, attempts: res.attempts, model: MODELS.smart };
}

// ------------------------------------------------------------------------- translate
export interface TranslateItem {
  id: string;
  platform: PlatformId;
  text: string;
}

export async function translate(t: Transport, input: { items: TranslateItem[]; language: LanguageCode; voice: BrandVoice | null }): Promise<{ translations: Array<{ id: string; text: string }>; droppedLinks: string[] } & StepMeta> {
  if (!input.items.length) throw new AiError('invalid_output', 'Nothing to translate.');
  const allowed = input.items.flatMap((i) => extractUrls(i.text));
  const avoid = input.voice?.avoidWords ?? [];
  const res = await generate(t, {
    model: MODELS.fast,
    system: TRANSLATE_SYSTEM,
    context: voiceContext(input.voice),
    user: `Translate into ${languageName(input.language)} (${input.language}). Return one translation per id.\n${asData(
      'source',
      input.items.map((i) => `[id=${i.id}; platform=${PLATFORMS[i.platform].name}; limit=${charLimit(i.platform) ?? 'none'}]\n${i.text}`).join('\n\n'),
    )}`,
    schema: TranslateSchema,
    check: (d) => {
      const p: string[] = [];
      for (const i of input.items) {
        const out = d.translations.find((x) => x.id === i.id);
        if (!out) {
          p.push(`Missing translation for id ${i.id}.`);
          continue;
        }
        const limit = charLimit(i.platform);
        const n = countChars(i.platform, out.text);
        if (limit && n > limit) p.push(`id ${i.id} is ${n} characters; the limit is ${limit}.`);
        const s = scriptProblem(input.language, out.text);
        if (s) p.push(`id ${i.id}: ${s}`);
      }
      return p;
    },
  });
  if (res.problems.some((p) => p.includes('script'))) throw new AiError('invalid_output', `The AI did not write in ${languageName(input.language)}. Please try again.`);
  const droppedLinks: string[] = [];
  const translations = input.items.flatMap((i) => {
    const out = res.data.translations.find((x) => x.id === i.id);
    if (!out) return [];
    const d = dropForeignLinks(out.text, allowed);
    droppedLinks.push(...d.dropped);
    const limit = charLimit(i.platform);
    const text = stripBannedInlineHashtags(d.text, avoid);
    return [{ id: i.id, text: limit ? trimToLimit(i.platform, text, limit) : text }];
  });
  return { translations, droppedLinks, usage: res.usage, costMicros: res.costMicros, attempts: res.attempts, model: MODELS.fast };
}

// ------------------------------------------------------------------------- hashtags
export async function suggestHashtags(t: Transport, input: { text: string; platform: PlatformId; language: LanguageCode; max?: number; voice: BrandVoice | null }): Promise<{ hashtags: string[] } & StepMeta> {
  const max = Math.min(input.max ?? 10, 30);
  const res = await generate(t, {
    model: MODELS.fast,
    system: HASHTAGS_SYSTEM,
    context: voiceContext(input.voice),
    user: `Platform: ${PLATFORMS[input.platform].name}. Language: ${languageName(input.language)}. Suggest up to ${max} hashtags.\n${asData('source', input.text)}`,
    schema: HashtagsSchema,
  });
  return { hashtags: filterHashtags(res.data.hashtags, input.voice?.avoidWords ?? [], max), usage: res.usage, costMicros: res.costMicros, attempts: res.attempts, model: MODELS.fast };
}
