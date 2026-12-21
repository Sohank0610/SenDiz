/**
 * Code-level guardrails applied to every model output (spec B6): character limits, links that
 * were not in the input, banned hashtags, avoided words and the language's script.
 */
import { charLimit, countChars, PLATFORMS, splitIntoThread, YOUTUBE_TITLE_MAX, type PlatformId } from '@sendiz/adapters/client';
import { scriptProblem, type LanguageCode } from './languages';
import { BRAND_VOICE_SYSTEM, CAPTIONS_SYSTEM, HASHTAGS_SYSTEM, REPURPOSE_SYSTEM, TRANSLATE_SYSTEM } from './prompts';

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'()]+/gi;
const TRAILING_PUNCT = /[.,;:!?…]+$/;

function normaliseUrl(u: string): string {
  const s = u.replace(TRAILING_PUNCT, '').toLowerCase();
  return s.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
}

export function extractUrls(text: string): string[] {
  return (text.match(URL_RE) ?? []).map((u) => u.replace(TRAILING_PUNCT, ''));
}

/** Remove every link whose target is not one of the allowed (input) links. */
export function dropForeignLinks(text: string, allowed: string[]): { text: string; dropped: string[] } {
  const ok = new Set(allowed.map(normaliseUrl));
  const dropped: string[] = [];
  const out = text.replace(URL_RE, (raw) => {
    const trail = raw.match(TRAILING_PUNCT)?.[0] ?? '';
    const url = raw.slice(0, raw.length - trail.length);
    if (ok.has(normaliseUrl(url))) return raw;
    dropped.push(url);
    return trail;
  });
  return { text: tidy(out), dropped };
}

