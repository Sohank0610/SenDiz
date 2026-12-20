/** Platform catalogue and hard limits enforced in code (spec Part B5). */
export type PlatformId =
  | 'x'
  | 'linkedin'
  | 'bluesky'
  | 'mastodon'
  | 'telegram'
  | 'discord'
  | 'facebook'
  | 'instagram'
  | 'threads'
  | 'linkedin_page'
  | 'youtube'
  | 'tiktok'
  | 'gbp'
  | 'pinterest';

export interface PlatformDef {
  id: PlatformId;
  name: string;
  /** A = no app review needed; B = behind a feature flag until review passes. */
  wave: 'A' | 'B';
  maxChars: number | null;
  maxThreadParts: number | null;
}

export const PLATFORMS: Record<PlatformId, PlatformDef> = {
  x: { id: 'x', name: 'X', wave: 'A', maxChars: 280, maxThreadParts: 25 },
  linkedin: { id: 'linkedin', name: 'LinkedIn', wave: 'A', maxChars: 3000, maxThreadParts: null },
  bluesky: { id: 'bluesky', name: 'Bluesky', wave: 'A', maxChars: 300, maxThreadParts: 25 },
  mastodon: { id: 'mastodon', name: 'Mastodon', wave: 'A', maxChars: 500, maxThreadParts: 25 },
  telegram: { id: 'telegram', name: 'Telegram', wave: 'A', maxChars: 4096, maxThreadParts: null },
  discord: { id: 'discord', name: 'Discord', wave: 'A', maxChars: 2000, maxThreadParts: null },
  facebook: { id: 'facebook', name: 'Facebook Pages', wave: 'B', maxChars: 63206, maxThreadParts: null },
  instagram: { id: 'instagram', name: 'Instagram', wave: 'B', maxChars: 2200, maxThreadParts: null },
  threads: { id: 'threads', name: 'Threads', wave: 'B', maxChars: 500, maxThreadParts: 25 },
  linkedin_page: { id: 'linkedin_page', name: 'LinkedIn Pages', wave: 'B', maxChars: 3000, maxThreadParts: null },
  youtube: { id: 'youtube', name: 'YouTube', wave: 'B', maxChars: 5000, maxThreadParts: null },
  tiktok: { id: 'tiktok', name: 'TikTok', wave: 'B', maxChars: 2200, maxThreadParts: null },
  gbp: { id: 'gbp', name: 'Google Business Profile', wave: 'B', maxChars: 1500, maxThreadParts: null },
  pinterest: { id: 'pinterest', name: 'Pinterest', wave: 'B', maxChars: 500, maxThreadParts: null },
};

export const YOUTUBE_TITLE_MAX = 100;
export const WAVE_A: PlatformId[] = Object.values(PLATFORMS)
  .filter((p) => p.wave === 'A')
  .map((p) => p.id);
