/**
 * LinkedIn personal profiles: "Sign In with LinkedIn using OpenID Connect" + "Share on LinkedIn"
 * (w_member_social). Built from learn.microsoft.com/linkedin: Posts API (/rest/posts),
 * Images API (/rest/images?action=initializeUpload), /v2/userinfo.
 * Personal-app tokens last 60 days and are not refreshable: the worker alerts 7 days ahead.
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';

export const LINKEDIN_VERSION = '202511';
export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'];

const rest = (token: string) => ({ ...bearer(token), 'LinkedIn-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' });

export function linkedinAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, scope: LINKEDIN_SCOPES.join(' ') });
  return `https://www.linkedin.com/oauth/v2/authorization?${q}`;
}

export async function linkedinExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult> {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'LinkedIn app credentials are not configured.');
  const { data } = await request<{ access_token: string; expires_in: number; refresh_token?: string; scope?: string }>(ctx.fetch, 'LinkedIn', 'https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri, client_id: ctx.app.clientId, client_secret: ctx.app.clientSecret }),
  });
  const me = await request<{ sub: string; name: string; picture?: string }>(ctx.fetch, 'LinkedIn', 'https://api.linkedin.com/v2/userinfo', { headers: bearer(data.access_token) });
  return {
    externalId: me.data.sub,
    displayName: me.data.name,
    avatarUrl: me.data.picture ?? null,
    credentials: { accessToken: data.access_token, refreshToken: data.refresh_token ?? null },
    expiresAt: new Date((ctx.now?.() ?? new Date()).getTime() + data.expires_in * 1000),
    scopes: data.scope?.split(/[ ,]/) ?? LINKEDIN_SCOPES,
    meta: {},
  };
}

/**
 * Posts API commentary uses "Little Text Format": reserved characters must be escaped, and
 * hashtags are written as {hashtag|\#|tag} to stay clickable.
 */
export function toLittleText(text: string): string {
  const escaped = text.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);
  return escaped.replace(/\\#([\p{L}\p{N}_]+)/gu, (_m, tag: string) => `{hashtag|\\#|${tag}}`);
}

export const linkedinAdapter: PlatformAdapter = {
  platform: 'linkedin',
  refreshable: false,

  async refresh() {
    throw new AdapterError('auth', 'NOT_REFRESHABLE', 'LinkedIn access expires after 60 days. Reconnect the channel to keep posting.');
  },

  async validate(credentials, _meta, ctx) {
    const { data } = await request<{ name: string }>(ctx.fetch, 'LinkedIn', 'https://api.linkedin.com/v2/userinfo', { headers: bearer(str(credentials.accessToken, 'LinkedIn token')) });
    return { displayName: data.name };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'LinkedIn token');
    // Company Pages (linkedin-pages.ts) reuse this with an organization author.
    const author = typeof input.meta.authorUrn === 'string' ? input.meta.authorUrn : `urn:li:person:${str(input.meta.personId ?? input.meta.externalId, 'LinkedIn member id')}`;
    let content: Record<string, unknown> | undefined;
    const image = input.media[0];
    if (image) {
      const init = await request<{ value: { uploadUrl: string; image: string } }>(ctx.fetch, 'LinkedIn', 'https://api.linkedin.com/rest/images?action=initializeUpload', {
        headers: rest(token),
        json: { initializeUploadRequest: { owner: author } },
      });
      const bytes = await image.load();
      await request(ctx.fetch, 'LinkedIn', init.data.value.uploadUrl, { method: 'PUT', headers: { ...bearer(token), 'Content-Type': image.mime }, body: new Blob([bytes]), timeoutMs: 120_000 });
      content = { media: { id: init.data.value.image, ...(image.altText ? { altText: image.altText.slice(0, 4086) } : {}) } };
    }
    const res = await request(ctx.fetch, 'LinkedIn', 'https://api.linkedin.com/rest/posts', {
      headers: rest(token),
      json: {
        author,
        commentary: toLittleText(input.text),
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(content ? { content } : {}),
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      },
    });
    const urn = res.headers.get('x-restli-id');
    if (!urn) throw new AdapterError('transient', 'NO_POST_ID', 'LinkedIn accepted the request but returned no post id.');
    if (input.firstComment) {
      await request(ctx.fetch, 'LinkedIn', `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(urn)}/comments`, {
        headers: rest(token),
        json: { actor: author, object: urn, message: { text: input.firstComment } },
      });
    }
    return { externalId: urn, url: `https://www.linkedin.com/feed/update/${urn}` };
  },

  // Reading a member's own posts needs r_member_social (restricted to partners): no reconcile.

  async fetchMetrics() {
    return null; // member post analytics require partner-only scopes
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'LinkedIn', `https://api.linkedin.com/rest/posts/${encodeURIComponent(externalId)}`, { method: 'DELETE', headers: rest(str(credentials.accessToken, 'LinkedIn token')) });
  },
};