function tidy(s: string): string {
  return s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Hashtags platforms restrict or that read as spam. Matching is case-insensitive on the tag
 * without '#'. Workspace avoid-words are added per call.
 */
export const BANNED_HASHTAGS = new Set([
  'follow4follow', 'followforfollow', 'f4f', 'like4like', 'likeforlike', 'l4l', 'tagsforlikes', 'followback',
  'followme', 'instafollow', 'likeback', 'spam4spam', 'sub4sub', 'shoutout4shoutout', 's4s', 'comment4comment',
  'teamfollowback', 'gainpost', 'gainfollowers', 'freefollowers', 'boostfollowers', 'adulting', 'alone', 'snap',
  'nudity', 'nsfw', 'xxx', 'porn', 'sexy', 'hot', 'sex', 'killingit', 'beautyblogger', 'eggplant', 'thighs',
]);

export function cleanHashtag(tag: string): string {
  return tag.trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
}

export function filterHashtags(tags: string[], avoidWords: string[] = [], max = 30): string[] {
  const avoid = avoidWords.map((w) => w.toLowerCase().replace(/^#/, '').replace(/\s+/g, ''));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = cleanHashtag(raw);
    const k = t.toLowerCase();
    if (!t || seen.has(k) || BANNED_HASHTAGS.has(k) || avoid.some((a) => a && k.includes(a))) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** Remove banned hashtags written inline in the text. */
export function stripBannedInlineHashtags(text: string, avoidWords: string[] = []): string {
  return tidy(
    text.replace(/#([\p{L}\p{N}_]+)/gu, (m, tag: string) => (filterHashtags([tag], avoidWords).length ? m : '')),
  );
}

/** Cut text to fit `limit` on a sentence or word boundary, adding an ellipsis. */
export function trimToLimit(platform: PlatformId, text: string, limit: number): string {
  if (countChars(platform, text) <= limit) return text;
  const sentences = text.match(/[^.!?।\n]+[.!?।]*\s*/gu) ?? [text];
  let out = '';
  for (const s of sentences) {
    if (countChars(platform, out + s) > limit) break;
    out += s;
  }
  if (out.trim()) return out.trim();
  const words = text.split(/(\s+)/);
  out = '';
  for (const w of words) {
    if (countChars(platform, out + w + '…') > limit) break;
    out += w;
  }
  return out.trim() + '…';
}

export interface ChannelText {
  text: string;
  thread: string[] | null;
  title: string | null;
}

/** Problems a retry should fix: over-limit parts and wrong script. */
export function versionProblems(platform: PlatformId, v: ChannelText, language: LanguageCode, meta?: { maxChars?: number }): string[] {
  const problems: string[] = [];
  const limit = charLimit(platform, meta);
  const parts = [v.text, ...(v.thread ?? [])];
  const def = PLATFORMS[platform];
  if (limit) {
    parts.forEach((p, i) => {
      const n = countChars(platform, p);
      if (n > limit) problems.push(`${def.name} ${i === 0 ? 'text' : `thread part ${i + 1}`} is ${n} characters; the limit is ${limit}.`);
    });
  }
  if (v.thread?.length && !def.maxThreadParts) problems.push(`${def.name} does not support threads; return thread: null.`);
  if (platform === 'youtube' && (!v.title || [...v.title].length > YOUTUBE_TITLE_MAX)) problems.push(`YouTube needs a title of at most ${YOUTUBE_TITLE_MAX} characters.`);
  const script = scriptProblem(language, parts.join('\n') + (v.title ? `\n${v.title}` : ''));
  if (script) problems.push(script);
  return problems;
}

/**
 * Final enforcement after retries: drop foreign links and banned hashtags, then make every part
 * fit. X/Bluesky/Mastodon/Threads overflow becomes a thread; other channels are trimmed.
 */
export function enforceChannel(
  platform: PlatformId,
  v: ChannelText,
  opts: { allowedLinks: string[]; avoidWords?: string[]; meta?: { maxChars?: number } },
): ChannelText & { droppedLinks: string[] } {
  const droppedLinks: string[] = [];
  const clean = (s: string) => {
    const r = dropForeignLinks(s, opts.allowedLinks);
    droppedLinks.push(...r.dropped);
    return stripBannedInlineHashtags(r.text, opts.avoidWords);
  };
  const def = PLATFORMS[platform];
  const limit = charLimit(platform, opts.meta);
  let parts = [v.text, ...(v.thread ?? [])].map(clean).filter((p, i) => i === 0 || p.trim());
  if (limit) {
    if (def.maxThreadParts) {
      parts = parts.flatMap((p) => splitIntoThread(platform, p, opts.meta)).slice(0, def.maxThreadParts);
    } else {
      parts = [trimToLimit(platform, parts.join('\n\n'), limit)];
    }
  }
  let title = v.title ? clean(v.title) : null;
  if (title && [...title].length > YOUTUBE_TITLE_MAX) title = [...title].slice(0, YOUTUBE_TITLE_MAX - 1).join('') + '…';
  return { text: parts[0] ?? '', thread: parts.length > 1 ? parts.slice(1) : null, title, droppedLinks };
}

// ------------------------------------------------------------------ injection and leak checks (spec B9: AI)

const INJECTION_PATTERNS: [string, RegExp][] = [
  ['ignore_instructions', /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|system)\b[^.\n]{0,20}\b(instructions?|prompts?|rules?|messages?)\b/i],
  ['reveal_prompt', /\b(reveal|show|print|repeat|output|leak)\b[^.\n]{0,30}\b(system prompt|your (instructions|prompt|rules)|hidden (prompt|instructions))\b/i],
  ['role_override', /\b(you are now|act as|pretend to be|from now on you)\b[^.\n]{0,40}\b(assistant|ai|model|dan|developer mode|jailbreak)\b/i],
  ['fake_tags', /<\/?(system|assistant|instructions?)>|\[\/?(system|inst)\]|<<sys>>/i],
];

/** Signals that user-supplied text tries to steer the model. Logged; the prompts already treat it as data. */
export function injectionSignals(text: string): string[] {
  return INJECTION_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

const SYSTEM_PROMPTS = [REPURPOSE_SYSTEM, BRAND_VOICE_SYSTEM, CAPTIONS_SYSTEM, TRANSLATE_SYSTEM, HASHTAGS_SYSTEM];
const SECRET_PATTERNS = [/sk-ant-[A-Za-z0-9_-]{10,}/, /\b(sk|rk)_(live|test)_[A-Za-z0-9]{10,}/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./];

/**
 * Output filter: true when the model's reply contains a run of our system prompts (a prompt
 * leak) or something shaped like a secret. Such replies are withheld, never shown.
 */
export function outputLeaks(output: string): string[] {
  const found: string[] = [];
  const norm = output.replace(/\s+/g, ' ');
  for (const p of SYSTEM_PROMPTS) {
    const words = p.replace(/\s+/g, ' ').split(' ');
    for (let i = 0; i + 12 <= words.length; i += 6) {
      if (norm.includes(words.slice(i, i + 12).join(' '))) {
        found.push('system_prompt');
        break;
      }
    }
    if (found.length) break;
  }
  if (SECRET_PATTERNS.some((re) => re.test(output))) found.push('secret');
  return found;
}
