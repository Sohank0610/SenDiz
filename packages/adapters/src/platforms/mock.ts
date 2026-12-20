import type { PlatformId } from '../platforms';
import { AdapterError, type AdapterContext, type Credentials, type PlatformAdapter, type PublishInput, type PublishResult } from '../types';

export interface MockPost {
  externalId: string;
  text: string;
  thread: string[];
  mediaIds: string[];
  idempotencyKey: string;
  at: Date;
}

/**
 * In-memory adapter for local development (MOCK_ADAPTERS=1) and tests only. It records every
 * post so tests can prove "no double post", and can be scripted to fail.
 */
export class MockAdapter implements PlatformAdapter {
  posts: MockPost[] = [];
  /** Consumed in order on each publish: an AdapterError to throw, or null to succeed. */
  script: (AdapterError | null)[] = [];
  /** Called after the platform accepted the post, before the result is returned (crash simulation). */
  afterAccept?: (post: MockPost) => void;
  refreshCalls = 0;
  canReconcile = true;
  private seq = 0;

  constructor(
    public platform: PlatformId = 'x',
    public refreshable = true,
  ) {}

  async refresh(credentials: Credentials, ctx?: AdapterContext) {
    this.refreshCalls += 1;
    if (credentials.revoked) throw new AdapterError('auth', 'TOKEN_REVOKED', 'Refresh token revoked');
    const now = ctx?.now?.() ?? new Date();
    return { credentials: { ...credentials, accessToken: `access-${this.refreshCalls}` }, expiresAt: new Date(now.getTime() + 2 * 3600_000) };
  }

  async validate(credentials: Credentials) {
    if (credentials.revoked) throw new AdapterError('auth', 'TOKEN_REVOKED', 'Token revoked');
    return { displayName: 'Mock account' };
  }

  async publish(input: PublishInput, ctx?: AdapterContext): Promise<PublishResult> {
    const next = this.script.shift();
    if (next) throw next;
    const post: MockPost = {
      externalId: `mock-${++this.seq}`,
      text: input.text,
      thread: input.thread ?? [],
      mediaIds: input.media.map((m) => m.id),
      idempotencyKey: input.idempotencyKey,
      at: ctx?.now?.() ?? new Date(),
    };
    this.posts.push(post);
    this.afterAccept?.(post);
    return { externalId: post.externalId, url: `https://mock.example/${post.externalId}` };
  }

  get findRecent() {
    if (!this.canReconcile) return undefined;
    return async ({ text, since }: { text: string; since: Date }) => {
      const p = this.posts.find((x) => x.text === text && x.at >= since);
      return p ? { externalId: p.externalId, url: `https://mock.example/${p.externalId}` } : null;
    };
  }

  async fetchMetrics() {
    return { likes: 0, comments: 0, shares: 0 };
  }

  async delete(_c: Credentials, _m: Record<string, unknown>, externalId: string) {
    this.posts = this.posts.filter((p) => p.externalId !== externalId);
  }
}
