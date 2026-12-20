import type { PlatformId } from './platforms';

/** How the worker should react to a failure. */
export type ErrorKind =
  | 'transient' // 5xx, timeouts, network: retry with backoff
  | 'rate_limited' // 429: retry after the platform's delay
  | 'auth' // token revoked/expired: mark channel broken, alert, stop
  | 'permanent'; // validation/duplicate/forbidden content: stop, alert with the reason

export class AdapterError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    public readonly code: string,
    message: string,
    public readonly retryAfterSec?: number,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'AdapterError';
  }
}

export interface AppCredentials {
  clientId: string;
  clientSecret: string;
}

export interface AdapterContext {
  fetch: typeof fetch;
  /** Platform app credentials (SenDiz's own app, or the org's own X key). */
  app?: AppCredentials;
  now?: () => Date;
}

/** Credentials as stored (encrypted) in Vault. Shape is platform-specific. */
export type Credentials = Record<string, unknown>;

export interface ConnectResult {
  externalId: string;
  displayName: string;
  avatarUrl?: string | null;
  credentials: Credentials;
  expiresAt?: Date | null;
  scopes?: string[];
  meta?: Record<string, unknown>;
}

export interface MediaItem {
  id: string;
  mime: string;
  bytes: number;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  altText?: string | null;
  /** Loads the file contents (from R2) only when the adapter needs to upload it. */
  load(): Promise<Uint8Array<ArrayBuffer>>;
  /**
   * A short-lived (≤ 15 min) signed URL, for platforms that fetch media themselves
   * (Instagram, Threads, Google Business Profile). Supplied by the worker.
   */
  publicUrl?: () => Promise<string>;
}

export interface PublishInput {
  credentials: Credentials;
  meta: Record<string, unknown>;
  /** First part. For thread-capable platforms, `thread` holds the following parts. */
  text: string;
  thread?: string[] | null;
  media: MediaItem[];
  firstComment?: string | null;
  /** Stable per post target; sent where the platform supports idempotency keys. */
  idempotencyKey: string;
}

export interface PublishResult {
  externalId: string;
  url: string | null;
  /** Some platforms rotate sessions while publishing (Bluesky); persist when present. */
  credentials?: Credentials;
}

export interface RefreshResult {
  credentials: Credentials;
  expiresAt: Date | null;
}

export interface Metrics {
  impressions?: number | null;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  clicks?: number | null;
}

export interface PlatformAdapter {
  platform: PlatformId;
  /** Does this platform issue refresh tokens (so expiry can be renewed without the user)? */
  refreshable: boolean;
  refresh(credentials: Credentials, ctx: AdapterContext): Promise<RefreshResult>;
  /** Cheap authenticated call proving the token still works. */
  validate(credentials: Credentials, meta: Record<string, unknown>, ctx: AdapterContext): Promise<{ displayName?: string }>;
  publish(input: PublishInput, ctx: AdapterContext): Promise<PublishResult>;
  /**
   * After a crash mid-publish we cannot know whether the platform accepted the post.
   * Adapters that can look up the account's recent posts return the matching one, so the
   * worker records it instead of posting twice. Absent = cannot reconcile (worker will not retry).
   */
  findRecent?(
    input: { credentials: Credentials; meta: Record<string, unknown>; text: string; since: Date },
    ctx: AdapterContext,
  ): Promise<PublishResult | null>;
  /** null = the platform does not expose metrics for this account type. */
  fetchMetrics(credentials: Credentials, meta: Record<string, unknown>, externalId: string, ctx: AdapterContext): Promise<Metrics | null>;
  delete(credentials: Credentials, meta: Record<string, unknown>, externalId: string, ctx: AdapterContext): Promise<void>;
}
