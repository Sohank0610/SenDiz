import { guardedFetch, MemoryStore, MockAdapter, R2Store, realAdapters, WAVE_A, waveBAppFromEnv, type AdapterResolver, type PlatformId } from '@sendiz/adapters';
import { getSecret, resendMailer, type DB } from '@sendiz/db';
import { mastodonApps, orgApiKeys } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import type { WorkerDeps } from './deps';

const log = (msg: string, meta?: Record<string, unknown>) =>
  console.info(JSON.stringify({ level: 'info', svc: 'worker', msg, ...meta, t: new Date().toISOString() }));

export function depsFromEnv(db: DB, enq: Pick<WorkerDeps, 'enqueue' | 'enqueueScan'>): WorkerDeps {
  const env = process.env;
  const prod = env.NODE_ENV === 'production';
  const useMocks = !prod && env.MOCK_ADAPTERS === '1';
  if (prod && env.MOCK_ADAPTERS === '1') throw new Error('MOCK_ADAPTERS is not allowed in production');
  const mocks = new Map<PlatformId, MockAdapter>();
  const adapters: AdapterResolver = useMocks
    ? (p) => mocks.get(p) ?? (mocks.set(p, new MockAdapter(p)), mocks.get(p)!)
    : realAdapters;
  const store = env.R2_BUCKET ? R2Store.fromEnv() : prod ? (() => { throw new Error('R2_* is required in production'); })() : new MemoryStore();
  const ssrfFetch = guardedFetch();
  return {
    db,
    adapters,
    store,
    mailer: resendMailer,
    now: () => new Date(),
    appUrl: env.APP_URL ?? 'http://localhost:3000',
    enabledPlatforms: [...WAVE_A, ...((env.ENABLED_WAVE_B ?? '').split(',').filter(Boolean) as PlatformId[])],
    clam: env.CLAMAV_HOST ? { host: env.CLAMAV_HOST, port: Number(env.CLAMAV_PORT ?? 3310) } : null,
    fetchFor: (p) => (p === 'mastodon' || p === 'bluesky' ? ssrfFetch : fetch),
    async appCredentials(platform, orgId, meta) {
      if (platform === 'x') {
        // An org's own X developer app bypasses SenDiz X credits (Phase 3 metering).
        const [own] = await db.select().from(orgApiKeys).where(and(eq(orgApiKeys.orgId, orgId), eq(orgApiKeys.provider, 'x')));
        if (own) {
          const secret = await getSecret<{ clientSecret: string }>(db, own.secretId);
          if (secret) return { clientId: own.clientId, clientSecret: secret.clientSecret };
        }
        return env.X_CLIENT_ID && env.X_CLIENT_SECRET ? { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET } : undefined;
      }
      if (platform === 'linkedin') return env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET ? { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET } : undefined;
      if (platform === 'telegram') return env.TELEGRAM_BOT_TOKEN ? { clientId: 'bot', clientSecret: env.TELEGRAM_BOT_TOKEN } : undefined;
      const waveB = waveBAppFromEnv(platform, env);
      if (waveB) return waveB;
      if (platform === 'mastodon' && typeof meta.instance === 'string') {
        const [app] = await db.select().from(mastodonApps).where(eq(mastodonApps.instance, meta.instance));
        const secret = app ? await getSecret<{ clientSecret: string }>(db, app.secretId) : null;
        return app && secret ? { clientId: app.clientId, clientSecret: secret.clientSecret } : undefined;
      }
      return undefined;
    },
    ...enq,
    log,
  };
}
