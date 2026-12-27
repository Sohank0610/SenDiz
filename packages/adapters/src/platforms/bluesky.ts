/**
 * Bluesky via the official @atproto/api client (docs.bsky.app). Users connect with their handle
 * and an App Password. Sessions are reused across publishes (resumeSession) and the rotated
 * tokens are returned so the worker persists them.
 */
import { AtpAgent, RichText, type AtpSessionData } from '@atproto/api';
import { AdapterError, type AdapterContext, type ConnectResult, type Credentials, type PlatformAdapter } from '../types';

export const BSKY_DEFAULT_SERVICE = 'https://bsky.social';

function jwtExp(jwt: string): Date | null {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8')) as { exp?: number };
    return payload.exp ? new Date(payload.exp * 1000) : null;
  } catch {
    return null;
  }
}

function toAdapterError(e: unknown): AdapterError {
  if (e instanceof AdapterError) return e;
  const err = e as { status?: number; error?: string; message?: string; headers?: Record<string, string> };
  const status = err.status ?? 0;
  if (status === 401 || err.error === 'ExpiredToken' || err.error === 'InvalidToken' || err.error === 'AuthenticationRequired') {
    return new AdapterError('auth', 'TOKEN_INVALID', 'Bluesky rejected the session. Reconnect with a new App Password.', undefined, status);
  }
  if (status === 429) return new AdapterError('rate_limited', 'RATE_LIMITED', 'Bluesky rate limit reached', Number(err.headers?.['retry-after']) || 60, status);
  // The Bluesky library reports a failed connection as status 1 ("Unknown").
  if (status >= 500 || status < 100) return new AdapterError('transient', `HTTP_${status < 100 ? 'NETWORK' : status}`, `Bluesky is temporarily unavailable: ${err.message ?? ''}`, undefined, status);
  return new AdapterError('permanent', err.error ?? `HTTP_${status}`, `Bluesky rejected the post: ${err.message ?? ''}`, undefined, status);
}

async function agentFor(credentials: Credentials, ctx: AdapterContext) {
  const session = credentials.session as AtpSessionData | undefined;
  if (!session?.refreshJwt) throw new AdapterError('auth', 'CREDENTIALS_MISSING', 'Bluesky session missing. Reconnect the channel.');
  let latest: AtpSessionData | undefined = session;
  const agent = new AtpAgent({
    service: (credentials.service as string) || BSKY_DEFAULT_SERVICE,
    fetch: ctx.fetch,
    persistSession: (_evt, s) => {
      latest = s ?? undefined;
    },
  });
  try {
    await agent.resumeSession(session);
  } catch (e) {
    throw toAdapterError(e);
  }
  return { agent, current: () => latest };
}

const sessionCreds = (credentials: Credentials, s: AtpSessionData | undefined): Credentials => ({ ...credentials, session: s });

export async function blueskyConnect(p: { identifier: string; appPassword: string; service?: string }, ctx: AdapterContext): Promise<ConnectResult> {
  if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(p.appPassword)) {
    throw new AdapterError('permanent', 'APP_PASSWORD_REQUIRED', 'Use a Bluesky App Password (Settings → Privacy and security → App passwords), not your main password.');
  }
  const service = p.service || BSKY_DEFAULT_SERVICE;
  const agent = new AtpAgent({ service, fetch: ctx.fetch });
  try {
    const res = await agent.login({ identifier: p.identifier.replace(/^@/, ''), password: p.appPassword });
    const profile = await agent.getProfile({ actor: res.data.did });
    const session = agent.session!;
    return {
      externalId: res.data.did,
      displayName: `${profile.data.displayName || res.data.handle} (@${res.data.handle})`,
      avatarUrl: profile.data.avatar ?? null,
      credentials: { service, session },
      expiresAt: jwtExp(session.refreshJwt),
      scopes: ['app-password'],
      meta: { handle: res.data.handle },
    };
  } catch (e) {
    throw toAdapterError(e);
  }
}

export const blueskyAdapter: PlatformAdapter = {
  platform: 'bluesky',
  refreshable: true,

  async refresh(credentials, ctx) {
    const { agent, current } = await agentFor(credentials, ctx);
    try {
      await agent.sessionManager.refreshSession();
    } catch (e) {
      throw toAdapterError(e);
    }
    const s = current();
    return { credentials: sessionCreds(credentials, s), expiresAt: s ? jwtExp(s.refreshJwt) : null };
  },

  async validate(credentials, _meta, ctx) {
    const { agent } = await agentFor(credentials, ctx);
    return { displayName: agent.session?.handle };
  },

  async publish(input, ctx) {
    const { agent, current } = await agentFor(input.credentials, ctx);
    try {
      const images = [];
      for (const m of input.media) {
        const blob = await agent.uploadBlob(await m.load(), { encoding: m.mime });
        images.push({ image: blob.data.blob, alt: m.altText ?? '', ...(m.width && m.height ? { aspectRatio: { width: m.width, height: m.height } } : {}) });
      }
      const record = async (text: string, extra: Record<string, unknown>) => {
        const rt = new RichText({ text });
        await rt.detectFacets(agent);
        return agent.post({ text: rt.text, facets: rt.facets, createdAt: new Date().toISOString(), ...extra });
      };
      const root = await record(input.text, images.length ? { embed: { $type: 'app.bsky.embed.images', images } } : {});
      let parent = root;
      for (const part of input.thread ?? []) {
        parent = await record(part, { reply: { root: { uri: root.uri, cid: root.cid }, parent: { uri: parent.uri, cid: parent.cid } } });
      }
      if (input.firstComment) await record(input.firstComment, { reply: { root: { uri: root.uri, cid: root.cid }, parent: { uri: root.uri, cid: root.cid } } });
      const rkey = root.uri.split('/').pop();
      const handle = (input.meta.handle as string) ?? agent.session?.handle;
      return { externalId: root.uri, url: `https://bsky.app/profile/${handle}/post/${rkey}`, credentials: sessionCreds(input.credentials, current()) };
    } catch (e) {
      throw toAdapterError(e);
    }
  },

  async findRecent({ credentials, meta, text, since }, ctx) {
    const { agent } = await agentFor(credentials, ctx);
    const feed = await agent.getAuthorFeed({ actor: agent.session!.did, limit: 20, filter: 'posts_no_replies' });
    const hit = feed.data.feed.find((f) => {
      const r = f.post.record as { text?: string; createdAt?: string };
      return r.text === text && r.createdAt && new Date(r.createdAt) >= since;
    });
    if (!hit) return null;
    return { externalId: hit.post.uri, url: `https://bsky.app/profile/${(meta.handle as string) ?? hit.post.author.handle}/post/${hit.post.uri.split('/').pop()}` };
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const { agent } = await agentFor(credentials, ctx);
    const { data } = await agent.getPosts({ uris: [externalId] });
    const p = data.posts[0];
    if (!p) return null;
    return { likes: p.likeCount ?? 0, shares: (p.repostCount ?? 0) + (p.quoteCount ?? 0), comments: p.replyCount ?? 0 };
  },

  async delete(credentials, _meta, externalId, ctx) {
    const { agent } = await agentFor(credentials, ctx);
    await agent.deletePost(externalId);
  },
};
