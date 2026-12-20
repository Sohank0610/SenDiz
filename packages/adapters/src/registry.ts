import type { PlatformId } from './platforms';
import { blueskyAdapter } from './platforms/bluesky';
import { discordAdapter } from './platforms/discord';
import { linkedinAdapter } from './platforms/linkedin';
import { mastodonAdapter } from './platforms/mastodon';
import { telegramAdapter } from './platforms/telegram';
import { xAdapter } from './platforms/x';
import { facebookAdapter, instagramAdapter, threadsAdapter } from './platforms/meta';
import { linkedinPagesAdapter } from './platforms/linkedin-pages';
import { gbpAdapter, youtubeAdapter } from './platforms/google';
import { tiktokAdapter } from './platforms/tiktok';
import { pinterestAdapter } from './platforms/pinterest';
import type { PlatformAdapter } from './types';

/** All adapters. Wave B ones only run when the platform is enabled (ENABLED_WAVE_B or an admin flag). */
export const ADAPTERS: Partial<Record<PlatformId, PlatformAdapter>> = {
  x: xAdapter,
  linkedin: linkedinAdapter,
  bluesky: blueskyAdapter,
  mastodon: mastodonAdapter,
  telegram: telegramAdapter,
  discord: discordAdapter,
  facebook: facebookAdapter,
  instagram: instagramAdapter,
  threads: threadsAdapter,
  linkedin_page: linkedinPagesAdapter,
  youtube: youtubeAdapter,
  tiktok: tiktokAdapter,
  gbp: gbpAdapter,
  pinterest: pinterestAdapter,
};

export type AdapterResolver = (platform: PlatformId) => PlatformAdapter;

export const realAdapters: AdapterResolver = (platform) => {
  const a = ADAPTERS[platform];
  if (!a) throw new Error(`No adapter for ${platform}`);
  return a;
};

/**
 * App credentials for Wave B platforms from the environment (spec env names):
 * META_APP_ID/SECRET (Facebook + Instagram), THREADS_APP_ID/SECRET, LINKEDIN_CLIENT_ID/SECRET
 * (Company Pages use the same app), GOOGLE_CLIENT_ID/SECRET (YouTube + Business Profile),
 * TIKTOK_CLIENT_KEY/SECRET, PINTEREST_APP_ID/SECRET.
 */
export function waveBAppFromEnv(platform: PlatformId, env: Record<string, string | undefined> = process.env): { clientId: string; clientSecret: string } | undefined {
  const pair = (id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret } : undefined);
  switch (platform) {
    case 'facebook':
    case 'instagram':
      return pair(env.META_APP_ID, env.META_APP_SECRET);
    case 'threads':
      return pair(env.THREADS_APP_ID, env.THREADS_APP_SECRET);
    case 'linkedin_page':
      return pair(env.LINKEDIN_CLIENT_ID, env.LINKEDIN_CLIENT_SECRET);
    case 'youtube':
    case 'gbp':
      return pair(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
    case 'tiktok':
      return pair(env.TIKTOK_CLIENT_KEY, env.TIKTOK_CLIENT_SECRET);
    case 'pinterest':
      return pair(env.PINTEREST_APP_ID, env.PINTEREST_APP_SECRET);
    default:
      return undefined;
  }
}
