import { PLATFORMS, type PlatformId } from './platforms';

const URL_RE = /https?:\/\/[^\s<>"')]+/gi;
const URL_WEIGHT = 23; // X (t.co) and Mastodon count every link as 23 characters
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

function graphemes(s: string): number {
  if (!segmenter) return [...s].length;
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}

/** Character count as the platform counts it. */
export function countChars(platform: PlatformId, text: string): number {
  if (platform === 'x' || platform === 'mastodon') {
    const withoutUrls = text.replace(URL_RE, '');
    const urls = text.match(URL_RE)?.length ?? 0;
    return [...withoutUrls].length + urls * URL_WEIGHT;
  }
  if (platform === 'bluesky' || platform === 'threads') return graphemes(text);
  return [...text].length;
}

export function charLimit(platform: PlatformId, meta?: { maxChars?: number }, hasMedia = false): number | null {
  if (platform === 'mastodon' && meta?.maxChars) return meta.maxChars;
  if (platform === 'telegram' && hasMedia) return 1024; // caption limit
  return PLATFORMS[platform].maxChars;
}

export interface TextIssue {
  code: 'TEXT_TOO_LONG' | 'TEXT_EMPTY' | 'THREAD_TOO_LONG' | 'THREAD_UNSUPPORTED';
  message: string;
  part?: number;
}

export function validateText(
  platform: PlatformId,
  parts: string[],
  opts: { meta?: { maxChars?: number }; hasMedia?: boolean } = {},
): TextIssue[] {
  const issues: TextIssue[] = [];
  const def = PLATFORMS[platform];
  if (parts.length > 1 && !def.maxThreadParts) {
    issues.push({ code: 'THREAD_UNSUPPORTED', message: `${def.name} does not support threads. Combine the parts into one post.` });
  }
  if (def.maxThreadParts && parts.length > def.maxThreadParts) {
    issues.push({ code: 'THREAD_TOO_LONG', message: `${def.name} threads can have at most ${def.maxThreadParts} parts; this one has ${parts.length}.` });
  }
  parts.forEach((p, i) => {
    if (!p.trim() && !(i === 0 && opts.hasMedia)) {
      issues.push({ code: 'TEXT_EMPTY', part: i + 1, message: parts.length > 1 ? `Part ${i + 1} is empty.` : 'Write something to post.' });
    }
    const limit = charLimit(platform, opts.meta, i === 0 && opts.hasMedia);
    const n = countChars(platform, p);
    if (limit && n > limit) {
      const where = parts.length > 1 ? `Part ${i + 1}` : 'This post';
      issues.push({ code: 'TEXT_TOO_LONG', part: i + 1, message: `${where} is ${n} characters; ${def.name} allows ${limit}. Shorten it by ${n - limit}${def.maxThreadParts ? ' or split it into a thread' : ''}.` });
    }
  });
  return issues;
}

/** Split long text into thread parts on paragraph/sentence/word boundaries. */
export function splitIntoThread(platform: PlatformId, text: string, meta?: { maxChars?: number }): string[] {
  const limit = charLimit(platform, meta) ?? Infinity;
  if (countChars(platform, text) <= limit) return [text];
  const words = text.split(/(\s+)/);
  const parts: string[] = [];
  let cur = '';
  for (const w of words) {
    if (countChars(platform, cur + w) > limit && cur.trim()) {
      parts.push(cur.trim());
      cur = w.trimStart();
    } else cur += w;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Append UTM parameters to every link (spec B10 composer UTM builder). */
export function applyUtm(text: string, utm: { source: string; medium?: string; campaign?: string; content?: string } | null | undefined): string {
  if (!utm?.campaign) return text;
  return text.replace(URL_RE, (raw) => {
    try {
      const u = new URL(raw);
      u.searchParams.set('utm_source', utm.source);
      u.searchParams.set('utm_medium', utm.medium ?? 'social');
      u.searchParams.set('utm_campaign', utm.campaign!);
      if (utm.content) u.searchParams.set('utm_content', utm.content);
      return u.toString();
    } catch {
      return raw;
    }
  });
}

export function containsUrl(text: string): boolean {
  return new RegExp(URL_RE.source, 'i').test(text);
}
