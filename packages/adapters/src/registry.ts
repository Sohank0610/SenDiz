import type { PlatformId } from './platforms';
import { blueskyAdapter } from './platforms/bluesky';
import { discordAdapter } from './platforms/discord';
import { linkedinAdapter } from './platforms/linkedin';
import { mastodonAdapter } from './platforms/mastodon';
import { telegramAdapter } from './platforms/telegram';
import { xAdapter } from './platforms/x';
import type { PlatformAdapter } from './types';

/** Wave A adapters. Wave B platforms are added behind feature flags in Phase 5. */
export const ADAPTERS: Partial<Record<PlatformId, PlatformAdapter>> = {
  x: xAdapter,
  linkedin: linkedinAdapter,
  bluesky: blueskyAdapter,
  mastodon: mastodonAdapter,
  telegram: telegramAdapter,
  discord: discordAdapter,
};

export type AdapterResolver = (platform: PlatformId) => PlatformAdapter;

export const realAdapters: AdapterResolver = (platform) => {
  const a = ADAPTERS[platform];
  if (!a) throw new Error(`No adapter for ${platform}`);
  return a;
};
