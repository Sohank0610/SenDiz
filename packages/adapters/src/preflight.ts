import { validateMedia, type MediaIssue } from './media/specs';
import { PLATFORMS, type PlatformId } from './platforms';
import { validateText } from './text';

export interface PreflightIssue {
  code: string;
  message: string;
}

export interface PreflightInput {
  platform: PlatformId;
  channel: { status: 'connected' | 'expiring' | 'broken' | 'rate_limited'; tokenExpiresAt: Date | null; meta: Record<string, unknown>; displayName: string };
  text: string;
  thread: string[] | null;
  media: Parameters<typeof validateMedia>[1];
  /** Wave B platforms stay behind flags until their review passes. */
  enabledPlatforms?: PlatformId[];
  scheduledAt: Date;
  now: Date;
}

/** Everything that would make a publish fail, found before it is attempted (spec Phase 2 step 7). */
export function preflight(i: PreflightInput): PreflightIssue[] {
  const issues: PreflightIssue[] = [];
  const name = PLATFORMS[i.platform].name;
  if (PLATFORMS[i.platform].wave === 'B' && !(i.enabledPlatforms ?? []).includes(i.platform)) {
    issues.push({ code: 'PLATFORM_DISABLED', message: `${name} publishing is not enabled yet.` });
  }
  if (i.channel.status === 'broken') {
    issues.push({ code: 'CHANNEL_BROKEN', message: `${i.channel.displayName} is disconnected. Reconnect it in workspace settings.` });
  }
  if (i.channel.tokenExpiresAt && i.channel.tokenExpiresAt <= i.scheduledAt && i.channel.status !== 'connected') {
    issues.push({ code: 'TOKEN_EXPIRES_FIRST', message: `${i.channel.displayName}'s access expires before this post is due. Reconnect it.` });
  }
  const parts = [i.text, ...(i.thread ?? [])];
  for (const t of validateText(i.platform, parts, { meta: i.channel.meta as { maxChars?: number }, hasMedia: i.media.length > 0 })) issues.push(t);
  for (const m of validateMedia(i.platform, i.media) as MediaIssue[]) issues.push({ code: m.code, message: m.message });
  if (i.platform === 'instagram' && !i.media.length) issues.push({ code: 'MEDIA_REQUIRED', message: 'Instagram posts need a photo or video. Add one, or unselect Instagram.' });
  return issues;
}
