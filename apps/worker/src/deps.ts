import type { AdapterResolver, AppCredentials, ObjectStore, PlatformId } from '@sendiz/adapters';
import type { DB, Mailer } from '@sendiz/db';

export interface WorkerDeps {
  db: DB;
  adapters: AdapterResolver;
  store: ObjectStore;
  mailer: Mailer;
  now: () => Date;
  appUrl: string;
  /** Platform app credentials (SenDiz app, the org's own X key, the Telegram bot token, Mastodon app). */
  appCredentials(platform: PlatformId, orgId: string, meta: Record<string, unknown>): Promise<AppCredentials | undefined>;
  /** fetch for a platform; user-chosen hosts (Mastodon, custom PDS) get the SSRF-guarded fetch. */
  fetchFor(platform: PlatformId): typeof fetch;
  enqueue(platform: PlatformId, targetId: string, startAfter: Date): Promise<void>;
  enqueueScan(assetId: string): Promise<void>;
  enabledPlatforms: PlatformId[];
  clam: { host: string; port: number } | null;
  log(msg: string, meta?: Record<string, unknown>): void;
}
