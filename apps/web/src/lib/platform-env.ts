import 'server-only';
import { guardedFetch, MemoryStore, PLATFORMS, R2Store, WAVE_A, waveBAppFromEnv, type AppCredentials, type ObjectStore, type PlatformId } from '@sendiz/adapters';
import { getSecret } from '@sendiz/db';
import { mastodonApps, orgApiKeys } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { db } from './db';

let store: ObjectStore | undefined;
/** R2 in production (required); in-memory only for local development without R2 keys. */
export function objectStore(): ObjectStore {
  if (store) return store;
  if (process.env.R2_BUCKET) store = R2Store.fromEnv();
  else if (process.env.NODE_ENV === 'production') throw new Error('R2_* environment variables are required');
  else store = new MemoryStore();
  return store;
}

export const ssrfFetch = guardedFetch();

export function enabledPlatforms(): PlatformId[] {
  return [...WAVE_A, ...((process.env.ENABLED_WAVE_B ?? '').split(',').filter(Boolean) as PlatformId[])];
}

let flagCache: { at: number; list: PlatformId[] } | null = null;

/**
 * Wave A + Wave B platforms switched on by ENABLED_WAVE_B or by an admin feature flag
 * (`platform.<id>`, set only after that platform's app review passes). Cached for 60 s.
 */
export async function enabledPlatformsLive(): Promise<PlatformId[]> {
  if (!flagCache || Date.now() - flagCache.at > 60_000) {
    const { enabledWaveBFromFlags } = await import('@sendiz/db');
    const flagged = (await enabledWaveBFromFlags(db()).catch(() => [])) as PlatformId[];
    flagCache = { at: Date.now(), list: [...new Set([...enabledPlatforms(), ...flagged])] };
  }
  return flagCache.list;
}

export function redirectUri(platform: PlatformId): string {
  return `${process.env.APP_URL}/api/channels/callback/${platform}`;
}

/** Platforms that need app keys SenDiz (or this org) does not have yet. */
export async function platformsNotSetUp(orgId: string): Promise<PlatformId[]> {
  const need: PlatformId[] = ['instagram', 'x', 'linkedin', 'telegram'];
  const [on, ...found] = await Promise.all([enabledPlatformsLive(), ...need.map((p) => appCredentials(p, orgId))]);
  return need.filter((p, i) => !found[i] || (PLATFORMS[p].wave === 'B' && !on.includes(p)));
}

/** SenDiz's app credentials, or the org's own X developer key when it has one. */
export async function appCredentials(platform: PlatformId, orgId: string, instance?: string): Promise<AppCredentials | undefined> {
  const env = process.env;
  if (platform === 'x') {
    const [own] = await db().select().from(orgApiKeys).where(and(eq(orgApiKeys.orgId, orgId), eq(orgApiKeys.provider, 'x')));
    if (own) {
      const s = await getSecret<{ clientSecret: string }>(db(), own.secretId);
      if (s) return { clientId: own.clientId, clientSecret: s.clientSecret };
    }
    return env.X_CLIENT_ID && env.X_CLIENT_SECRET ? { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET } : undefined;
  }
  if (platform === 'linkedin') return env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET ? { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET } : undefined;
  if (platform === 'telegram') return env.TELEGRAM_BOT_TOKEN ? { clientId: 'bot', clientSecret: env.TELEGRAM_BOT_TOKEN } : undefined;
  const waveB = waveBAppFromEnv(platform, env);
  if (waveB) return waveB;
  if (platform === 'mastodon' && instance) {
    const [app] = await db().select().from(mastodonApps).where(eq(mastodonApps.instance, instance));
    const s = app ? await getSecret<{ clientSecret: string }>(db(), app.secretId) : null;
    return app && s ? { clientId: app.clientId, clientSecret: s.clientSecret } : undefined;
  }
  return undefined;
}
